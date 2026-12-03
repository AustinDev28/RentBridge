import "dotenv/config";
import { z } from "zod";

const postgresUrl = z.string().url().refine((value) => {
  const protocol = new URL(value).protocol;
  return protocol === "postgres:" || protocol === "postgresql:";
}, "must be a valid PostgreSQL connection URL");

const environmentSchema = z.object({
  DATABASE_URL: postgresUrl,
  DIRECT_URL: z.preprocess((value) => value === "" ? undefined : value, postgresUrl.optional()),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  FRONTEND_ORIGIN: z.string().url().transform((value) => new URL(value).origin),
  TRUST_PROXY: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  TRUST_PROXY_HOPS: z.preprocess((value) => value === "" ? undefined : value, z.coerce.number().int().min(0).max(10).optional()),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(15 * 60 * 1000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),
  VERIFICATION_UPLOAD_RATE_LIMIT: z.coerce.number().int().positive().default(10),
  STATUS_UPLOAD_RATE_LIMIT: z.coerce.number().int().positive().default(10),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(5),
  DB_CONNECTION_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),
  DB_IDLE_TIMEOUT_MS: z.coerce.number().int().positive().default(10000),
  RESEND_API_KEY: z.preprocess((value) => value === "" ? undefined : value, z.string().min(1).optional()),
  RESEND_FROM_EMAIL: z.preprocess((value) => value === "" ? undefined : value, z.string().email().optional()),
  VERIFICATION_HMAC_SECRET: z.preprocess((value) => value === "" ? undefined : value, z.string().min(32).optional()),
  VERIFICATION_ENCRYPTION_KEY: z.preprocess((value) => value === "" ? undefined : value, z.string().min(32).optional()),
  CRON_SECRET: z.preprocess((value) => value === "" ? undefined : value, z.string().min(32).optional()),
}).superRefine((values, context) => {
  if (values.NODE_ENV === "production" && values.FRONTEND_ORIGIN) {
    try {
      if (new URL(values.FRONTEND_ORIGIN).protocol !== "https:") {
        context.addIssue({ code: "custom", path: ["FRONTEND_ORIGIN"], message: "must use HTTPS in production" });
      }
    } catch {
      // The URL schema reports malformed origins.
    }
  }
  if (values.NODE_ENV === "production") {
    for (const variable of ["DATABASE_URL", "DIRECT_URL"]) {
      const value = values[variable];
      if (value) {
        try {
          if (!["require", "verify-ca", "verify-full"].includes(new URL(value).searchParams.get("sslmode"))) {
            context.addIssue({ code: "custom", path: [variable], message: "must use sslmode=require or certificate verification in production" });
          }
        } catch {
          // The PostgreSQL URL schema reports malformed database URLs.
        }
      }
    }
  }
  if (values.NODE_ENV === "production" && !values.VERIFICATION_HMAC_SECRET) {
    context.addIssue({ code: "custom", path: ["VERIFICATION_HMAC_SECRET"], message: "is required in production" });
  }
  if (values.NODE_ENV === "production" && values.VERIFICATION_HMAC_SECRET && /(local-|example|change-before-production)/i.test(values.VERIFICATION_HMAC_SECRET)) {
    context.addIssue({ code: "custom", path: ["VERIFICATION_HMAC_SECRET"], message: "must be replaced with a production secret" });
  }
  if (values.NODE_ENV === "production" && !values.VERIFICATION_ENCRYPTION_KEY) {
    context.addIssue({ code: "custom", path: ["VERIFICATION_ENCRYPTION_KEY"], message: "is required in production" });
  }
  if (values.NODE_ENV === "production" && values.VERIFICATION_ENCRYPTION_KEY && /(local-|example|change-before-production)/i.test(values.VERIFICATION_ENCRYPTION_KEY)) {
    context.addIssue({ code: "custom", path: ["VERIFICATION_ENCRYPTION_KEY"], message: "must be replaced with a production secret" });
  }
  if (values.NODE_ENV === "production" && (!values.RESEND_API_KEY || !values.RESEND_FROM_EMAIL)) {
    context.addIssue({ code: "custom", path: ["RESEND_API_KEY"], message: "RESEND_API_KEY and RESEND_FROM_EMAIL are required in production" });
  }
});

export function parseConfig(environment) {
  const result = environmentSchema.safeParse(environment);
  if (!result.success) {
    const issues = result.error.issues.map((issue) => {
      const variable = issue.path.join(".") || "environment";
      return `${variable}: ${issue.message}`;
    });
    throw new Error(`Invalid environment configuration: ${issues.join("; ")}`);
  }

  return Object.freeze({
    databaseUrl: result.data.DATABASE_URL,
    directDatabaseUrl: result.data.DIRECT_URL,
    port: result.data.PORT,
    nodeEnv: result.data.NODE_ENV,
    frontendOrigin: result.data.FRONTEND_ORIGIN,
    trustProxy: result.data.TRUST_PROXY_HOPS ?? (result.data.TRUST_PROXY ? 1 : false),
    rateLimitWindowMs: result.data.RATE_LIMIT_WINDOW_MS,
    rateLimitMax: result.data.RATE_LIMIT_MAX,
    verificationUploadRateLimit: result.data.VERIFICATION_UPLOAD_RATE_LIMIT,
    statusUploadRateLimit: result.data.STATUS_UPLOAD_RATE_LIMIT,
    databasePoolMax: result.data.DB_POOL_MAX,
    databaseConnectionTimeoutMs: result.data.DB_CONNECTION_TIMEOUT_MS,
    databaseIdleTimeoutMs: result.data.DB_IDLE_TIMEOUT_MS,
    resendApiKey: result.data.RESEND_API_KEY,
    resendFromEmail: result.data.RESEND_FROM_EMAIL,
    verificationHmacSecret: result.data.VERIFICATION_HMAC_SECRET,
    verificationEncryptionKey: result.data.VERIFICATION_ENCRYPTION_KEY,
    cronSecret: result.data.CRON_SECRET,
  });
}

export function loadConfig() {
  return parseConfig(process.env);
}
