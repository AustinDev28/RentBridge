export function createAgentDirectoryController({ database }) {
  return {
    async listPublic(_request, response) {
      const now = new Date();
      const agents = await database.account.findMany({
        where: {
          status: "ACTIVE",
          agentProfile: { isNot: null },
          OR: [
            { listings: { some: { status: "ACTIVE" } } },
            { statuses: { some: { state: "ACTIVE", expiresAt: { gt: now }, listing: { status: "ACTIVE" } } } },
          ],
        },
        select: {
          id: true,
          displayName: true,
          agentProfile: { select: { agencyName: true } },
          verificationSubmissions: { where: { step: "BUSINESS", status: "APPROVED" }, select: { id: true } },
          listings: { where: { status: "ACTIVE" }, select: { location: true } },
          statuses: { where: { state: "ACTIVE", expiresAt: { gt: now }, listing: { status: "ACTIVE" } }, select: { id: true } },
        },
        orderBy: [{ displayName: "asc" }, { id: "asc" }],
        take: 200,
      });
      return response.status(200).json({ agents: agents.map((agent) => ({
        id: agent.id,
        name: agent.displayName,
        agency: agent.agentProfile?.agencyName || "Independent agent",
        areas: [...new Set(agent.listings.map((listing) => listing.location.split(",")[0].trim()).filter(Boolean))].slice(0, 8),
        activeListingCount: agent.listings.length,
        activePostCount: agent.statuses.length,
        verified: agent.verificationSubmissions.length > 0,
      })) });
    },
  };
}
