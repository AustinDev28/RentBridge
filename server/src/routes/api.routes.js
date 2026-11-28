import { Router } from "express";
import rateLimit from "express-rate-limit";
import { createAuthController } from "../controllers/auth.controller.js";
import { createListingController } from "../controllers/listing.controller.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { createStatusController } from "../controllers/status.controller.js";
import { createListingReviewController } from "../controllers/listing-review.controller.js";
import { createAgentDirectoryController } from "../controllers/agent-directory.controller.js";
import { createVerificationController } from "../controllers/verification.controller.js";
import { createFeedController } from "../controllers/feed.controller.js";
import { getCookieToken } from "../services/auth.service.js";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function isTrustedReferer(value, expectedOrigin) {
  if (!value) return false;
  try {
    return new URL(value).origin === expectedOrigin;
  } catch {
    return false;
  }
}

function protectCookieStateChanges(request, response, next, config) {
  const origin = request.get("origin");
  if (origin && origin !== config?.frontendOrigin) {
    return response.status(403).json({ error: { code: "ORIGIN_NOT_ALLOWED", message: "Request origin is not allowed" } });
  }

  if (!SAFE_METHODS.has(request.method) && getCookieToken(request)) {
    const sourceIsTrusted = origin === config?.frontendOrigin
      || (!origin && isTrustedReferer(request.get("referer"), config?.frontendOrigin));
    if (!sourceIsTrusted) {
      return response.status(403).json({ error: { code: "CSRF_CHECK_FAILED", message: "Request source could not be verified" } });
    }
  }

  return next();
}

function rejectUntrustedBrowserOrigin(request, response, next, config) {
  const origin = request.get("origin");
  if (origin && origin !== config?.frontendOrigin) {
    return response.status(403).json({ error: { code: "ORIGIN_NOT_ALLOWED", message: "Request origin is not allowed" } });
  }
  return next();
}

export function createApiRouter({ database, config, logger } = {}) {
  const router = Router();
  const auth = createAuthController({ database, config, logger });
  const listings = createListingController({ database });
  const statuses = createStatusController({ database });
  const listingReview = createListingReviewController({ database, config, logger });
  const agentDirectory = createAgentDirectoryController({ database });
  const verification = createVerificationController({ database, config, logger });
  const feed = createFeedController({ database });
  const statusEventLimit = rateLimit({
    windowMs: 60 * 1000,
    limit: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: { code: "RATE_LIMITED", message: "Too many status interactions. Try again later." } },
  });

  router.use("/auth", (request, response, next) => protectCookieStateChanges(request, response, next, config));
  router.use("/agent", (request, response, next) => protectCookieStateChanges(request, response, next, config));

  router.use("/auth", rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: { code: "RATE_LIMITED", message: "Too many authentication requests. Try again later." } },
  }));

  router.post("/auth/register", auth.register);
  router.post("/auth/login", auth.login);
  router.post("/auth/password-reset/request", rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: { code: "RATE_LIMITED", message: "Too many reset requests. Try again later." } },
  }), auth.requestPasswordReset);
  router.post("/auth/email-verification/request", rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: { code: "RATE_LIMITED", message: "Too many verification requests. Try again later." } },
  }), auth.requestEmailVerification);
  router.post("/auth/email-verification/complete", auth.completeEmailVerification);
  router.post("/auth/password-reset/complete", auth.completePasswordReset);
  router.get("/auth/session", auth.getSession);
  router.delete("/auth/session", auth.logout);

  router.get("/listings", listings.listPublic);
  router.get("/listings/:id", listings.getPublic);
  router.get("/agents", agentDirectory.listPublic);
  router.get("/agent/listings", requireAuth({ database, config, role: "AGENT" }), listings.listMine);
  router.post("/agent/listings", requireAuth({ database, config, role: "AGENT" }), listings.create);
  router.patch("/agent/listings/:id", requireAuth({ database, config, role: "AGENT" }), listings.update);
  router.patch("/agent/listings/:id/status", requireAuth({ database, config, role: "AGENT" }), listings.updateStatus);
  router.delete("/agent/listings/:id", requireAuth({ database, config, role: "AGENT" }), listings.remove);
  router.get("/agent/verification", requireAuth({ database, config, role: "AGENT" }), verification.getMine);
  router.post("/agent/verification/:step/draft", requireAuth({ database, config, role: "AGENT" }), verification.saveDraft);
  router.post("/agent/verification/:step", requireAuth({ database, config, role: "AGENT" }), verification.submit);

  router.use("/dev/verification", verification.guard);
  router.get("/dev/verification/submissions", verification.listPending);
  router.get("/dev/verification/documents/:documentId", verification.getDocument);
  router.patch("/dev/verification/submissions/:agentId/:step", verification.review);
  router.post("/dev/verification/agents/:agentId/suspend", verification.suspend);

  router.use("/dev/listings/review", listingReview.guard);
  router.get("/dev/listings/review", listingReview.listPending);
  router.patch("/dev/listings/review/:id", listingReview.review);

  router.get("/statuses", statuses.listPublic);
  router.get("/statuses/:id/media", statuses.getMedia);
  router.post("/statuses/:id/view", rejectUntrustedBrowserOrigin, statusEventLimit, statuses.markViewed);
  router.post("/statuses/:id/action", rejectUntrustedBrowserOrigin, statusEventLimit, statuses.recordAction);
  router.get("/agent/statuses", requireAuth({ database, config, role: "AGENT" }), statuses.listMine);
  router.post("/agent/statuses", requireAuth({ database, config, role: "AGENT" }), statuses.create);
  router.delete("/agent/statuses/:id", requireAuth({ database, config, role: "AGENT" }), statuses.remove);
  router.get("/agent/feed/preferences", requireAuth({ database, config }), feed.getPreferences);
  router.post("/agent/follows/:agentId", requireAuth({ database, config }), feed.follow);
  router.delete("/agent/follows/:agentId", requireAuth({ database, config }), feed.unfollow);
  router.post("/agent/mutes/:agentId", requireAuth({ database, config }), feed.mute);
  router.delete("/agent/mutes/:agentId", requireAuth({ database, config }), feed.unmute);
  router.get("/agent/status-notifications", requireAuth({ database, config }), feed.listNotifications);
  router.patch("/agent/status-notifications/read", requireAuth({ database, config }), feed.markNotificationsRead);

  return router;
}
