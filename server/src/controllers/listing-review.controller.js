import { z } from "zod";
import { publicListing } from "./listing.controller.js";

const reviewSchema = z.object({
  decision: z.enum(["approve", "reject"]),
});

function localDevelopmentOnly(request, response, next, config) {
  const address = request.socket.remoteAddress;
  const isLoopback = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(address);
  if (config?.nodeEnv !== "development" || !isLoopback) {
    return response.status(404).json({ error: { code: "NOT_FOUND", message: "Not found" } });
  }
  return next();
}

export function createListingReviewController({ database, config, logger }) {
  return {
    guard(request, response, next) {
      return localDevelopmentOnly(request, response, next, config);
    },

    async listPending(request, response) {
      const listings = await database.propertyListing.findMany({
        where: { status: "PENDING_REVIEW" },
        include: { agent: { include: { agentProfile: true } } },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: 100,
      });
      logger?.info({ event: "listing.review_queue_accessed", itemCount: listings.length, remoteAddress: request.socket?.remoteAddress }, "Security event");
      return response.status(200).json({ listings: listings.map(publicListing) });
    },

    async review(request, response) {
      const id = z.string().uuid().safeParse(request.params.id);
      const parsed = reviewSchema.safeParse(request.body);
      if (!id.success || !parsed.success) {
        return response.status(400).json({ error: { code: "INVALID_REVIEW", message: "Choose approve or reject" } });
      }
      const updated = await database.propertyListing.updateMany({
        where: { id: id.data, status: "PENDING_REVIEW" },
        data: {
          status: parsed.data.decision === "approve" ? "ACTIVE" : "REJECTED",
          reviewedAt: new Date(),
        },
      });
      if (updated.count !== 1) {
        return response.status(409).json({ error: { code: "LISTING_REVIEW_CONFLICT", message: "This listing is no longer awaiting review" } });
      }
      const listing = await database.propertyListing.findUnique({
        where: { id: id.data },
        include: { agent: { include: { agentProfile: true } } },
      });
      logger?.info({ event: "listing.reviewed", listingId: id.data, decision: parsed.data.decision, remoteAddress: request.socket?.remoteAddress }, "Security event");
      return response.status(200).json({ listing: publicListing(listing) });
    },
  };
}
