import { z } from "zod";
import {
  clearSessionCookie,
  createEmailVerificationToken,
  createPasswordResetToken,
  createSessionToken,
  getCookieToken,
  getSessionExpiry,
  getPasswordResetExpiry,
  getEmailVerificationExpiry,
  hashPassword,
  hashSessionToken,
  normalizeEmail,
  setSessionCookie,
  toPublicAccount,
  verifyPassword,
} from "../services/auth.service.js";
import { sendEmailVerificationEmail, sendPasswordChangedEmail, sendPasswordResetEmail, sendWelcomeEmail } from "../services/email.service.js";

const registerSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email().max(320),
  password: z.string().min(8).max(128),
  role: z.enum(["user", "agent"]).default("user"),
  phone: z.string().trim().min(1).max(32).optional(),
  agencyName: z.string().trim().max(160).optional(),
  acceptedTerms: z.boolean().optional(),
}).superRefine((body, context) => {
  if (body.role === "agent" && !body.phone) {
    context.addIssue({ code: "custom", path: ["phone"], message: "Phone number is required for agent registration" });
  }
  if (body.role === "agent" && body.acceptedTerms !== true) {
    context.addIssue({ code: "custom", path: ["acceptedTerms"], message: "Terms must be accepted for agent registration" });
  }
});

const loginSchema = z.object({
  email: z.string().trim().email().max(320),
  password: z.string().min(1).max(128),
  role: z.enum(["user", "agent"]).optional(),
});

const passwordResetRequestSchema = z.object({ email: z.string().trim().email().max(320) });
const emailVerificationRequestSchema = z.object({ email: z.string().trim().email().max(320) });
const emailVerificationCompleteSchema = z.object({
  token: z.string().min(32).max(128),
  password: z.string().min(8).max(128),
});
const passwordResetCompleteSchema = z.object({
  token: z.string().min(32).max(128),
  password: z.string().min(8).max(128),
});

function invalidBody(response) {
  return response.status(400).json({
    error: { code: "INVALID_REQUEST", message: "Check the submitted account details" },
  });
}

function isUniqueViolation(error) {
  return error?.code === "P2002" || error?.code === "23505";
}

function createAccountSession({ account, role, database, response, isProduction }) {
  const token = createSessionToken();
  const expiresAt = getSessionExpiry();
  return database.accountSession.create({
    data: {
      accountId: account.id,
      role,
      tokenHash: hashSessionToken(token),
      expiresAt,
    },
  }).then(() => {
    setSessionCookie(response, token, expiresAt, isProduction);
    return { account: toPublicAccount(account, role), expiresAt: expiresAt.toISOString() };
  });
}

async function issueEmailVerification({ database, account, config, logger }) {
  const now = new Date();
  const token = createEmailVerificationToken();
  const expiresAt = getEmailVerificationExpiry();
  await database.$transaction(async (transaction) => {
    await transaction.emailVerificationToken.updateMany({
      where: { accountId: account.id, usedAt: null },
      data: { usedAt: now },
    });
    await transaction.emailVerificationToken.create({
      data: { accountId: account.id, tokenHash: hashSessionToken(token), expiresAt },
    });
  });
  try {
    await sendEmailVerificationEmail({ config, account, token });
  } catch (error) {
    logger?.error({ err: error, accountId: account.id }, "Email verification delivery failed");
  }
}

export function createAuthController({ database, config = {}, logger }) {
  const isProduction = config.nodeEnv === "production";

  return {
    async register(request, response) {
      const parsed = registerSchema.safeParse(request.body);
      if (!parsed.success) return invalidBody(response);

      const input = parsed.data;
      const role = input.role === "agent" ? "AGENT" : "USER";
      const email = normalizeEmail(input.email);
      try {
        const passwordHash = await hashPassword(input.password);
        const account = await database.account.create({
          data: {
            displayName: input.name,
            email,
            passwordHash,
            emailVerifiedAt: isProduction ? null : new Date(),
            ...(role === "AGENT" ? {
              agentProfile: {
                create: {
                  displayName: input.name,
                  phoneNumber: input.phone,
                  agencyName: input.agencyName || null,
                },
              },
            } : {}),
          },
          include: { agentProfile: true },
        });
        if (isProduction) {
          await issueEmailVerification({ database, account, config, logger });
          logger?.info({ event: "auth.email_verification_requested", accountId: account.id }, "Security event");
          return response.status(201).json({ emailVerificationRequired: true });
        }
        const session = await createAccountSession({ account, role, database, response, isProduction });
        if (config.resendApiKey && config.resendFromEmail) {
          try {
            await sendWelcomeEmail({ config, account, role });
          } catch (emailError) {
            logger?.error({ err: emailError, accountId: account.id }, "Welcome email delivery failed");
          }
        }
        logger?.info({ event: "auth.account_registered", accountId: account.id, role }, "Security event");
        return response.status(201).json(session);
      } catch (error) {
        if (isUniqueViolation(error)) {
          logger?.warn({ event: "auth.registration_duplicate_email" }, "Security event");
          return response.status(409).json({ error: { code: "EMAIL_IN_USE", message: "An account with this email already exists" } });
        }
        throw error;
      }
    },

    async login(request, response) {
      const parsed = loginSchema.safeParse(request.body);
      if (!parsed.success) return invalidBody(response);

      const input = parsed.data;
      const account = await database.account.findUnique({
        where: { email: normalizeEmail(input.email) },
        include: { agentProfile: true },
      });
      if (!account || account.status !== "ACTIVE" || !account.passwordHash || !(await verifyPassword(input.password, account.passwordHash))) {
        logger?.warn({ event: "auth.login_failed" }, "Security event");
        return response.status(401).json({ error: { code: "INVALID_CREDENTIALS", message: "Email or password is incorrect" } });
      }
      if (isProduction && !account.emailVerifiedAt) {
        logger?.warn({ event: "auth.login_email_unverified", accountId: account.id }, "Security event");
        return response.status(403).json({ error: { code: "EMAIL_NOT_VERIFIED", message: "Verify your email before signing in" } });
      }

      const role = account.agentProfile ? "AGENT" : "USER";
      if (input.role && input.role.toUpperCase() !== role) {
        logger?.warn({ event: "auth.login_role_denied", accountId: account.id }, "Security event");
        return response.status(403).json({ error: { code: "ACCESS_DENIED", message: "This account cannot access that area" } });
      }
      const session = await createAccountSession({ account, role, database, response, isProduction });
      logger?.info({ event: "auth.login_succeeded", accountId: account.id, role }, "Security event");
      return response.status(200).json(session);
    },

    async requestEmailVerification(request, response) {
      const parsed = emailVerificationRequestSchema.safeParse(request.body);
      if (!parsed.success) return invalidBody(response);
      if (!config.resendApiKey || !config.resendFromEmail) {
        return response.status(503).json({ error: { code: "EMAIL_NOT_CONFIGURED", message: "Email verification is not available" } });
      }

      const startedAt = Date.now();
      const account = await database.account.findUnique({ where: { email: normalizeEmail(parsed.data.email) } });
      if (account?.status === "ACTIVE" && !account.emailVerifiedAt) {
        const now = new Date();
        const recentRequest = await database.emailVerificationToken.findFirst({
          where: { accountId: account.id, createdAt: { gt: new Date(now.getTime() - 2 * 60 * 1000) } },
          select: { id: true },
        });
        if (!recentRequest) await issueEmailVerification({ database, account, config, logger });
      }

      const remainingDelay = 250 - (Date.now() - startedAt);
      if (remainingDelay > 0) await new Promise((resolve) => setTimeout(resolve, remainingDelay));
      logger?.info({ event: "auth.email_verification_requested" }, "Security event");
      return response.status(202).json({ message: "If the account exists and needs verification, a new email will be sent." });
    },

    async completeEmailVerification(request, response) {
      const parsed = emailVerificationCompleteSchema.safeParse(request.body);
      if (!parsed.success) return invalidBody(response);

      const now = new Date();
      const tokenHash = hashSessionToken(parsed.data.token);
      const verification = await database.emailVerificationToken.findUnique({
        where: { tokenHash },
        include: { account: { include: { agentProfile: true } } },
      });
      if (!verification || verification.usedAt || verification.expiresAt <= now || verification.account.status !== "ACTIVE") {
        return response.status(400).json({ error: { code: "EMAIL_VERIFICATION_INVALID", message: "This verification link is invalid or has expired" } });
      }

      const passwordHash = await hashPassword(parsed.data.password);
      const completed = await database.$transaction(async (transaction) => {
        const claim = await transaction.emailVerificationToken.updateMany({
          where: { id: verification.id, usedAt: null, expiresAt: { gt: now } },
          data: { usedAt: now },
        });
        if (claim.count !== 1) return false;
        const activeAccount = await transaction.account.updateMany({
          where: { id: verification.accountId, status: "ACTIVE" },
          data: { emailVerifiedAt: verification.account.emailVerifiedAt || now, passwordHash },
        });
        if (activeAccount.count !== 1) return false;
        await transaction.accountSession.updateMany({
          where: { accountId: verification.accountId, revokedAt: null },
          data: { revokedAt: now },
        });
        await transaction.emailVerificationToken.updateMany({
          where: { accountId: verification.accountId, id: { not: verification.id }, usedAt: null },
          data: { usedAt: now },
        });
        return true;
      });
      if (!completed) {
        return response.status(400).json({ error: { code: "EMAIL_VERIFICATION_INVALID", message: "This verification link is invalid or has expired" } });
      }

      const account = await database.account.findUnique({
        where: { id: verification.accountId },
        include: { agentProfile: true },
      });
      const role = account.agentProfile ? "AGENT" : "USER";
      const session = await createAccountSession({ account, role, database, response, isProduction });
      try {
        await sendWelcomeEmail({ config, account, role });
      } catch (error) {
        logger?.error({ err: error, accountId: account.id }, "Welcome email delivery failed");
      }
      logger?.info({ event: "auth.email_verified", accountId: account.id, role }, "Security event");
      return response.status(200).json(session);
    },

    async getSession(request, response) {
      const token = getCookieToken(request);
      if (!token) return response.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Sign in to continue" } });

      const session = await database.accountSession.findUnique({
        where: { tokenHash: hashSessionToken(token) },
        include: { account: { include: { agentProfile: true } } },
      });
      if (!session || session.revokedAt || session.expiresAt <= new Date() || session.account.status !== "ACTIVE") {
        clearSessionCookie(response, isProduction);
        return response.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Sign in to continue" } });
      }
      if (isProduction && !session.account.emailVerifiedAt) {
        await database.accountSession.updateMany({
          where: { id: session.id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        clearSessionCookie(response, true);
        return response.status(403).json({ error: { code: "EMAIL_NOT_VERIFIED", message: "Verify your email before continuing" } });
      }

      return response.status(200).json({
        account: toPublicAccount(session.account, session.role),
        expiresAt: session.expiresAt.toISOString(),
      });
    },

    async logout(request, response) {
      const token = getCookieToken(request);
      if (token) {
        const result = await database.accountSession.updateMany({
          where: { tokenHash: hashSessionToken(token), revokedAt: null },
          data: { revokedAt: new Date() },
        });
        if (result.count) logger?.info({ event: "auth.session_revoked" }, "Security event");
      }
      clearSessionCookie(response, isProduction);
      return response.status(204).end();
    },

    async requestPasswordReset(request, response) {
      const parsed = passwordResetRequestSchema.safeParse(request.body);
      if (!parsed.success) return invalidBody(response);
      if (!config.resendApiKey || !config.resendFromEmail) {
        return response.status(503).json({ error: { code: "EMAIL_NOT_CONFIGURED", message: "Password reset email is not available" } });
      }

      const startedAt = Date.now();
      const email = normalizeEmail(parsed.data.email);
      const account = await database.account.findUnique({ where: { email } });
      if (account?.status === "ACTIVE") {
        const now = new Date();
        const recentRequest = await database.passwordResetToken.findFirst({
          where: { accountId: account.id, createdAt: { gt: new Date(now.getTime() - 2 * 60 * 1000) } },
          select: { id: true },
        });
        if (!recentRequest) {
          const token = createPasswordResetToken();
          const expiresAt = getPasswordResetExpiry();
          await database.$transaction(async (transaction) => {
            await transaction.passwordResetToken.deleteMany({
              where: { accountId: account.id, OR: [{ usedAt: { not: null } }, { expiresAt: { lte: now } }] },
            });
            await transaction.passwordResetToken.updateMany({
              where: { accountId: account.id, usedAt: null },
              data: { usedAt: now },
            });
            await transaction.passwordResetToken.create({
              data: { accountId: account.id, tokenHash: hashSessionToken(token), expiresAt },
            });
          });
          try {
            await sendPasswordResetEmail({ config, account, token });
          } catch (error) {
            logger?.error({ err: error, accountId: account.id }, "Password reset email delivery failed");
          }
        }
      }

      const remainingDelay = 250 - (Date.now() - startedAt);
      if (remainingDelay > 0) await new Promise((resolve) => setTimeout(resolve, remainingDelay));
      logger?.info({ event: "auth.password_reset_requested" }, "Security event");
      return response.status(202).json({ message: "If an account exists for that email, a password reset link will be sent." });
    },

    async completePasswordReset(request, response) {
      const parsed = passwordResetCompleteSchema.safeParse(request.body);
      if (!parsed.success) return invalidBody(response);

      const tokenHash = hashSessionToken(parsed.data.token);
      const now = new Date();
      const resetToken = await database.passwordResetToken.findUnique({
        where: { tokenHash },
        include: { account: true },
      });
      if (!resetToken || resetToken.usedAt || resetToken.expiresAt <= now || resetToken.account.status !== "ACTIVE") {
        return response.status(400).json({ error: { code: "RESET_TOKEN_INVALID", message: "This password reset link is invalid or has expired" } });
      }

      const passwordHash = await hashPassword(parsed.data.password);
      const completed = await database.$transaction(async (transaction) => {
        const claim = await transaction.passwordResetToken.updateMany({
          where: { id: resetToken.id, usedAt: null, expiresAt: { gt: now } },
          data: { usedAt: now },
        });
        if (claim.count !== 1) return false;
        await transaction.account.update({
          where: { id: resetToken.accountId },
          data: { passwordHash, emailVerifiedAt: resetToken.account.emailVerifiedAt || now },
        });
        await transaction.accountSession.updateMany({
          where: { accountId: resetToken.accountId, revokedAt: null },
          data: { revokedAt: now },
        });
        await transaction.passwordResetToken.updateMany({
          where: { accountId: resetToken.accountId, id: { not: resetToken.id }, usedAt: null },
          data: { usedAt: now },
        });
        await transaction.emailVerificationToken.updateMany({
          where: { accountId: resetToken.accountId, usedAt: null },
          data: { usedAt: now },
        });
        return true;
      });
      if (!completed) {
        return response.status(400).json({ error: { code: "RESET_TOKEN_INVALID", message: "This password reset link is invalid or has expired" } });
      }

      try {
        await sendPasswordChangedEmail({ config, account: resetToken.account });
      } catch (error) {
        logger?.error({ err: error, accountId: resetToken.accountId }, "Password change notification email delivery failed");
      }
      logger?.info({ event: "auth.password_reset_completed", accountId: resetToken.accountId }, "Security event");
      return response.status(200).json({ message: "Password updated. Sign in with your new password." });
    },
  };
}
