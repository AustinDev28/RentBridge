import { clearSessionCookie, getCookieToken, hashSessionToken } from "../services/auth.service.js";

export function requireAuth({ database, config = {}, role }) {
  return async function authenticate(request, response, next) {
    const token = getCookieToken(request);
    if (!token) {
      return response.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Sign in to continue" } });
    }

    try {
      const session = await database.accountSession.findUnique({
        where: { tokenHash: hashSessionToken(token) },
        include: { account: { include: { agentProfile: true } } },
      });
      if (!session || session.revokedAt || session.expiresAt <= new Date() || session.account.status !== "ACTIVE") {
        clearSessionCookie(response, config.nodeEnv === "production");
        return response.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Sign in to continue" } });
      }
      if (config.nodeEnv === "production" && !session.account.emailVerifiedAt) {
        await database.accountSession.updateMany({
          where: { id: session.id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        clearSessionCookie(response, true);
        return response.status(403).json({ error: { code: "EMAIL_NOT_VERIFIED", message: "Verify your email before continuing" } });
      }
      if (role === "AGENT" && (session.role !== "AGENT" || !session.account.agentProfile)) {
        return response.status(403).json({ error: { code: "ACCESS_DENIED", message: "Agent access is required" } });
      }
      request.auth = { account: session.account, role: session.role, sessionId: session.id };
      return next();
    } catch (error) {
      return next(error);
    }
  };
}
