import { checkDatabaseConnection } from "../services/health.service.js";

export function createHealthController({ database, logger }) {
  return async function healthController(_request, response) {
    const uptime = process.uptime();
    const timestamp = new Date().toISOString();

    try {
      await checkDatabaseConnection(database);
      return response.status(200).json({
        status: "ok",
        database: "connected",
        uptime,
        timestamp,
      });
    } catch (error) {
      logger.error({ err: error }, "Database health check failed");
      return response.status(503).json({
        status: "unavailable",
        database: "disconnected",
        uptime,
        timestamp,
      });
    }
  };
}
