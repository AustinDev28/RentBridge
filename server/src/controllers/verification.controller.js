import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from "node:crypto";
import { z } from "zod";
import { getCookieToken } from "../services/auth.service.js";

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);
const SELFIE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const STEPS = ["CONTACT", "IDENTITY", "BUSINESS"];
const documentSchema = z.object({
  name: z.string().trim().min(1).max(240),
  type: z.string().refine((value) => ALLOWED_TYPES.has(value)),
  data: z.string().min(1).max(7_000_000),
});

function localDevelopmentOnly(request, response, next, config) {
  if (config?.nodeEnv !== "development" || !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(request.socket.remoteAddress)) {
    return response.status(404).json({ error: { code: "NOT_FOUND", message: "Not found" } });
  }
  if (getCookieToken(request)) {
    return response.status(403).json({ error: { code: "REVIEW_ACCESS_DENIED", message: "Signed-in user and agent accounts cannot access local review tools" } });
  }
  return next();
}

function safeDocumentName(name) {
  return name.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 180) || "verification-document";
}

function toBytes(file, allowedTypes = ALLOWED_TYPES) {
  if (!allowedTypes.has(file.type) || file.data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(file.data)) return null;
  const bytes = Buffer.from(file.data, "base64");
  if (!bytes.length || bytes.length > MAX_FILE_BYTES || bytes.toString("base64") !== file.data) return null;
  if (!matchesFileSignature(bytes, file.type)) return null;
  return bytes;
}

function matchesFileSignature(bytes, mediaType) {
  if (mediaType === "image/jpeg") return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mediaType === "image/png") return bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (mediaType === "image/webp") return bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
  if (mediaType === "application/pdf") return bytes.length >= 5 && bytes.toString("ascii", 0, 5) === "%PDF-";
  return false;
}

function levelFor(submissions) {
  const approved = new Set(submissions.filter((item) => item.status === "APPROVED").map((item) => item.step));
  return approved.has("BUSINESS") ? 3 : approved.has("IDENTITY") ? 2 : approved.has("CONTACT") ? 1 : 0;
}

function snapshot(account) {
  const byStep = Object.fromEntries((account.verificationSubmissions || []).map((item) => [item.step, item]));
  const submissions = account.verificationSubmissions || [];
  const level = levelFor(submissions);
  const contact = byStep.CONTACT;
  const identity = byStep.IDENTITY;
  const business = byStep.BUSINESS;
  return {
    agentId: account.id,
    agentName: account.displayName,
    agentEmail: account.email,
    agencyName: account.agentProfile?.agencyName || "",
    level,
    suspended: account.status === "SUSPENDED",
    status: account.status === "SUSPENDED" ? "suspended" : level >= 3 ? "approved" : "in_progress",
    canPublish: level >= 2 && account.status === "ACTIVE",
    dailyLimit: level >= 3 ? 5 : level >= 2 ? 2 : 0,
    contact: {
      status: contact?.status?.toLowerCase() || "not_started",
      emailVerified: Boolean(account.emailVerifiedAt),
      phoneVerified: contact?.status === "APPROVED",
      phone: contact?.details?.phone || account.agentProfile?.phoneNumber || "",
      reason: contact?.reason || "",
    },
    identity: {
      status: identity?.status?.toLowerCase() || "not_started",
      idType: identity?.details?.idType || "",
      frontFileName: identity?.documents?.find((file) => file.fileName === identity?.details?.frontFileName)?.fileName || identity?.details?.frontFileName || "",
      backFileName: identity?.details?.backFileName || "",
      selfieFileName: identity?.details?.selfieFileName || "",
      reason: identity?.reason || "",
    },
    business: {
      status: business?.status?.toLowerCase() || "not_started",
      agencyName: business?.details?.agencyName || "",
      registrationNumber: business?.details?.registrationNumber || "",
      officeAddress: business?.details?.officeAddress || "",
      membershipNumber: business?.details?.membershipNumber || "",
      website: business?.details?.website || "",
      documentFileName: business?.details?.documentFileName || "",
      reason: business?.reason || "",
    },
  };
}

const stepBodySchemas = {
  CONTACT: z.object({ phone: z.string().trim().min(8).max(32) }),
  IDENTITY: z.object({
    idType: z.enum(["NIN", "International passport", "Driver's license", "Voter's card"]),
    idNumber: z.string().trim().min(1).max(120),
    frontFileName: z.string().trim().max(240).optional(),
    backFileName: z.string().trim().max(240).optional(),
    selfieFileName: z.string().trim().max(240).optional(),
  }),
  BUSINESS: z.object({
    agencyName: z.string().trim().min(1).max(160),
    registrationNumber: z.string().trim().min(1).max(120),
    officeAddress: z.string().trim().min(1).max(500),
    membershipNumber: z.string().trim().max(120).default(""),
    website: z.string().trim().max(500).default(""),
    documentFileName: z.string().trim().max(240).optional(),
  }),
};

const draftBodySchemas = {
  CONTACT: z.object({ phone: z.string().trim().max(32).optional() }),
  IDENTITY: z.object({
    idType: z.enum(["NIN", "International passport", "Driver's license", "Voter's card"]).optional(),
    frontFileName: z.string().trim().max(240).optional(),
    backFileName: z.string().trim().max(240).optional(),
    selfieFileName: z.string().trim().max(240).optional(),
  }),
  BUSINESS: z.object({
    agencyName: z.string().trim().max(160).optional(),
    registrationNumber: z.string().trim().max(120).optional(),
    officeAddress: z.string().trim().max(500).optional(),
    membershipNumber: z.string().trim().max(120).optional(),
    website: z.string().trim().max(500).optional(),
    documentFileName: z.string().trim().max(240).optional(),
  }),
};

export function createVerificationController({ database, config = {}, logger }) {
  const secret = config.verificationHmacSecret || "rentbridge-development-only-verification-key";
  const legacyDocumentKey = createHash("sha256").update(secret).digest();
  const currentDocumentKey = config.verificationEncryptionKey
    ? createHash("sha256").update(config.verificationEncryptionKey).digest()
    : legacyDocumentKey;
  const currentDocumentKeyVersion = config.verificationEncryptionKey ? 2 : 1;
  const documentKeyForVersion = (version) => {
    if (version == null || version === 1) return legacyDocumentKey;
    if (version === currentDocumentKeyVersion) return currentDocumentKey;
    return null;
  };
  const digestId = (value) => createHmac("sha256", secret)
    .update(String(value).normalize("NFKC").replace(/[^\p{L}\p{N}]/gu, "").toUpperCase())
    .digest("hex");

  const readAccount = (agentId) => database.account.findUnique({
    where: { id: agentId },
    include: { agentProfile: true, verificationSubmissions: { include: { documents: { select: { id: true, fileName: true } } } } },
  });

  return {
    guard(request, response, next) { return localDevelopmentOnly(request, response, next, config); },

    async getMine(request, response) {
      const account = await readAccount(request.auth.account.id);
      return response.status(200).json({ verification: snapshot(account) });
    },

    async saveDraft(request, response) {
      const step = String(request.params.step || "").toUpperCase();
      if (!STEPS.includes(step)) return response.status(400).json({ error: { code: "INVALID_VERIFICATION_STEP", message: "Choose a valid verification step" } });
      const details = request.body?.details;
      const result = draftBodySchemas[step].safeParse(details);
      if (!result.success) return response.status(400).json({ error: { code: "INVALID_VERIFICATION", message: "Check the draft details" } });
      const data = result.data;
      if (step === "IDENTITY") delete data.idNumber;
      const current = await database.agentVerification.findUnique({ where: { agentId_step: { agentId: request.auth.account.id, step } }, select: { status: true } });
      if (current && ["PENDING_REVIEW", "APPROVED"].includes(current.status)) return response.status(409).json({ error: { code: "DRAFT_LOCKED", message: "This step is already submitted or approved" } });
      const submission = await database.agentVerification.upsert({
        where: { agentId_step: { agentId: request.auth.account.id, step } },
        create: { agentId: request.auth.account.id, step, status: "DRAFT", details: data },
        update: { status: "DRAFT", details: data, reason: null, reviewedAt: null },
      });
      return response.status(200).json({ success: true, submissionId: submission.id });
    },

    async submit(request, response) {
      const step = String(request.params.step || "").toUpperCase();
      if (!STEPS.includes(step)) return response.status(400).json({ error: { code: "INVALID_VERIFICATION_STEP", message: "Choose a valid verification step" } });
      const parsed = stepBodySchemas[step].safeParse(request.body?.details);
      const filesSchema = step === "CONTACT" ? z.array(documentSchema).max(0) : step === "IDENTITY" ? z.array(documentSchema).length(3) : z.array(documentSchema).length(1);
      const parsedFiles = filesSchema.safeParse(request.body?.files || []);
      if (!parsed.success || !parsedFiles.success) return response.status(400).json({ error: { code: "INVALID_VERIFICATION", message: "Check the submitted details and documents" } });
      const details = parsed.data;
      const files = parsedFiles.data;
      let identityDigest = null;
      const bytes = files.map((file, index) => toBytes(file, step === "IDENTITY" && index === 2 ? SELFIE_TYPES : ALLOWED_TYPES));
      if (bytes.some((value) => !value)) return response.status(400).json({ error: { code: "INVALID_VERIFICATION_FILE", message: "Each file must be an allowed type up to 5 MB" } });
      const normalizedPhone = step === "CONTACT" ? details.phone.replace(/\D/g, "") : "";
      if (step === "CONTACT" && (!/^\+?[\d\s().-]+$/.test(details.phone) || normalizedPhone.length < 8 || normalizedPhone.length > 15)) return response.status(400).json({ error: { code: "INVALID_PHONE", message: "Enter a valid phone number" } });
      if (step === "BUSINESS" && details.website && !/^https?:\/\//i.test(details.website)) return response.status(400).json({ error: { code: "INVALID_VERIFICATION", message: "Website must start with http:// or https://" } });
      if (step === "IDENTITY") {
        const normalized = details.idNumber.normalize("NFKC").replace(/[^\p{L}\p{N}]/gu, "").toUpperCase();
        if (normalized.length < 4) return response.status(400).json({ error: { code: "INVALID_VERIFICATION", message: "Enter a valid ID number" } });
        const idDigest = digestId(details.idNumber);
        const duplicate = await database.agentVerification.findFirst({ where: { step: "IDENTITY", idDigest, status: { in: ["PENDING_REVIEW", "APPROVED"] }, agentId: { not: request.auth.account.id } }, select: { id: true } });
        if (duplicate) return response.status(409).json({ error: { code: "DUPLICATE_ID", message: "This ID number has already been submitted for another account" } });
        delete details.idNumber;
        details.frontFileName = files[0].name;
        details.backFileName = files[1].name;
        details.selfieFileName = files[2].name;
        identityDigest = idDigest;
      }
      if (step === "BUSINESS") details.documentFileName = files[0].name;
      if (step === "IDENTITY" && (await database.agentVerification.findUnique({ where: { agentId_step: { agentId: request.auth.account.id, step: "CONTACT" } }, select: { status: true } }))?.status !== "APPROVED") {
        return response.status(409).json({ error: { code: "CONTACT_REQUIRED", message: "Contact review must be approved first" } });
      }
      if (step === "BUSINESS" && (await database.agentVerification.findUnique({ where: { agentId_step: { agentId: request.auth.account.id, step: "IDENTITY" } }, select: { status: true } }))?.status !== "APPROVED") {
        return response.status(409).json({ error: { code: "IDENTITY_REQUIRED", message: "Identity review must be approved first" } });
      }
      if (step === "BUSINESS" && (await database.agentVerification.findUnique({ where: { agentId_step: { agentId: request.auth.account.id, step: "CONTACT" } }, select: { status: true } }))?.status !== "APPROVED") {
        return response.status(409).json({ error: { code: "CONTACT_REQUIRED", message: "Contact review must be approved first" } });
      }
      const existingSubmission = await database.agentVerification.findUnique({ where: { agentId_step: { agentId: request.auth.account.id, step } }, select: { status: true } });
      if (existingSubmission && ["PENDING_REVIEW", "APPROVED"].includes(existingSubmission.status)) return response.status(409).json({ error: { code: "SUBMISSION_LOCKED", message: "This step is already submitted or approved" } });
      const submittedDetails = step === "CONTACT" ? { phone: details.phone.trim() } : details;
      const submission = await database.$transaction(async (transaction) => {
        const saved = await transaction.agentVerification.upsert({
          where: { agentId_step: { agentId: request.auth.account.id, step } },
          create: { agentId: request.auth.account.id, step, status: "PENDING_REVIEW", details: submittedDetails, idDigest: identityDigest || null },
          update: { status: "PENDING_REVIEW", details: submittedDetails, idDigest: identityDigest || null, reason: null, reviewedAt: null },
        });
        await transaction.agentVerificationDocument.deleteMany({ where: { submissionId: saved.id } });
        if (files.length) await transaction.agentVerificationDocument.createMany({ data: files.map((file, index) => {
          const encryptionIv = randomBytes(12);
          const cipher = createCipheriv("aes-256-gcm", currentDocumentKey, encryptionIv);
          const mediaData = Buffer.concat([cipher.update(bytes[index]), cipher.final()]);
          return { submissionId: saved.id, fileName: safeDocumentName(file.name), mediaType: file.type, mediaData, encryptionIv, encryptionTag: cipher.getAuthTag(), encryptionKeyVersion: currentDocumentKeyVersion };
        }) });
        return saved;
      });
      logger?.info({ event: "verification.submitted", accountId: request.auth.account.id, step, fileCount: files.length }, "Security event");
      return response.status(201).json({ success: true, submissionId: submission.id });
    },

    async listPending(request, response) {
      const items = await database.agentVerification.findMany({
        where: { status: "PENDING_REVIEW" },
        include: { agent: { include: { agentProfile: true, verificationSubmissions: { select: { step: true, status: true } } } }, documents: { select: { id: true, fileName: true } } },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: 200,
      });
      logger?.info({ event: "verification.review_queue_accessed", itemCount: items.length, remoteAddress: request.socket?.remoteAddress }, "Security event");
      return response.status(200).json({ submissions: items.map((item) => ({
        id: `${item.agentId}:${item.step.toLowerCase()}`,
        source: "backend",
        agentId: item.agentId,
        step: item.step.toLowerCase(),
        status: "pending_review",
        level: levelFor(item.agent.verificationSubmissions),
        suspended: item.agent.status === "SUSPENDED",
        agent: { name: item.agent.displayName, email: item.agent.email, agencyName: item.agent.agentProfile?.agencyName || "" },
        details: item.details,
        fileNames: item.documents.map((file) => file.fileName),
        documents: item.documents.map((file) => ({ id: file.id, name: file.fileName })),
      })) })
    },

    async getDocument(request, response) {
      if (!z.string().uuid().safeParse(request.params.documentId).success) return response.status(404).end();
      const document = await database.agentVerificationDocument.findFirst({
        where: { id: request.params.documentId, submission: { status: "PENDING_REVIEW" } },
        select: { fileName: true, mediaType: true, mediaData: true, encryptionIv: true, encryptionTag: true, encryptionKeyVersion: true },
      });
      if (!document) return response.status(404).end();
      const documentKey = documentKeyForVersion(document.encryptionKeyVersion);
      if (!documentKey) throw new Error("Verification document encryption key version is unavailable");
      const decipher = createDecipheriv("aes-256-gcm", documentKey, document.encryptionIv);
      decipher.setAuthTag(document.encryptionTag);
      const mediaData = Buffer.concat([decipher.update(document.mediaData), decipher.final()]);
      response.set({ "Content-Type": document.mediaType, "Content-Disposition": `attachment; filename="${safeDocumentName(document.fileName)}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
      logger?.info({ event: "verification.document_accessed", documentId: request.params.documentId, remoteAddress: request.socket?.remoteAddress }, "Security event");
      return response.status(200).send(mediaData);
    },

    async review(request, response) {
      const parsed = z.object({ decision: z.enum(["approve", "reject"]), reason: z.string().trim().max(500).optional().default("") }).safeParse(request.body);
      const step = String(request.params.step || "").toUpperCase();
      const agentId = z.string().uuid().safeParse(request.params.agentId);
      if (!agentId.success || !STEPS.includes(step) || !parsed.success || (parsed.data.decision === "reject" && !parsed.data.reason)) return response.status(400).json({ error: { code: "INVALID_REVIEW", message: "Choose a decision and provide a reason when rejecting" } });
      const current = await database.agentVerification.findUnique({ where: { agentId_step: { agentId: agentId.data, step } } });
      if (!current || current.status !== "PENDING_REVIEW") return response.status(409).json({ error: { code: "SUBMISSION_NOT_PENDING", message: "This submission is no longer awaiting review" } });
      const status = parsed.data.decision === "approve" ? "APPROVED" : "REJECTED";
      const updated = await database.$transaction(async (transaction) => {
        const claim = await transaction.agentVerification.updateMany({ where: { id: current.id, status: "PENDING_REVIEW" }, data: { status, reason: status === "REJECTED" ? parsed.data.reason : null, reviewedAt: new Date() } });
        if (claim.count !== 1) return false;
        if (status === "APPROVED" && step === "CONTACT") {
          await transaction.agentProfile.update({ where: { accountId: agentId.data }, data: { phoneNumber: current.details.phone } });
        }
        if (status === "APPROVED" && step === "BUSINESS") {
          await transaction.agentProfile.update({ where: { accountId: agentId.data }, data: { agencyName: current.details.agencyName } });
        }
        await transaction.agentVerificationDocument.deleteMany({ where: { submissionId: current.id } });
        return true;
      });
      if (!updated) return response.status(409).json({ error: { code: "SUBMISSION_NOT_PENDING", message: "This submission is no longer awaiting review" } });
      const account = await readAccount(agentId.data);
      logger?.info({ event: "verification.reviewed", agentId: agentId.data, step, decision: parsed.data.decision, remoteAddress: request.socket?.remoteAddress }, "Security event");
      return response.status(200).json({ success: true, verification: snapshot(account) });
    },

    async suspend(request, response) {
      const agentId = z.string().uuid().safeParse(request.params.agentId);
      if (!agentId.success) return response.status(400).json({ error: { code: "INVALID_AGENT", message: "Invalid agent" } });
      const account = await database.account.updateMany({ where: { id: agentId.data, agentProfile: { isNot: null } }, data: { status: "SUSPENDED" } });
      if (!account.count) return response.status(404).json({ error: { code: "AGENT_NOT_FOUND", message: "Agent not found" } });
      logger?.warn({ event: "verification.agent_suspended", agentId: agentId.data, remoteAddress: request.socket?.remoteAddress }, "Security event");
      return response.status(200).json({ success: true });
    },
  };
}
