import { z } from "zod";

const MAX_MEDIA_BYTES = 20 * 1024 * 1024;
const statusSelect = {
  id: true,
  agentId: true,
  listingId: true,
  mediaType: true,
  caption: true,
  durationSeconds: true,
  viewCount: true,
  propertyTapCount: true,
  contactTapCount: true,
  state: true,
  createdAt: true,
  expiresAt: true,
  agent: { select: { id: true, displayName: true, agentProfile: { select: { agencyName: true, phoneNumber: true } }, verificationSubmissions: { where: { step: "BUSINESS", status: "APPROVED" }, select: { id: true } } } },
  listing: { select: { id: true, listingType: true, price: true, location: true, beds: true, category: true, sqft: true, contactPhone: true } },
};
const createSchema = z.object({
  listingId: z.string().uuid(),
  mediaData: z.string().min(1).max(28_000_000),
  mediaType: z.enum(["image/jpeg", "image/png", "image/webp", "video/mp4", "video/webm"]),
  durationSeconds: z.coerce.number().finite().min(0).max(30).default(0),
  caption: z.string().trim().max(150).default(""),
});

function invalid(response) {
  return response.status(400).json({ error: { code: "INVALID_STATUS", message: "Check the status details and media file" } });
}

function matchesMediaSignature(bytes, mediaType) {
  if (mediaType === "image/jpeg") return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mediaType === "image/png") return bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (mediaType === "image/webp") return bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
  if (mediaType === "video/mp4") return bytes.length >= 16 && bytes.toString("ascii", 4, 8) === "ftyp" && bytes.readUInt32BE(0) >= 16;
  if (mediaType === "video/webm") return bytes.length >= 4 && bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
  return false;
}

function serialize(status) {
  const listing = status.listing;
  const agent = status.agent;
  return {
    id: status.id,
    agentId: status.agentId,
    listingId: status.listingId,
    type: listing.listingType === "SALE" ? "buy" : "rent",
    mediaUrl: status.expiresAt > new Date() ? `/api/v1/statuses/${status.id}/media` : "",
    mediaType: status.mediaType.startsWith("video/") ? "video" : "image",
    caption: status.caption,
    durationSeconds: status.durationSeconds,
    price: Number(listing.price),
    location: listing.location,
    beds: listing.beds,
    propertyType: listing.category,
    area: "",
    sqft: listing.sqft,
    agentPhone: listing.contactPhone || agent.agentProfile?.phoneNumber || "",
    agent: {
      id: agent.id,
      name: agent.displayName,
      agency: agent.agentProfile?.agencyName || "Independent agent",
      phone: agent.agentProfile?.phoneNumber || "",
      verified: Boolean(agent.verificationSubmissions?.length),
    },
    createdAt: status.createdAt.toISOString(),
    expiresAt: status.expiresAt.toISOString(),
    status: status.state.toLowerCase(),
    viewCount: status.viewCount,
    propertyTapCount: status.propertyTapCount,
    contactTapCount: status.contactTapCount,
    seenByCount: status.viewCount,
    seen: false,
  };
}

export function createStatusController({ database }) {
  return {
    async listPublic(_request, response) {
      const statuses = await database.agentStatus.findMany({
        where: { state: "ACTIVE", expiresAt: { gt: new Date() }, listing: { status: "ACTIVE" }, agent: { status: "ACTIVE" } },
        select: statusSelect,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 100,
      });
      return response.status(200).json({ statuses: statuses.map(serialize) });
    },

    async getMedia(request, response) {
      const id = z.string().uuid().safeParse(request.params.id);
      if (!id.success) return response.status(404).end();
      const status = await database.agentStatus.findFirst({
        where: { id: id.data, state: "ACTIVE", expiresAt: { gt: new Date() }, listing: { status: "ACTIVE" }, agent: { status: "ACTIVE" } },
        select: { mediaData: true, mediaType: true },
      });
      if (!status?.mediaData) return response.status(404).end();
      response.set({
        "Content-Type": status.mediaType,
        "Cache-Control": "public, max-age=300",
        "Cross-Origin-Resource-Policy": "cross-origin",
        "X-Content-Type-Options": "nosniff",
      });
      return response.status(200).send(status.mediaData);
    },

    async listMine(request, response) {
      const statuses = await database.agentStatus.findMany({
        where: { agentId: request.auth.account.id, state: { not: "REMOVED" } },
        select: statusSelect,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 100,
      });
      return response.status(200).json({ statuses: statuses.map(serialize) });
    },

    async create(request, response) {
      const parsed = createSchema.safeParse(request.body);
      if (!parsed.success) return invalid(response);
      const input = parsed.data;
      if (input.mediaData.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(input.mediaData)) return invalid(response);
      const mediaData = Buffer.from(input.mediaData, "base64");
      if (!mediaData.length || mediaData.length > MAX_MEDIA_BYTES || mediaData.toString("base64") !== input.mediaData || !matchesMediaSignature(mediaData, input.mediaType) || (input.mediaType.startsWith("image/") && input.durationSeconds !== 0) || (input.mediaType.startsWith("video/") && input.durationSeconds <= 0)) return invalid(response);
      const listing = await database.propertyListing.findFirst({
        where: { id: input.listingId, agentId: request.auth.account.id, status: "ACTIVE" },
      });
      if (!listing) return response.status(409).json({ error: { code: "LISTING_UNAVAILABLE", message: "Choose one of your active listings" } });
      const approvals = await database.agentVerification.findMany({ where: { agentId: request.auth.account.id, status: "APPROVED" }, select: { step: true } });
      const approvedSteps = new Set(approvals.map((item) => item.step));
      const level = approvedSteps.has("BUSINESS") ? 3 : approvedSteps.has("IDENTITY") ? 2 : 0;
      if (level < 2) return response.status(403).json({ error: { code: "VERIFICATION_REQUIRED", message: "Identity verification approval is required before posting" } });
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const recentCount = await database.agentStatus.count({ where: { agentId: request.auth.account.id, createdAt: { gte: since } } });
      const dailyLimit = level >= 3 ? 5 : 2;
      if (recentCount >= dailyLimit) return response.status(429).json({ error: { code: "STATUS_LIMIT", message: "The 24-hour status limit has been reached" } });
      const created = await database.$transaction(async (transaction) => {
        const status = await transaction.agentStatus.create({
          data: {
            agentId: request.auth.account.id,
            listingId: listing.id,
            mediaData,
            mediaType: input.mediaType,
            durationSeconds: input.durationSeconds,
            caption: input.caption,
            expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
          },
          select: statusSelect,
        });
        const [followers, mutedViewers] = await Promise.all([
          transaction.agentFollow.findMany({ where: { agentId: request.auth.account.id }, select: { viewerId: true } }),
          transaction.agentMute.findMany({ where: { agentId: request.auth.account.id }, select: { viewerId: true } }),
        ]);
        const mutedViewerIds = new Set(mutedViewers.map(({ viewerId }) => viewerId));
        const recipients = followers
          .map(({ viewerId }) => viewerId)
          .filter((viewerId) => !mutedViewerIds.has(viewerId));
        if (recipients.length) {
          await transaction.statusNotification.createMany({
            data: recipients.map((recipientId) => ({ recipientId, statusId: status.id })),
            skipDuplicates: true,
          });
        }
        return status;
      });
      return response.status(201).json({ status: serialize(created) });
    },

    async remove(request, response) {
      const id = z.string().uuid().safeParse(request.params.id);
      if (!id.success) return response.status(404).json({ error: { code: "STATUS_NOT_FOUND", message: "Status not found" } });
      const result = await database.agentStatus.updateMany({
        where: { id: id.data, agentId: request.auth.account.id, state: "ACTIVE" },
        data: { state: "REMOVED", mediaData: null },
      });
      if (result.count !== 1) return response.status(404).json({ error: { code: "STATUS_NOT_FOUND", message: "Status not found" } });
      return response.status(204).end();
    },

    async markViewed(request, response) {
      const id = z.string().uuid().safeParse(request.params.id);
      if (!id.success) return response.status(404).json({ error: { code: "STATUS_NOT_FOUND", message: "Status not found" } });
      const updated = await database.agentStatus.updateMany({
        where: { id: id.data, state: "ACTIVE", expiresAt: { gt: new Date() } },
        data: { viewCount: { increment: 1 } },
      });
      if (updated.count !== 1) return response.status(404).json({ error: { code: "STATUS_NOT_FOUND", message: "Status not found" } });
      return response.status(204).end();
    },

    async recordAction(request, response) {
      const id = z.string().uuid().safeParse(request.params.id);
      const parsed = z.object({ action: z.enum(["propertyTapCount", "contactTapCount"]) }).safeParse(request.body);
      if (!id.success || !parsed.success) return invalid(response);
      const updated = await database.agentStatus.updateMany({
        where: { id: id.data, state: "ACTIVE", expiresAt: { gt: new Date() }, listing: { status: "ACTIVE" } },
        data: { [parsed.data.action]: { increment: 1 } },
      });
      if (updated.count !== 1) return response.status(404).json({ error: { code: "STATUS_NOT_FOUND", message: "Status not found" } });
      return response.status(204).end();
    },
  };
}
