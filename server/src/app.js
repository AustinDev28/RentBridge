import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { createApiRouter } from "./routes/api.routes.js";
import { createHealthRouter } from "./routes/health.routes.js";
import { createErrorHandler } from "./middleware/errorHandler.js";
import { notFound } from "./middleware/notFound.js";
import { createRequestLogger } from "./middleware/requestLogger.js";
import { purgeExpiredStatusMedia } from "./services/status-media-retention.service.js";

export function createApp({ config, database, logger, apiRouter = createApiRouter({ database, config, logger }) }) {
  const app = express();

  app.disable("x-powered-by");
  app.set("trust proxy", config.trustProxy);

  app.use(helmet());
  app.use(cors({
    origin(origin, callback) {
      callback(null, !origin || origin === config.frontendOrigin);
    },
    credentials: true,
  }));
  app.use(createRequestLogger(logger));
  app.use(rateLimit({
    windowMs: config.rateLimitWindowMs,
    limit: config.rateLimitMax,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: { code: "RATE_LIMITED", message: "Too many requests. Try again later." } },
  }));
  const createUploadLimiter = (limit) => rateLimit({
    windowMs: 15 * 60 * 1000,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: { code: "UPLOAD_RATE_LIMITED", message: "Too many uploads. Try again later." } },
  });
  const verificationUploadLimiter = createUploadLimiter(config.verificationUploadRateLimit || 10);
  const statusUploadLimiter = createUploadLimiter(config.statusUploadRateLimit || 10);
  app.use((request, response, next) => {
    const isStatusUpload = request.method === "POST" && request.path === "/api/v1/agent/statuses";
    const isVerificationUpload = request.method === "POST" && /^\/api\/v1\/agent\/verification\/(identity|business)$/.test(request.path);
    if (isStatusUpload) return statusUploadLimiter(request, response, next);
    if (isVerificationUpload) return verificationUploadLimiter(request, response, next);
    return next();
  });
  const standardJson = express.json({ limit: "100kb" });
  const statusJson = express.json({ limit: "30mb" });
  const verificationJson = express.json({ limit: "30mb" });
  app.use((request, response, next) => {
    const isStatusUpload = request.method === "POST" && request.path === "/api/v1/agent/statuses";
    const isVerificationUpload = request.method === "POST" && /^\/api\/v1\/agent\/verification\/(identity|business)$/.test(request.path);
    return (isStatusUpload ? statusJson : isVerificationUpload ? verificationJson : standardJson)(request, response, next);
  });
  app.use(express.urlencoded({ extended: false, limit: "100kb", parameterLimit: 100 }));

  app.use("/health", createHealthRouter({ database, logger }));
  app.get("/api/v1/internal/cleanup-expired-media", async (request, response, next) => {
    if (!config.cronSecret || request.get("authorization") !== `Bearer ${config.cronSecret}`) {
      return response.status(401).json({ error: { code: "UNAUTHORIZED", message: "Unauthorized" } });
    }
    try {
      const result = await purgeExpiredStatusMedia(database);
      return response.json({ purged: result.count });
    } catch (error) {
      return next(error);
    }
  });
  app.use("/api/v1", apiRouter);
  app.use(notFound);
  app.use(createErrorHandler(logger));

  return app;
}
