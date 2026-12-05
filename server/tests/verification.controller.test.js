import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client.ts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/appFactory.js";
import { createApiRouter } from "../src/routes/api.routes.js";
import { createSessionToken, hashSessionToken, SESSION_COOKIE } from "../src/services/auth.service.js";
import { createLogger } from "../src/middleware/requestLogger.js";

const testDirectory = path.dirname(fileURLToPath(import.meta.url));
const migrationDirectory = path.resolve(testDirectory, "../prisma/migrations");
const config = {
  port: 4000,
  nodeEnv: "development",
  frontendOrigin: "http://localhost:5173",
  trustProxy: false,
  rateLimitWindowMs: 15 * 60 * 1000,
  rateLimitMax: 300,
  verificationHmacSecret: "rentbridge-integration-test-secret-at-least-32-chars",
};

let embeddedDatabase;
let postgresServer;
let database;
let app;

beforeAll(async () => {
  embeddedDatabase = await PGlite.create();
  const migrationDirectories = (await readdir(migrationDirectory, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  for (const directory of migrationDirectories) {
    const sql = await readFile(path.join(migrationDirectory, directory, "migration.sql"), "utf8");
    await embeddedDatabase.exec(sql);
  }

  postgresServer = new PGLiteSocketServer({ db: embeddedDatabase, port: 0, host: "127.0.0.1", maxConnections: 1 });
  await postgresServer.start();
  const connectionString = `postgresql://postgres:postgres@${postgresServer.getServerConn()}/postgres?sslmode=disable&connection_limit=1`;
  database = new PrismaClient({ adapter: new PrismaPg({ connectionString, max: 1 }) });
  await database.$connect();

  const logger = createLogger("development");
  logger.level = "error";
  const apiRouter = createApiRouter({ database, config, logger });
  app = createApp({ config, database, logger, apiRouter });
});

beforeEach(async () => {
  await database.agentVerificationDocument.deleteMany();
  await database.agentVerification.deleteMany();
  await database.agentStatus.deleteMany();
  await database.propertyListing.deleteMany();
  await database.passwordResetToken.deleteMany();
  await database.accountSession.deleteMany();
  await database.agentProfile.deleteMany();
  await database.account.deleteMany();
});

afterAll(async () => {
  await database?.$disconnect();
  await postgresServer?.stop();
  await embeddedDatabase?.close();
});

async function createAccount({ role = "AGENT", name = "Test Agent" } = {}) {
  const account = await database.account.create({
    data: {
      displayName: name,
      email: `${randomUUID()}@example.test`,
      ...(role === "AGENT" ? { agentProfile: { create: { displayName: name, phoneNumber: "+2348012345678" } } } : {}),
    },
  });
  const token = createSessionToken();
  await database.accountSession.create({
    data: {
      accountId: account.id,
      role,
      tokenHash: hashSessionToken(token),
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    },
  });
  return { account, cookie: `${SESSION_COOKIE}=${token}` };
}

function base64File(name, type = "image/jpeg", bytes) {
  const fileSignatures = {
    "image/jpeg": Buffer.from([0xff, 0xd8, 0xff]),
    "image/png": Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    "image/webp": Buffer.from("RIFF0000WEBP", "ascii"),
    "application/pdf": Buffer.from("%PDF-1.7", "ascii"),
  };
  const content = bytes || fileSignatures[type] || Buffer.from("test file");
  return { name, type, data: content.toString("base64") };
}

function identityFiles() {
  return [
    base64File("front.jpg"),
    base64File("back.pdf", "application/pdf"),
    base64File("selfie.png", "image/png"),
  ];
}

function submitContact(accountSession) {
  return request(app)
    .post("/api/v1/agent/verification/contact")
    .set("Cookie", accountSession.cookie)
    .send({ details: { phone: "+234 801 234 5678" }, files: [] });
}

function approveStep(agentId, step) {
  return request(app)
    .patch(`/api/v1/dev/verification/submissions/${agentId}/${step}`)
    .send({ decision: "approve" });
}

function submitIdentity(accountSession, idNumber) {
  return request(app)
    .post("/api/v1/agent/verification/identity")
    .set("Cookie", accountSession.cookie)
    .send({ details: { idType: "NIN", idNumber }, files: identityFiles() });
}

describe("agent verification controller integration", () => {
  it("rejects identity submission until contact review is approved", async () => {
    const agent = await createAccount();
    const response = await submitIdentity(agent, "NIN-TEST-1001").expect(409);

    expect(response.body.error.code).toBe("CONTACT_REQUIRED");
  });

  it.each([
    ["a file over 5 MB", () => base64File("large.jpg", "image/jpeg", Buffer.alloc(5 * 1024 * 1024 + 1, 7))],
    ["a disallowed file type", () => base64File("script.txt", "text/plain")],
  ])("rejects %s", async (_description, makeInvalidFile) => {
    const agent = await createAccount();
    const files = identityFiles();
    files[0] = makeInvalidFile();
    await request(app)
      .post("/api/v1/agent/verification/identity")
      .set("Cookie", agent.cookie)
      .send({ details: { idType: "NIN", idNumber: "NIN-TEST-1002" }, files })
      .expect(400);
  });

  it("rejects the same ID fingerprint on a second account", async () => {
    const firstAgent = await createAccount({ name: "First Agent" });
    const secondAgent = await createAccount({ name: "Second Agent" });
    await submitContact(firstAgent).expect(201);
    await approveStep(firstAgent.account.id, "contact").expect(200);
    await submitContact(secondAgent).expect(201);
    await approveStep(secondAgent.account.id, "contact").expect(200);

    await submitIdentity(firstAgent, "NIN-TEST-DUPLICATE-2001").expect(201);
    const duplicate = await submitIdentity(secondAgent, "NIN-TEST-DUPLICATE-2001").expect(409);

    expect(duplicate.body.error.code).toBe("DUPLICATE_ID");
  });

  it("rejects resubmission while a step is pending review", async () => {
    const agent = await createAccount();
    await submitContact(agent).expect(201);

    const response = await submitContact(agent).expect(409);

    expect(response.body.error.code).toBe("SUBMISSION_LOCKED");
  });

  it("requires a reason when rejecting a submission", async () => {
    const agent = await createAccount();
    await submitContact(agent).expect(201);

    const response = await request(app)
      .patch(`/api/v1/dev/verification/submissions/${agent.account.id}/contact`)
      .send({ decision: "reject" })
      .expect(400);

    expect(response.body.error.code).toBe("INVALID_REVIEW");
  });

  it("denies a signed-in non-admin from review and document endpoints", async () => {
    const agent = await createAccount();
    await submitContact(agent).expect(201);
    await approveStep(agent.account.id, "contact").expect(200);
    await submitIdentity(agent, "NIN-TEST-AUTH-3001").expect(201);
    const document = await database.agentVerificationDocument.findFirst({ select: { id: true } });

    await request(app)
      .patch(`/api/v1/dev/verification/submissions/${agent.account.id}/identity`)
      .set("Cookie", agent.cookie)
      .send({ decision: "approve" })
      .expect(403);
    await request(app)
      .get(`/api/v1/dev/verification/documents/${document.id}`)
      .set("Cookie", agent.cookie)
      .expect(403);
  });

  it("does not allow drafts to overwrite a step awaiting review", async () => {
    const agent = await createAccount();
    await submitContact(agent).expect(201);

    const response = await request(app)
      .post("/api/v1/agent/verification/contact/draft")
      .set("Cookie", agent.cookie)
      .send({ details: { phone: "+234 809 876 5432" } })
      .expect(409);

    expect(response.body.error.code).toBe("DRAFT_LOCKED");
  });

  it("approves all three steps, reaches level 3, and never stores the raw ID number", async () => {
    const agent = await createAccount({ name: "Fully Verified Agent" });
    const rawIdNumber = "NIN-PRIVATE-4001";

    await submitContact(agent).expect(201);
    await approveStep(agent.account.id, "contact").expect(200);
    await submitIdentity(agent, rawIdNumber).expect(201);
    await approveStep(agent.account.id, "identity").expect(200);
    await request(app)
      .post("/api/v1/agent/verification/business")
      .set("Cookie", agent.cookie)
      .send({
        details: {
          agencyName: "Verified Realty",
          registrationNumber: "RC-4001",
          officeAddress: "12 Test Street, Lagos",
          membershipNumber: "",
          website: "",
        },
        files: [base64File("registration.pdf", "application/pdf")],
      })
      .expect(201);
    await approveStep(agent.account.id, "business").expect(200);

    const status = await request(app)
      .get("/api/v1/agent/verification")
      .set("Cookie", agent.cookie)
      .expect(200);
    const identityRow = await database.agentVerification.findUnique({
      where: { agentId_step: { agentId: agent.account.id, step: "IDENTITY" } },
    });

    expect(status.body.verification).toEqual(expect.objectContaining({ level: 3, canPublish: true, dailyLimit: 5 }));
    expect(JSON.stringify(identityRow)).not.toContain(rawIdNumber);
    expect(JSON.stringify(identityRow.details)).not.toContain(rawIdNumber);
    expect(identityRow.idDigest).not.toBe(rawIdNumber);
  });
});
