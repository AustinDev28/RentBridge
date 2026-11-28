const configuredApiBaseUrl = import.meta.env.VITE_API_BASE_URL?.trim();
const API_BASE_URL = (configuredApiBaseUrl || (import.meta.env.DEV ? "http://localhost:4000/api/v1" : "")).replace(/\/$/, "");
const USER_SESSION_KEY = "rentbridge-user-session";
const AGENT_SESSION_KEY = "rentbridge-agent-session";
let publicStatusApiError = null;

async function requestAuth(path, options = {}) {
  return requestApi(`auth/${path}`, options);
}

async function requestApi(path, options = {}) {
  if (!API_BASE_URL) return { error: "API_BASE_URL_NOT_CONFIGURED" };
  try {
    const response = await fetch(`${API_BASE_URL}/${path}`, {
      ...options,
      credentials: options.credentials ?? "include",
      headers: {
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...options.headers,
      },
    });
    if (response.status === 204) return { success: true };
    const payload = await response.json().catch(() => null);
    if (!response.ok) return { error: payload?.error?.code || `HTTP_${response.status}` };
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return { error: "INVALID_RESPONSE" };
    return payload;
  } catch {
    return { error: "NETWORK_ERROR" };
  }
}

export function cacheAccount(account) {
  if (!account?.id || !["user", "agent"].includes(account.role)) return;
  const session = { id: account.id, name: account.name, email: account.email, role: account.role, authSource: "backend" };
  if (account.role === "agent") {
    session.agency = account.agency || "";
    session.phone = account.phone || "";
    window.localStorage.setItem(AGENT_SESSION_KEY, JSON.stringify(session));
    window.localStorage.removeItem(USER_SESSION_KEY);
    window.sessionStorage.removeItem(USER_SESSION_KEY);
  } else {
    window.localStorage.setItem(USER_SESSION_KEY, JSON.stringify(session));
    window.sessionStorage.removeItem(USER_SESSION_KEY);
    window.localStorage.removeItem(AGENT_SESSION_KEY);
  }
  window.dispatchEvent(new Event("rentbridge-auth-updated"));
}

export function clearCachedAccounts() {
  window.localStorage.removeItem(USER_SESSION_KEY);
  window.localStorage.removeItem(AGENT_SESSION_KEY);
  window.sessionStorage.removeItem(USER_SESSION_KEY);
  window.dispatchEvent(new Event("rentbridge-auth-updated"));
}

function clearBackendAccountCache() {
  for (const [storage, key] of [
    [window.localStorage, USER_SESSION_KEY],
    [window.localStorage, AGENT_SESSION_KEY],
    [window.sessionStorage, USER_SESSION_KEY],
  ]) {
    try {
      const session = JSON.parse(storage.getItem(key) || "null");
      if (session?.authSource === "backend") storage.removeItem(key);
    } catch {
      // Leave unrelated legacy session data untouched.
    }
  }
  window.dispatchEvent(new Event("rentbridge-auth-updated"));
}

export async function registerAccount(details) {
  return requestAuth("register", { method: "POST", body: JSON.stringify(details) });
}

export async function loginAccount(email, password, role) {
  return requestAuth("login", { method: "POST", body: JSON.stringify({ email, password, role }) });
}

export async function refreshAccountSession() {
  const result = await requestAuth("session");
  if (result.account) cacheAccount(result.account);
  else if (["UNAUTHENTICATED", "EMAIL_NOT_VERIFIED"].includes(result.error)) clearBackendAccountCache();
  return result;
}

export async function revokeAccountSession() {
  clearCachedAccounts();
  return requestAuth("session", { method: "DELETE" });
}

export async function requestPasswordReset(email) {
  return requestAuth("password-reset/request", {
    method: "POST",
    body: JSON.stringify({ email }),
  });
}

export async function completePasswordReset(token, password) {
  return requestAuth("password-reset/complete", {
    method: "POST",
    body: JSON.stringify({ token, password }),
  });
}

export async function requestEmailVerification(email) {
  return requestAuth("email-verification/request", {
    method: "POST",
    body: JSON.stringify({ email }),
  });
}

export async function completeEmailVerification(token, password) {
  const result = await requestAuth("email-verification/complete", {
    method: "POST",
    body: JSON.stringify({ token, password }),
  });
  if (result.account) cacheAccount(result.account);
  return result;
}

export async function getAgentListings() {
  return requestApi("agent/listings");
}

export async function createAgentListing(listing) {
  return requestApi("agent/listings", { method: "POST", body: JSON.stringify(listing) });
}

export async function updateAgentListingStatus(id, status) {
  return requestApi(`agent/listings/${encodeURIComponent(id)}/status`, {
    method: "PATCH", body: JSON.stringify({ status }),
  });
}

export async function deleteAgentListing(id) {
  return requestApi(`agent/listings/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export async function getPublicListings() {
  return requestApi("listings");
}

export async function getPublicAgents() {
  return requestApi("agents");
}

export async function getAgentVerification() {
  return requestApi("agent/verification");
}

export async function saveAgentVerificationDraft(step, details) {
  return requestApi(`agent/verification/${encodeURIComponent(step)}/draft`, {
    method: "POST", body: JSON.stringify({ details }),
  });
}

export async function submitAgentVerification(step, details, files = []) {
  const encodedFiles = [];
  for (const file of files) {
    try {
      encodedFiles.push({ name: file.name, type: file.type, data: await fileToBase64(file) });
    } catch {
      return { error: "INVALID_VERIFICATION_FILE" };
    }
  }
  return requestApi(`agent/verification/${encodeURIComponent(step)}`, {
    method: "POST", body: JSON.stringify({ details, files: encodedFiles }),
  });
}

export async function getDevVerificationSubmissions() {
  return requestApi("dev/verification/submissions", { credentials: "omit" });
}

export async function reviewDevVerificationSubmission(agentId, step, decision, reason = "") {
  return requestApi(`dev/verification/submissions/${encodeURIComponent(agentId)}/${encodeURIComponent(step)}`, {
    method: "PATCH", body: JSON.stringify({ decision, reason }), credentials: "omit",
  });
}

export function getVerificationDocumentUrl(documentId) {
  return `${API_BASE_URL}/dev/verification/documents/${encodeURIComponent(documentId)}`;
}

export async function downloadVerificationDocument(documentId) {
  try {
    const response = await fetch(getVerificationDocumentUrl(documentId), { credentials: "omit" });
    if (!response.ok) return { error: `HTTP_${response.status}` };
    return { blob: await response.blob() };
  } catch {
    return { error: "NETWORK_ERROR" };
  }
}

export async function suspendDevAgent(agentId) {
  return requestApi(`dev/verification/agents/${encodeURIComponent(agentId)}/suspend`, { method: "POST", credentials: "omit" });
}

export async function getPendingListingReviews() {
  return requestApi("dev/listings/review");
}

export async function reviewListing(id, decision) {
  return requestApi(`dev/listings/review/${encodeURIComponent(id)}`, {
    method: "PATCH", body: JSON.stringify({ decision }),
  });
}

function withAbsoluteMediaUrl(status) {
  return { ...status, mediaUrl: status.mediaUrl?.startsWith("/") ? `${API_BASE_URL.replace(/\/api\/v1$/, "")}${status.mediaUrl}` : status.mediaUrl };
}

function withAbsoluteNotificationUrl(notification) {
  return { ...notification, imageUrl: notification.imageUrl?.startsWith("/") ? `${API_BASE_URL.replace(/\/api\/v1$/, "")}${notification.imageUrl}` : notification.imageUrl };
}

export async function getAgentFeedPreferences() {
  return requestApi("agent/feed/preferences");
}

export async function followAgentAccount(agentId) {
  return requestApi(`agent/follows/${encodeURIComponent(agentId)}`, { method: "POST" });
}

export async function unfollowAgentAccount(agentId) {
  return requestApi(`agent/follows/${encodeURIComponent(agentId)}`, { method: "DELETE" });
}

export async function muteAgentAccount(agentId) {
  return requestApi(`agent/mutes/${encodeURIComponent(agentId)}`, { method: "POST" });
}

export async function unmuteAgentAccount(agentId) {
  return requestApi(`agent/mutes/${encodeURIComponent(agentId)}`, { method: "DELETE" });
}

export async function getAgentStatusNotifications() {
  const result = await requestApi("agent/status-notifications");
  return result.notifications
    ? { ...result, notifications: result.notifications.map(withAbsoluteNotificationUrl) }
    : result;
}

export async function markAgentStatusNotificationsRead(ids) {
  return requestApi("agent/status-notifications/read", {
    method: "PATCH",
    body: JSON.stringify(ids ? { ids } : {}),
  });
}

export async function getPublicStatuses() {
  const result = await requestApi("statuses");
  if (!Array.isArray(result?.statuses)) {
    publicStatusApiError = result?.error || "INVALID_RESPONSE";
    return { error: publicStatusApiError, statuses: [] };
  }
  publicStatusApiError = null;
  return { ...result, statuses: result.statuses.map(withAbsoluteMediaUrl) };
}

export function getPublicStatusApiError() {
  return publicStatusApiError;
}

export async function getAgentStatuses() {
  const result = await requestApi("agent/statuses");
  return result.statuses ? { ...result, statuses: result.statuses.map(withAbsoluteMediaUrl) } : result;
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",", 2)[1] || "");
    reader.onerror = () => reject(new Error("Could not read selected media"));
    reader.readAsDataURL(file);
  });
}

export async function createAgentStatus({ listingId, file, mediaType, durationSeconds, caption }) {
  let mediaData;
  try {
    mediaData = await fileToBase64(file);
  } catch {
    return { error: "INVALID_MEDIA" };
  }
  const result = await requestApi("agent/statuses", {
    method: "POST",
    body: JSON.stringify({ listingId, mediaData, mediaType: file.type, durationSeconds, caption }),
  });
  return result.status ? { ...result, status: withAbsoluteMediaUrl(result.status) } : result;
}

export async function deleteAgentStatus(id) {
  return requestApi(`agent/statuses/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export async function markAgentStatusViewed(id) {
  return requestApi(`statuses/${encodeURIComponent(id)}/view`, { method: "POST" });
}

export async function recordAgentStatusAction(id, action) {
  return requestApi(`statuses/${encodeURIComponent(id)}/action`, {
    method: "POST", body: JSON.stringify({ action }),
  });
}
