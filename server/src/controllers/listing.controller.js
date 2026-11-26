import { z } from "zod";

const listingFields = {
  title: z.string().trim().min(5).max(160),
  listingType: z.enum(["rent", "sale"]),
  category: z.string().trim().min(2).max(80),
  price: z.coerce.number().finite().positive().max(100_000_000_000),
  location: z.string().trim().min(3).max(240),
  contactPhone: z.string().trim().max(32).optional().nullable(),
  beds: z.coerce.number().int().min(0).max(50).default(0),
  baths: z.coerce.number().int().min(0).max(50).default(0),
  sqft: z.coerce.number().int().min(0).max(100_000).default(0),
  description: z.string().trim().max(5000).default(""),
  amenities: z.array(z.string().trim().min(1).max(80)).max(30).default([]),
};

const createListingSchema = z.object(listingFields);
const updateListingSchema = z.object({
  title: listingFields.title.optional(),
  listingType: listingFields.listingType.optional(),
  category: listingFields.category.optional(),
  price: listingFields.price.optional(),
  location: listingFields.location.optional(),
  contactPhone: listingFields.contactPhone.optional(),
  beds: listingFields.beds.optional(),
  baths: listingFields.baths.optional(),
  sqft: listingFields.sqft.optional(),
  description: listingFields.description.optional(),
  amenities: listingFields.amenities.optional(),
}).refine((value) => Object.keys(value).length > 0);

const publicQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  listingType: z.enum(["rent", "sale"]).optional(),
  category: z.string().trim().min(1).max(80).optional(),
  location: z.string().trim().min(1).max(120).optional(),
  minPrice: z.coerce.number().finite().nonnegative().optional(),
  maxPrice: z.coerce.number().finite().positive().optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

const listingStatuses = {
  PENDING_REVIEW: "Pending review",
  ACTIVE: "Active",
  PAUSED: "Paused",
  REJECTED: "Rejected",
  RENTED: "Rented",
  SOLD: "Sold",
};

export function publicListing(listing) {
  return {
    id: listing.id,
    title: listing.title,
    listingType: listing.listingType.toLowerCase(),
    category: listing.category,
    price: Number(listing.price),
    location: listing.location,
    contactPhone: listing.contactPhone || listing.agent?.agentProfile?.phoneNumber || "",
    beds: listing.beds,
    baths: listing.baths,
    sqft: listing.sqft,
    description: listing.description,
    amenities: listing.amenities,
    status: listingStatuses[listing.status],
    createdAt: listing.createdAt.toISOString(),
    updatedAt: listing.updatedAt.toISOString(),
    agent: listing.agent ? {
      id: listing.agent.id,
      name: listing.agent.displayName,
      agency: listing.agent.agentProfile?.agencyName || "",
      phone: listing.agent.agentProfile?.phoneNumber || "",
      verified: Boolean(listing.agent.verificationSubmissions?.some((submission) => submission.step === "BUSINESS" && submission.status === "APPROVED")),
    } : undefined,
  };
}

function invalidListing(response) {
  return response.status(400).json({ error: { code: "INVALID_LISTING", message: "Check the listing details and try again" } });
}

function notFound(response) {
  return response.status(404).json({ error: { code: "LISTING_NOT_FOUND", message: "Listing not found" } });
}

export function createListingController({ database }) {
  return {
    async listPublic(request, response) {
      const parsed = publicQuerySchema.safeParse(request.query);
      if (!parsed.success) return invalidListing(response);
      const query = parsed.data;
      const where = {
        status: "ACTIVE",
        agent: { status: "ACTIVE" },
        ...(query.listingType ? { listingType: query.listingType.toUpperCase() } : {}),
        ...(query.category ? { category: { equals: query.category, mode: "insensitive" } } : {}),
        ...(query.location ? { location: { contains: query.location, mode: "insensitive" } } : {}),
        ...(query.q ? { OR: [
          { title: { contains: query.q, mode: "insensitive" } },
          { category: { contains: query.q, mode: "insensitive" } },
          { location: { contains: query.q, mode: "insensitive" } },
        ] } : {}),
        ...(query.minPrice !== undefined || query.maxPrice !== undefined ? {
          price: {
            ...(query.minPrice !== undefined ? { gte: query.minPrice } : {}),
            ...(query.maxPrice !== undefined ? { lte: query.maxPrice } : {}),
          },
        } : {}),
      };
      const listings = await database.propertyListing.findMany({
        where,
        include: { agent: { include: { agentProfile: true, verificationSubmissions: { where: { step: "BUSINESS", status: "APPROVED" }, select: { step: true, status: true } } } } },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      });
      return response.status(200).json({
        listings: listings.map(publicListing),
        page: query.page,
        limit: query.limit,
      });
    },

    async getPublic(request, response) {
      const id = z.string().uuid().safeParse(request.params.id);
      if (!id.success) return notFound(response);
      const listing = await database.propertyListing.findFirst({
        where: { id: id.data, status: "ACTIVE", agent: { status: "ACTIVE" } },
        include: { agent: { include: { agentProfile: true, verificationSubmissions: { where: { step: "BUSINESS", status: "APPROVED" }, select: { step: true, status: true } } } } },
      });
      if (!listing) return notFound(response);
      return response.status(200).json({ listing: publicListing(listing) });
    },

    async listMine(request, response) {
      const listings = await database.propertyListing.findMany({
        where: { agentId: request.auth.account.id },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      });
      return response.status(200).json({ listings: listings.map(publicListing) });
    },

    async create(request, response) {
      const parsed = createListingSchema.safeParse(request.body);
      if (!parsed.success) return invalidListing(response);
      const input = parsed.data;
      const listing = await database.propertyListing.create({
        data: {
          agentId: request.auth.account.id,
          title: input.title,
          listingType: input.listingType.toUpperCase(),
          category: input.category,
          price: input.price.toFixed(2),
          location: input.location,
          contactPhone: input.contactPhone || null,
          beds: input.beds,
          baths: input.baths,
          sqft: input.sqft,
          description: input.description,
          amenities: input.amenities,
        },
      });
      return response.status(201).json({ listing: publicListing(listing) });
    },

    async update(request, response) {
      const id = z.string().uuid().safeParse(request.params.id);
      const parsed = updateListingSchema.safeParse(request.body);
      if (!id.success) return notFound(response);
      if (!parsed.success) return invalidListing(response);
      const existing = await database.propertyListing.findFirst({
        where: { id: id.data, agentId: request.auth.account.id },
      });
      if (!existing) return notFound(response);
      const input = parsed.data;
      const data = {
        ...input,
        ...(input.listingType ? { listingType: input.listingType.toUpperCase() } : {}),
        ...(input.price !== undefined ? { price: input.price.toFixed(2) } : {}),
      };
      const listing = await database.propertyListing.update({ where: { id: id.data }, data });
      return response.status(200).json({ listing: publicListing(listing) });
    },

    async updateStatus(request, response) {
      const id = z.string().uuid().safeParse(request.params.id);
      const parsed = z.object({ status: z.enum(["active", "paused"]) }).safeParse(request.body);
      if (!id.success) return notFound(response);
      if (!parsed.success) return invalidListing(response);
      const existing = await database.propertyListing.findFirst({
        where: { id: id.data, agentId: request.auth.account.id },
      });
      if (!existing) return notFound(response);
      const nextStatus = parsed.data.status.toUpperCase();
      const canResume = existing.status === "PAUSED" && nextStatus === "ACTIVE";
      const canPause = existing.status === "ACTIVE" && nextStatus === "PAUSED";
      if (!canResume && !canPause) {
        return response.status(409).json({ error: { code: "LISTING_STATUS_CONFLICT", message: "Only active listings can be paused and paused listings can be resumed" } });
      }
      const listing = await database.propertyListing.update({ where: { id: id.data }, data: { status: nextStatus } });
      return response.status(200).json({ listing: publicListing(listing) });
    },

    async remove(request, response) {
      const id = z.string().uuid().safeParse(request.params.id);
      if (!id.success) return notFound(response);
      const deleted = await database.propertyListing.deleteMany({
        where: { id: id.data, agentId: request.auth.account.id },
      });
      if (deleted.count !== 1) return notFound(response);
      return response.status(204).end();
    },
  };
}
