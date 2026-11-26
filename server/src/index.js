import { loadConfig } from "./config/env.js";
import { createLogger } from "./middleware/requestLogger.js";
import { purgeExpiredStatusMedia } from "./services/status-media-retention.service.js";

const STATUS_MEDIA_CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

async function startServer() {
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
    return;
  }

  const logger = createLogger(config.nodeEnv);
  const [{ createApp }, { getPrismaClient, disconnectPrisma }] = await Promise.all([
    import("./app.js"),
    import("./db/prisma.js"),
  ]);
  const prisma = getPrismaClient(config.databaseUrl, {
    max: config.databasePoolMax,
    connectionTimeoutMillis: config.databaseConnectionTimeoutMs,
    idleTimeoutMillis: config.databaseIdleTimeoutMs,
  });
  const app = createApp({ config, database: prisma, logger });
  const cleanupExpiredMedia = async () => {
    try {
      const result = await purgeExpiredStatusMedia(prisma);
      if (result.count > 0) logger.info({ event: "status.expired_media_purged", count: result.count }, "Retention job completed");
    } catch (error) {
      logger.error({ err: error, event: "status.expired_media_cleanup_failed" }, "Retention job failed");
    }
  };
  void cleanupExpiredMedia();
  const cleanupTimer = setInterval(cleanupExpiredMedia, STATUS_MEDIA_CLEANUP_INTERVAL_MS);
  cleanupTimer.unref();
  const server = app.listen(config.port, () => {
    logger.info({ port: config.port }, "RentBridge server started");
  });

  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(cleanupTimer);
    logger.info({ signal }, "Graceful shutdown started");
    server.close(async (error) => {
      if (error) logger.error({ err: error }, "HTTP server shutdown failed");
      try {
        await disconnectPrisma();
        logger.info("Database client disconnected");
      } catch (disconnectError) {
        logger.error({ err: disconnectError }, "Database disconnect failed");
        process.exitCode = 1;
      }
    });
  };

  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));
}

startServer().catch((error) => {
  console.error("Server startup failed");
  console.error(error);
  process.exitCode = 1;
});
