import { describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { createApp } from "../src/appFactory.js";
import { createLogger } from "../src/middleware/requestLogger.js";

const config = {
  port: 4000,
  nodeEnv: "test",
  frontendOrigin: "http://localhost:5173",
  trustProxy: false,
  rateLimitWindowMs: 15 * 60 * 1000,
  rateLimitMax: 300,
};

function makeApp({ databaseQuery = vi.fn().mockResolvedValue([{ result: 1 }]), apiRouter } = {}) {
  const database = { $queryRaw: databaseQuery };
  const logger = createLogger("test");
  const app = createApp({ config, database, logger, apiRouter });
  return { app, databaseQuery };
}

describe("server app", () => {
  it("reports a connected database from /health", async () => {
    const { app, databaseQuery } = makeApp();
    const response = await request(app).get("/health").expect(200);

    expect(databaseQuery).toHaveBeenCalledOnce();
    expect(response.body).toEqual(expect.objectContaining({
      status: "ok",
      database: "connected",
      uptime: expect.any(Number),
      timestamp: expect.any(String),
    }));
  });

  it("returns 503 when the database check fails", async () => {
    const { app } = makeApp({ databaseQuery: vi.fn().mockRejectedValue(new Error("private database detail")) });
    const response = await request(app).get("/health").expect(503);

    expect(response.body).toEqual(expect.objectContaining({
      status: "unavailable",
      database: "disconnected",
      uptime: expect.any(Number),
      timestamp: expect.any(String),
    }));
    expect(JSON.stringify(response.body)).not.toContain("private database detail");
  });

  it("returns a consistent 404 error shape for unknown routes", async () => {
    const { app } = makeApp();
    const response = await request(app).get("/not-a-route").expect(404);

    expect(response.body).toEqual({ error: { code: "NOT_FOUND", message: "Route not found" } });
  });

  it("returns a safe error shape for a thrown error", async () => {
    const apiRouter = express.Router();
    apiRouter.get("/throw", () => { throw new Error("private internal detail"); });
    const { app } = makeApp({ apiRouter });
    const response = await request(app).get("/api/v1/throw").expect(500);

    expect(response.body).toEqual({
      error: { code: "INTERNAL_SERVER_ERROR", message: "An unexpected error occurred" },
    });
    expect(JSON.stringify(response.body)).not.toContain("private internal detail");
    expect(JSON.stringify(response.body)).not.toContain("stack");
  });

  it("allows only the configured CORS origin", async () => {
    const { app } = makeApp();
    const allowed = await request(app)
      .options("/health")
      .set("Origin", config.frontendOrigin)
      .set("Access-Control-Request-Method", "GET")
      .expect(204);
    const rejected = await request(app)
      .options("/health")
      .set("Origin", "https://not-rentbridge.example")
      .set("Access-Control-Request-Method", "GET");

    expect(allowed.headers["access-control-allow-origin"]).toBe(config.frontendOrigin);
    expect(allowed.headers["access-control-allow-credentials"]).toBe("true");
    expect(rejected.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("sets security headers and hides X-Powered-By", async () => {
    const { app } = makeApp();
    const response = await request(app).get("/health").expect(200);

    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.headers["x-frame-options"]).toBe("SAMEORIGIN");
    expect(response.headers["x-powered-by"]).toBeUndefined();
  });
});
