import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(scryptCallback);
const PASSWORD_COST = 16_384;
const PASSWORD_BLOCK_SIZE = 8;
const PASSWORD_PARALLELIZATION = 1;
const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
const PASSWORD_RESET_LIFETIME_MS = 20 * 60 * 1000;
const EMAIL_VERIFICATION_LIFETIME_MS = 24 * 60 * 60 * 1000;
const TOKEN_BYTES = 32;

export const SESSION_COOKIE = "rentbridge_session_v2";
const LEGACY_SESSION_COOKIE = "rentbridge_session";

export function normalizeEmail(email) {
  return email.trim().toLowerCase();
}

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const derivedKey = await scrypt(password, salt, 64, {
    N: PASSWORD_COST,
    r: PASSWORD_BLOCK_SIZE,
    p: PASSWORD_PARALLELIZATION,
    maxmem: 64 * 1024 * 1024,
  });
  return `scrypt$${PASSWORD_COST}$${PASSWORD_BLOCK_SIZE}$${PASSWORD_PARALLELIZATION}$${salt.toString("base64url")}$${derivedKey.toString("base64url")}`;
}

export async function verifyPassword(password, encodedHash) {
  const [scheme, cost, blockSize, parallelization, saltValue, keyValue] = String(encodedHash || "").split("$");
  if (scheme !== "scrypt" || !/^\d+$/.test(cost) || !/^\d+$/.test(blockSize) || !/^\d+$/.test(parallelization) || !saltValue || !keyValue) return false;
  const expected = Buffer.from(keyValue, "base64url");
  if (!expected.length) return false;
  try {
    const actual = await scrypt(password, Buffer.from(saltValue, "base64url"), expected.length, {
      N: Number(cost), r: Number(blockSize), p: Number(parallelization), maxmem: 64 * 1024 * 1024,
    });
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function createSessionToken() {
  return randomBytes(TOKEN_BYTES).toString("base64url");
}

export function createPasswordResetToken() {
  return randomBytes(TOKEN_BYTES).toString("base64url");
}

export function createEmailVerificationToken() {
  return randomBytes(TOKEN_BYTES).toString("base64url");
}

export function hashSessionToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

export function getSessionExpiry() {
  return new Date(Date.now() + SESSION_LIFETIME_MS);
}

export function getPasswordResetExpiry() {
  return new Date(Date.now() + PASSWORD_RESET_LIFETIME_MS);
}

export function getEmailVerificationExpiry() {
  return new Date(Date.now() + EMAIL_VERIFICATION_LIFETIME_MS);
}

export function getCookieToken(request) {
  const cookieHeader = request.headers.cookie;
  if (typeof cookieHeader !== "string") return null;
  let legacyToken = null;
  for (const part of cookieHeader.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    const name = part.slice(0, separator).trim();
    if (name !== SESSION_COOKIE && name !== LEGACY_SESSION_COOKIE) continue;
    try {
      const token = decodeURIComponent(part.slice(separator + 1).trim()) || null;
      if (name === SESSION_COOKIE) return token;
      legacyToken ||= token;
    } catch {
      if (name === SESSION_COOKIE) return null;
    }
  }
  return legacyToken;
}

export function setSessionCookie(response, token, expiresAt, isProduction) {
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    "HttpOnly",
    "Path=/api/v1",
    `SameSite=${isProduction ? "None" : "Lax"}`,
    `Expires=${expiresAt.toUTCString()}`,
  ];
  if (isProduction) parts.push("Secure");
  const expireLegacyCookie = `${LEGACY_SESSION_COOKIE}=; HttpOnly; Path=/api/v1/auth; SameSite=Lax; Expires=Thu, 01 Jan 1970 00:00:00 GMT${isProduction ? "; Secure" : ""}`;
  response.setHeader("Set-Cookie", [parts.join("; "), expireLegacyCookie]);
}

export function clearSessionCookie(response, isProduction) {
  const parts = [
    `${SESSION_COOKIE}=`,
    "HttpOnly",
    "Path=/api/v1",
    `SameSite=${isProduction ? "None" : "Lax"}`,
    "Expires=Thu, 01 Jan 1970 00:00:00 GMT",
  ];
  if (isProduction) parts.push("Secure");
  const expireLegacyCookie = `${LEGACY_SESSION_COOKIE}=; HttpOnly; Path=/api/v1/auth; SameSite=Lax; Expires=Thu, 01 Jan 1970 00:00:00 GMT${isProduction ? "; Secure" : ""}`;
  response.setHeader("Set-Cookie", [parts.join("; "), expireLegacyCookie]);
}

export function toPublicAccount(account, role) {
  return {
    id: account.id,
    name: account.displayName,
    email: account.email,
    role: role.toLowerCase(),
    ...(role === "AGENT" ? {
      agency: account.agentProfile?.agencyName || "",
      phone: account.agentProfile?.phoneNumber || "",
    } : {}),
  };
}

export { SESSION_LIFETIME_MS };
