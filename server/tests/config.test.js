import { describe, expect, it } from "vitest";
import { parseConfig } from "../src/config/env.js";

describe("environment configuration", () => {
  it("clearly identifies a missing DATABASE_URL without exposing values", () => {
    expect(() => parseConfig({ FRONTEND_ORIGIN: "http://localhost:5173" }))
      .toThrow(/DATABASE_URL/);
  });

  it("uses the documented defaults", () => {
    const config = parseConfig({
      DATABASE_URL: "postgresql://rentbridge:example@localhost:5432/rentbridge_dev",
      FRONTEND_ORIGIN: "http://localhost:5173",
    });

    expect(config.port).toBe(4000);
    expect(config.nodeEnv).toBe("development");
    expect(config.trustProxy).toBe(false);
    expect(config.rateLimitWindowMs).toBe(900000);
    expect(config.rateLimitMax).toBe(300);
  });
});
