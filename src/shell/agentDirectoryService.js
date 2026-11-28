import { getAgentProfile, getFollowedAgentIds, getUpdates, followAgent, unfollowAgent } from "../status/statusService.js";
import { getPublicAgents } from "../auth/api.js";

export async function getDirectoryAgents() {
  const posts = await getUpdates("all");
  const remoteResult = await getPublicAgents();
  const following = await getFollowedAgentIds();
  const agents = new Map();
  posts.forEach((post) => agents.set(post.agentId, post.agent || getAgentProfile(post.agentId)));
  (remoteResult.agents || []).forEach((agent) => {
    const existing = agents.get(agent.id) || {};
    agents.set(agent.id, { ...existing, ...agent });
  });
  return [...agents.values()].map((agent) => ({
    ...agent,
    activePostCount: Math.max(Number(agent.activePostCount || 0), posts.filter((post) => post.agentId === agent.id).length),
    following: following.includes(agent.id),
  }));
}

export async function toggleAgentFollow(agentId, following) {
  if (following) await unfollowAgent(agentId);
  else await followAgent(agentId);
}

export { getUpdates };
