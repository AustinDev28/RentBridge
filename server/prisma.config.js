import "dotenv/config";
import { defineConfig } from "prisma/config";

// The placeholder permits `prisma generate` before local PostgreSQL is running.
// The server itself always requires DATABASE_URL through startup validation.
export default defineConfig({
  schema: "prisma/schema.prisma",
  datasource: {
    url: process.env.DIRECT_URL || process.env.DATABASE_URL || "postgresql://postgres:postgres@127.0.0.1:5432/postgres?sslmode=disable&connection_limit=1",
  },
});
