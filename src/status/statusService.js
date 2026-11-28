// Legacy sessions keep status state in browser storage; backend accounts persist feed state through the API.
// Real push notifications need a backend, a service worker, and Web Push.
import { getAgentWorkspace, getCurrentAgent } from "../agent/authService.js";
import { getCurrentUser } from "../user/userAuthService.js";
import { getUserSettings } from "../user/userSettings.js";
import { STATUS_AREAS } from "./areaCatalog.js";
import { isStatusExpired } from "./utils/statusTime.js";
import { deleteStatusMedia, resolveStatusMedia, saveStatusMedia } from "./mediaStore.js";
import { getPostingAccess, getVerificationSnapshot, isAgentPublic, recordPublishedPost } from "../agent/verification/verificationService.js";
import { USE_AGENT_VERIFICATION } from "../agent/verification/config.js";
import {
  createAgentStatus, deleteAgentStatus, followAgentAccount, getAgentFeedPreferences, getAgentStatusNotifications,
  getAgentStatuses, getPublicStatuses, markAgentStatusViewed, markAgentStatusNotificationsRead,
  muteAgentAccount, recordAgentStatusAction, unfollowAgentAccount, unmuteAgentAccount,
} from "../auth/api.js";

const STORE_KEY = "rentbridge-status-store";
const FEED_PREFERENCES_TTL = 15_000;
const feedPreferencesByAccount = new Map();
const delay = () => new Promise((resolve) => window.setTimeout(resolve, 140));
const emptyStore = () => ({ posts: null, followsByUser: {}, mutedByUser: {}, seenByPost: {}, notifications: [], promptedUsers: {} });

function readStore() {
  try {
    const stored = JSON.parse(window.localStorage.getItem(STORE_KEY) || "null");
    return { ...emptyStore(), ...(stored && typeof stored === "object" ? stored : {}) };
  } catch {
    return emptyStore();
  }
}

function writeStore(store) {
  window.localStorage.setItem(STORE_KEY, JSON.stringify(store));
  window.dispatchEvent(new Event("rentbridge-status-updated"));
}

function getViewerId() {
  return getCurrentAgent()?.id || getCurrentUser()?.id || "visitor-guest";
}

function getBackendViewer() {
  const account = getCurrentAgent() || getCurrentUser();
  return account?.authSource === "backend" ? account : null;
}

function localFeedPreferences() {
  const store = readStore();
  const viewerId = getViewerId();
  return {
    followedAgentIds: store.followsByUser[viewerId] || [],
    mutedAgentIds: store.mutedByUser[viewerId] || [],
  };
}

async function getFeedPreferences({ refresh = false } = {}) {
  const account = getBackendViewer();
  if (!account) return localFeedPreferences();
  let entry = feedPreferencesByAccount.get(account.id);
  if (!entry) {
    entry = { value: { followedAgentIds: [], mutedAgentIds: [] }, fetchedAt: 0, pending: null, version: 0 };
    feedPreferencesByAccount.set(account.id, entry);
  }
  if (entry.pending) return entry.pending;
  if (!refresh && entry.fetchedAt && Date.now() - entry.fetchedAt < FEED_PREFERENCES_TTL) return entry.value;
  const requestVersion = entry.version;
  entry.pending = getAgentFeedPreferences().then((result) => {
    if (entry.version === requestVersion && Array.isArray(result.followedAgentIds) && Array.isArray(result.mutedAgentIds)) {
      entry.value = { followedAgentIds: result.followedAgentIds, mutedAgentIds: result.mutedAgentIds };
      entry.fetchedAt = Date.now();
    }
    return entry.value;
  }).finally(() => { entry.pending = null; });
  return entry.pending;
}

function updateCachedFeedPreference(kind, agentId, enabled) {
  const account = getBackendViewer();
  if (!account) return;
  let entry = feedPreferencesByAccount.get(account.id);
  if (!entry) {
    entry = { value: { followedAgentIds: [], mutedAgentIds: [] }, fetchedAt: Date.now(), pending: null, version: 0 };
    feedPreferencesByAccount.set(account.id, entry);
  }
  entry.version += 1;
  const key = kind === "follow" ? "followedAgentIds" : "mutedAgentIds";
  const current = entry.value[key] || [];
  entry.value = { ...entry.value, [key]: enabled ? [...new Set([...current, agentId])] : current.filter((id) => id !== agentId) };
  entry.fetchedAt = Date.now();
  window.dispatchEvent(new Event("rentbridge-status-updated"));
}

function allPosts(store = readStore()) {
  if (!Array.isArray(store.posts)) {
    store.posts = [];
    writeStore(store);
  } else if (store.posts.some((post) => post.isDemo || /^(mock-|simulated-)/.test(String(post.id)))) {
    store.posts = store.posts.filter((post) => !post.isDemo && !/^(mock-|simulated-)/.test(String(post.id)));
    writeStore(store);
  }
  return store.posts;
}

function savePosts(posts, store = readStore()) {
  store.posts = posts;
  writeStore(store);
}

function refreshExpiry(posts, store) {
  let changed = false;
  const next = posts.map((post) => {
    if (post.status === "active" && isStatusExpired(post)) {
      changed = true;
      return { ...post, status: "expired" };
    }
    return post;
  });
  if (changed) savePosts(next, store);
  return next;
}

function listingIsUnavailable(post) {
  if (!post.listingId) return false;
  const listing = getAgentWorkspace(post.agentId).listings.find((item) => item.id === post.listingId);
  return Boolean(listing && !/^(active|available)$/i.test(listing.status || ""));
}

export function getAgentProfile(agentId) {
  const currentAgent = getCurrentAgent();
  let profile;
  if (currentAgent?.id === agentId) {
    const workspace = getAgentWorkspace(agentId);
    profile = { ...workspace.profile, id: agentId, name: workspace.profile.name || currentAgent.name, agency: workspace.profile.agency || "Independent agent", phone: workspace.profile.phone || currentAgent.phone || "", area: workspace.profile.area || "" };
  } else {
    profile = { id: agentId, name: "RentBridge Agent", agency: "Independent agent", verified: false, location: "" };
  }
  if (!USE_AGENT_VERIFICATION) return profile;
  const verification = getVerificationSnapshot(agentId);
  return { ...profile, verified: verification.level >= 3, suspended: verification.suspended };
}

function postArea(post) {
  if (typeof post.area === "string" && STATUS_AREAS.some((area) => area.name === post.area)) return post.area;
  const location = String(post.location || "").toLowerCase();
  const matchingArea = STATUS_AREAS.find((area) => location.includes(area.name.toLowerCase()));
  return matchingArea?.name || getAgentProfile(post.agentId).area || "";
}

function normalizePostArea(post) {
  const area = postArea(post);
  const savedLocation = typeof post.location === "string" ? post.location.trim() : "";
  const savedArea = typeof post.area === "string" ? post.area.trim() : "";
  const location = savedLocation || savedArea || getAgentProfile(post.agentId).location || area || "Lagos, Nigeria";
  return { ...post, location, area, sqft: Number(post.sqft ?? (typeof post.area === "number" ? post.area : 0)) };
}

export async function getAreas() {
  await delay();
  const store = readStore();
  const posts = refreshExpiry(allPosts(store), store);
  const remoteResult = await getPublicStatuses();
  const counts = new Map();
  [...posts.filter((post) => post.status === "active" && !listingIsUnavailable(post)), ...(remoteResult.statuses || [])].forEach((post) => {
    const name = postArea(post);
    if (!STATUS_AREAS.some((area) => area.name === name)) return;
    if (!counts.has(name)) counts.set(name, new Set());
    counts.get(name).add(post.agentId);
  });
  return STATUS_AREAS.map((area) => ({ ...area, count: counts.get(area.name)?.size || 0 }));
}

export async function getUpdates(filter = "all") {
  await delay();
  const store = readStore();
  const posts = refreshExpiry(allPosts(store), store);
  const viewerId = getViewerId();
  const preferences = await getFeedPreferences();
  const following = preferences.followedAgentIds;
  const muted = preferences.mutedAgentIds;
  const options = typeof filter === "object" && filter !== null
    ? { area: filter.area || "", type: filter.type || "all" }
    : { area: "", type: filter };
  const localPosts = await Promise.all(posts
    .filter((post) => post.status === "active" && !listingIsUnavailable(post) && !muted.includes(post.agentId) && isAgentPublic(post.agentId))
    .filter((post) => options.type === "all" || (options.type === "following" ? following.includes(post.agentId) : post.type === options.type))
    .filter((post) => !options.area || options.area === "all" || postArea(post) === options.area)
    .map(async (post) => {
      const seenByIds = store.seenByPost[post.id] || [];
      return resolveStatusMedia({ ...normalizePostArea(post), seen: seenByIds.includes(viewerId), seenByCount: Math.max(post.viewCount || 0, seenByIds.length), agent: getAgentProfile(post.agentId) });
    })
  );
  const remoteResult = await getPublicStatuses();
  const remotePosts = (remoteResult.statuses || [])
    .filter((post) => !muted.includes(post.agentId))
    .filter((post) => options.type === "all" || (options.type === "following" ? following.includes(post.agentId) : post.type === options.type))
    .filter((post) => !options.area || options.area === "all" || postArea(post) === options.area)
    .map((post) => ({
      ...normalizePostArea(post),
      seen: (store.seenByPost[post.id] || []).includes(viewerId),
      seenByCount: Math.max(post.viewCount || 0, (store.seenByPost[post.id] || []).length),
      agent: { ...post.agent, verified: post.agent.verified ?? getAgentProfile(post.agentId).verified },
    }));
  const remoteIds = new Set(remotePosts.map((post) => post.id));
  return [...remotePosts, ...localPosts.filter((post) => !remoteIds.has(post.id))]
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

export async function getRecentlyActiveAgents({ area = "", type = "all" } = {}) {
  await delay();
  const store = readStore();
  const posts = allPosts(store);
  const preferences = await getFeedPreferences();
  const following = preferences.followedAgentIds;
  const muted = preferences.mutedAgentIds;
  const cutoff = Date.now() - 7 * 86400000;
  const latestByAgent = new Map();
  posts.filter((post) => post.status !== "removed" && new Date(post.createdAt).getTime() >= cutoff && !listingIsUnavailable(post) && !muted.includes(post.agentId) && isAgentPublic(post.agentId))
    .filter((post) => (!area || area === "all" || postArea(post) === area)
      && (type === "all" || (type === "following" ? following.includes(post.agentId) : post.type === type)))
    .forEach((post) => {
      const current = latestByAgent.get(post.agentId);
      if (!current || new Date(post.createdAt) > new Date(current.createdAt)) latestByAgent.set(post.agentId, post);
    });
  const remoteResult = await getPublicStatuses();
  (remoteResult.statuses || [])
    .filter((post) => !muted.includes(post.agentId))
    .filter((post) => (!area || area === "all" || postArea(post) === area)
      && (type === "all" || (type === "following" ? following.includes(post.agentId) : post.type === type)))
    .forEach((post) => {
      const current = latestByAgent.get(post.agentId);
      if (!current || new Date(post.createdAt) > new Date(current.createdAt)) latestByAgent.set(post.agentId, post);
    });
  return [...latestByAgent.values()].sort((first, second) => new Date(second.createdAt) - new Date(first.createdAt))
    .map((post) => ({ agent: { ...getAgentProfile(post.agentId), ...post.agent }, area: postArea(post), type: post.type, createdAt: post.createdAt }));
}

export async function getFollowedAgentIds(options) {
  if (!getCurrentAgent() && !getCurrentUser()) return [];
  const preferences = await getFeedPreferences(options);
  return preferences.followedAgentIds;
}

export async function getMutedAgentIds(options) {
  const preferences = await getFeedPreferences(options);
  return preferences.mutedAgentIds;
}

export async function getMutedUpdates() {
  await delay();
  const store = readStore();
  const posts = refreshExpiry(allPosts(store), store);
  const preferences = await getFeedPreferences();
  const muted = preferences.mutedAgentIds;
  const localMutedPosts = posts.filter((post) => post.status === "active" && muted.includes(post.agentId) && !listingIsUnavailable(post) && isAgentPublic(post.agentId))
    .map(async (post) => resolveStatusMedia({ ...post, agent: getAgentProfile(post.agentId), seenByCount: Math.max(post.viewCount || 0, (store.seenByPost[post.id] || []).length) }));
  const resolvedLocal = await Promise.all(localMutedPosts);
  const remoteResult = await getPublicStatuses();
  const remoteMuted = (remoteResult.statuses || []).filter((post) => muted.includes(post.agentId)).map((post) => ({
    ...normalizePostArea(post),
    seen: (store.seenByPost[post.id] || []).includes(getViewerId()),
    seenByCount: Math.max(post.viewCount || 0, (store.seenByPost[post.id] || []).length),
  }));
  const remoteIds = new Set(remoteMuted.map((post) => post.id));
  return [...remoteMuted, ...resolvedLocal.filter((post) => !remoteIds.has(post.id))]
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

export async function getMyStatuses(agentId) {
  await delay();
  const store = readStore();
  const posts = refreshExpiry(allPosts(store), store);
  let mine = await Promise.all(posts.filter((post) => post.agentId === agentId && post.status !== "removed")
    .map(async (post) => resolveStatusMedia({ ...post, seenByCount: Math.max(post.viewCount || 0, (store.seenByPost[post.id] || []).length) })));
  if (getCurrentAgent()?.authSource === "backend") {
    const result = await getAgentStatuses();
    if (result.statuses) {
      const remoteIds = new Set(result.statuses.map((post) => post.id));
      mine = [...result.statuses, ...mine.filter((post) => !remoteIds.has(post.id))];
    }
  }
  return mine.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

export async function markSeen(postId) {
  if (/^[0-9a-f-]{36}$/i.test(postId)) {
    await markAgentStatusViewed(postId);
    return { id: postId };
  }
  const store = readStore();
  const posts = allPosts(store);
  const post = posts.find((item) => item.id === postId);
  if (!post || post.status !== "active" || isStatusExpired(post)) return null;
  const viewerId = getViewerId();
  const seenByIds = store.seenByPost[postId] || [];
  if (!seenByIds.includes(viewerId)) {
    store.seenByPost[postId] = [...seenByIds, viewerId];
    const updated = posts.map((item) => item.id === postId ? { ...item, viewCount: (item.viewCount || 0) + 1 } : item);
    savePosts(updated, store);
  }
  return { ...post, seenByCount: store.seenByPost[postId]?.length || seenByIds.length };
}

export async function recordStatusAction(postId, action) {
  if (!["propertyTapCount", "contactTapCount"].includes(action)) return;
  if (/^[0-9a-f-]{36}$/i.test(postId)) {
    await recordAgentStatusAction(postId, action);
    return;
  }
  const store = readStore();
  const posts = allPosts(store);
  const target = posts.find((post) => post.id === postId);
  if (!target || target.status !== "active" || isStatusExpired(target) || getCurrentAgent()?.id === target.agentId) return;
  store.posts = posts.map((post) => post.id === postId ? { ...post, [action]: (post[action] || 0) + 1 } : post);
  writeStore(store);
}

export async function followAgent(agentId) {
  if (!getCurrentAgent() && !getCurrentUser()) return { following: false, requiresSignIn: true, offerBrowserNotifications: false };
  if (getBackendViewer()) {
    const result = await followAgentAccount(agentId);
    if (result.error) return { following: false, error: result.error, offerBrowserNotifications: false };
    updateCachedFeedPreference("follow", agentId, true);
    return { following: true, offerBrowserNotifications: false };
  }
  await delay();
  const store = readStore();
  const viewerId = getViewerId();
  const current = store.followsByUser[viewerId] || [];
  if (current.includes(agentId)) return { following: true, offerBrowserNotifications: false };
  store.followsByUser[viewerId] = [...current, agentId];
  const offerBrowserNotifications = typeof window.Notification !== "undefined"
    && window.Notification.permission === "default"
    && !store.promptedUsers[viewerId];
  if (offerBrowserNotifications) store.promptedUsers[viewerId] = true;
  writeStore(store);
  return { following: true, offerBrowserNotifications };
}

export async function unfollowAgent(agentId) {
  if (getBackendViewer()) {
    const result = await unfollowAgentAccount(agentId);
    if (result.error) return result;
    updateCachedFeedPreference("follow", agentId, false);
    return result;
  }
  await delay();
  const store = readStore();
  const viewerId = getViewerId();
  store.followsByUser[viewerId] = (store.followsByUser[viewerId] || []).filter((id) => id !== agentId);
  writeStore(store);
}

export async function muteAgent(agentId) {
  if (getBackendViewer()) {
    const result = await muteAgentAccount(agentId);
    if (result.error) return result;
    updateCachedFeedPreference("mute", agentId, true);
    return result;
  }
  await delay();
  const store = readStore();
  const viewerId = getViewerId();
  const current = store.mutedByUser[viewerId] || [];
  store.mutedByUser[viewerId] = current.includes(agentId) ? current : [...current, agentId];
  writeStore(store);
}

export async function unmuteAgent(agentId) {
  if (getBackendViewer()) {
    const result = await unmuteAgentAccount(agentId);
    if (result.error) return result;
    updateCachedFeedPreference("mute", agentId, false);
    return result;
  }
  await delay();
  const store = readStore();
  const viewerId = getViewerId();
  store.mutedByUser[viewerId] = (store.mutedByUser[viewerId] || []).filter((id) => id !== agentId);
  writeStore(store);
}

function addNotificationsForFollowers(post, store) {
  for (const [recipientId, followedIds] of Object.entries(store.followsByUser)) {
    if (!followedIds.includes(post.agentId) || (store.mutedByUser[recipientId] || []).includes(post.agentId)) continue;
    const settings = getUserSettings(recipientId);
    if (settings.inAppStatusNotifications) {
    store.notifications.unshift({
        id: `notification-${post.id}-${recipientId}`,
        recipientId,
        agentId: post.agentId,
        statusId: post.id,
        imageUrl: post.imageUrl,
      mediaType: post.mediaType || "image",
        createdAt: post.createdAt,
        read: false,
      });
    }
    if (settings.browserStatusNotifications && typeof window.Notification !== "undefined" && window.Notification.permission === "granted") {
      try { new window.Notification(`${getAgentProfile(post.agentId).name} posted a new update`, { body: post.location, icon: post.imageUrl }); } catch { /* Browser notifications are optional in this prototype. */ }
    }
  }
}

export async function createPost(data) {
  // In production, verification, suspension, and posting limits must be enforced on the server.
  const access = await getPostingAccess(data.agentId);
  if (!access.allowed) return { error: access.reason };
  if (getCurrentAgent()?.authSource === "backend") {
    const result = await createAgentStatus(data);
    if (result.error === "LISTING_UNAVAILABLE") return { error: "listing_unavailable" };
    if (result.error === "STATUS_LIMIT") return { error: "limit" };
    if (result.error) return { error: result.error === "NETWORK_ERROR" ? "network_error" : "invalid_media" };
    await recordPublishedPost(data.agentId, result.status.id);
    return { post: result.status };
  }
  await delay();
  const store = readStore();
  const posts = allPosts(store);
  const listing = getAgentWorkspace(data.agentId).listings.find((item) => item.id === data.listingId);
  if (!listing || !/^(active|available)$/i.test(listing.status || "")) return { error: "listing_unavailable" };
  const recent = posts.filter((post) => post.agentId === data.agentId && Date.now() - new Date(post.createdAt).getTime() < 86400000);
  if (recent.length >= access.dailyLimit) return { error: "limit" };
  if (!(data.file instanceof Blob)) return { error: "invalid_media" };
  let mediaId;
  try {
    mediaId = await saveStatusMedia(data.file);
  } catch {
    return { error: "media_storage_unavailable" };
  }
  const createdAt = new Date().toISOString();
  const { file, imageUrl, ...details } = data;
  const post = {
    ...details,
    id: `status-${Date.now()}`,
    type: listing.listingType === "sale" ? "buy" : "rent",
    price: Number(listing.price),
    location: listing.location,
    beds: Number(listing.beds || 0),
    propertyType: listing.category || "Property",
    area: (typeof listing.area === "string" && listing.area) || postArea({ location: listing.location, agentId: data.agentId }),
    sqft: Number(listing.sqft || 0),
    agentPhone: getAgentProfile(data.agentId).phone || "",
    mediaId,
    mediaType: data.mediaType || "image",
    durationSeconds: Number(data.durationSeconds || 0),
    createdAt,
    expiresAt: new Date(Date.now() + 86400000).toISOString(),
    status: "active",
    viewCount: 0,
    propertyTapCount: 0,
    contactTapCount: 0,
  };
  addNotificationsForFollowers(post, store);
  store.posts = [post, ...posts];
  writeStore(store);
  await recordPublishedPost(data.agentId, post.id);
  return { post: await resolveStatusMedia(post) };
}

export async function deletePost(postId) {
  if (getCurrentAgent()?.authSource === "backend" && /^[0-9a-f-]{36}$/i.test(postId)) {
    const result = await deleteAgentStatus(postId);
    if (result.error) return result;
    window.dispatchEvent(new Event("rentbridge-status-updated"));
    return { success: true };
  }
  await delay();
  const store = readStore();
  const agent = getCurrentAgent();
  const target = allPosts(store).find((post) => post.id === postId && post.agentId === agent?.id);
  store.posts = allPosts(store).map((post) => post.id === postId && post.agentId === agent?.id ? { ...post, status: "removed" } : post);
  writeStore(store);
  if (target?.mediaId) await deleteStatusMedia(target.mediaId).catch(() => {});
}

export async function getNotifications() {
  if (getBackendViewer()) {
    const result = await getAgentStatusNotifications();
    return Array.isArray(result.notifications) ? result.notifications : [];
  }
  await delay();
  const viewerId = getViewerId();
  const store = readStore();
  const posts = allPosts(store);
  const notifications = store.notifications.filter((item) => {
    if (item.recipientId !== viewerId) return false;
    const post = posts.find((entry) => entry.id === item.statusId);
    return !post || isAgentPublic(post.agentId);
  }).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  return Promise.all(notifications.map(async (item) => {
    const post = posts.find((entry) => entry.id === item.statusId);
    if (!post) return item;
    const media = await resolveStatusMedia(post);
    return { ...item, imageUrl: media.mediaUrl, mediaType: media.mediaType };
  }));
}

export async function markNotificationsRead(ids) {
  if (getBackendViewer()) {
    const result = await markAgentStatusNotificationsRead(ids);
    if (!result.error) window.dispatchEvent(new Event("rentbridge-status-updated"));
    return result;
  }
  await delay();
  const store = readStore();
  const viewerId = getViewerId();
  const selected = ids ? new Set(ids) : null;
  store.notifications = store.notifications.map((item) => item.recipientId === viewerId && (!selected || selected.has(item.id)) ? { ...item, read: true } : item);
  writeStore(store);
}

export function requestBrowserNotifications() {
  if (typeof window.Notification === "undefined" || window.Notification.permission !== "default") return Promise.resolve("unsupported");
  return window.Notification.requestPermission();
}
