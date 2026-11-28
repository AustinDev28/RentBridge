import { z } from "zod";

const uuidSchema = z.string().uuid();
const readNotificationsSchema = z.object({
  ids: z.array(z.string().uuid()).max(100).optional(),
});

const notificationStatusSelect = {
  id: true,
  agentId: true,
  mediaType: true,
  agent: {
    select: {
      id: true,
      displayName: true,
      agentProfile: { select: { agencyName: true } },
      verificationSubmissions: {
        where: { step: "BUSINESS", status: "APPROVED" },
        select: { id: true },
      },
    },
  },
};

function invalidId(response) {
  return response.status(400).json({ error: { code: "INVALID_AGENT_ID", message: "Agent ID must be a valid UUID" } });
}

async function findActiveAgent(database, agentId) {
  const agent = await database.account.findUnique({
    where: { id: agentId },
    select: { id: true, status: true, agentProfile: { select: { id: true } } },
  });
  return agent?.status === "ACTIVE" && agent.agentProfile ? agent : null;
}

function serializeNotification(notification) {
  const agent = notification.status.agent;
  const mediaType = notification.status.mediaType.startsWith("video/") ? "video" : "image";
  return {
    id: notification.id,
    agentId: notification.status.agentId,
    statusId: notification.status.id,
    imageUrl: `/api/v1/statuses/${notification.status.id}/media`,
    mediaType,
    createdAt: notification.createdAt.toISOString(),
    read: Boolean(notification.readAt),
    agent: {
      id: agent.id,
      name: agent.displayName,
      agency: agent.agentProfile?.agencyName || "Independent agent",
      verified: Boolean(agent.verificationSubmissions?.length),
    },
  };
}

export function createFeedController({ database }) {
  return {
    async getPreferences(request, response) {
      const viewerId = request.auth.account.id;
      const [follows, mutes] = await Promise.all([
        database.agentFollow.findMany({ where: { viewerId }, select: { agentId: true } }),
        database.agentMute.findMany({ where: { viewerId }, select: { agentId: true } }),
      ]);
      return response.status(200).json({
        followedAgentIds: follows.map(({ agentId }) => agentId),
        mutedAgentIds: mutes.map(({ agentId }) => agentId),
      });
    },

    async follow(request, response) {
      const parsedId = uuidSchema.safeParse(request.params.agentId);
      if (!parsedId.success) return invalidId(response);
      const viewerId = request.auth.account.id;
      const agentId = parsedId.data;
      if (viewerId === agentId) {
        return response.status(409).json({ error: { code: "CANNOT_FOLLOW_SELF", message: "You cannot follow your own account" } });
      }
      if (!await findActiveAgent(database, agentId)) {
        return response.status(404).json({ error: { code: "AGENT_NOT_FOUND", message: "Agent not found" } });
      }
      await database.agentFollow.upsert({
        where: { viewerId_agentId: { viewerId, agentId } },
        create: { viewerId, agentId },
        update: {},
      });
      return response.status(200).json({ following: true });
    },

    async unfollow(request, response) {
      const parsedId = uuidSchema.safeParse(request.params.agentId);
      if (!parsedId.success) return invalidId(response);
      await database.agentFollow.deleteMany({
        where: { viewerId: request.auth.account.id, agentId: parsedId.data },
      });
      return response.status(200).json({ following: false });
    },

    async mute(request, response) {
      const parsedId = uuidSchema.safeParse(request.params.agentId);
      if (!parsedId.success) return invalidId(response);
      const viewerId = request.auth.account.id;
      const agentId = parsedId.data;
      if (viewerId === agentId) {
        return response.status(409).json({ error: { code: "CANNOT_MUTE_SELF", message: "You cannot mute your own account" } });
      }
      if (!await findActiveAgent(database, agentId)) {
        return response.status(404).json({ error: { code: "AGENT_NOT_FOUND", message: "Agent not found" } });
      }
      await database.agentMute.upsert({
        where: { viewerId_agentId: { viewerId, agentId } },
        create: { viewerId, agentId },
        update: {},
      });
      return response.status(200).json({ muted: true });
    },

    async unmute(request, response) {
      const parsedId = uuidSchema.safeParse(request.params.agentId);
      if (!parsedId.success) return invalidId(response);
      await database.agentMute.deleteMany({
        where: { viewerId: request.auth.account.id, agentId: parsedId.data },
      });
      return response.status(200).json({ muted: false });
    },

    async listNotifications(request, response) {
      const notifications = await database.statusNotification.findMany({
        where: {
          recipientId: request.auth.account.id,
          status: {
            is: {
              state: "ACTIVE",
              expiresAt: { gt: new Date() },
              agent: { is: { status: "ACTIVE" } },
              listing: { is: { status: "ACTIVE" } },
            },
          },
        },
        include: { status: { select: notificationStatusSelect } },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 50,
      });
      return response.status(200).json({ notifications: notifications.map(serializeNotification) });
    },

    async markNotificationsRead(request, response) {
      const parsed = readNotificationsSchema.safeParse(request.body || {});
      if (!parsed.success) {
        return response.status(400).json({ error: { code: "INVALID_NOTIFICATION_IDS", message: "Notification IDs must be valid UUIDs" } });
      }
      const result = await database.statusNotification.updateMany({
        where: {
          recipientId: request.auth.account.id,
          readAt: null,
          ...(parsed.data.ids ? { id: { in: parsed.data.ids } } : {}),
        },
        data: { readAt: new Date() },
      });
      return response.status(200).json({ updated: result.count });
    },
  };
}
