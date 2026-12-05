import { loadConfig } from "./config/env.js";
import { createLogger } from "./middleware/requestLogger.js";
import { createApp } from "./appFactory.js";
import { getPrismaClient, disconnectPrisma } from "./db/prisma.js";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const config = loadConfig();
const logger = createLogger(config.nodeEnv);
const database = getPrismaClient(config.databaseUrl, {
  max: config.databasePoolMax,
  connectionTimeoutMillis: config.databaseConnectionTimeoutMs,
  idleTimeoutMillis: config.databaseIdleTimeoutMs,
});

// Vercel imports this app as a function. Local development still starts a listener.
const app = createApp({ config, database, logger });
export default app;

const isDirectRun = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isDirectRun) {
  const server = app.listen(config.port, () => {
    logger.info({ port: config.port }, "RentBridge server started");
  });

  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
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
