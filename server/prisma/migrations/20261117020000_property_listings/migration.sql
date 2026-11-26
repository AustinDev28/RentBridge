-- CreateEnum
CREATE TYPE "ListingType" AS ENUM ('RENT', 'SALE');

-- CreateEnum
CREATE TYPE "ListingStatus" AS ENUM ('PENDING_REVIEW', 'ACTIVE', 'PAUSED', 'REJECTED', 'RENTED', 'SOLD');

-- CreateTable
CREATE TABLE "property_listings" (
    "id" UUID NOT NULL,
    "agentId" UUID NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "listingType" "ListingType" NOT NULL,
    "category" VARCHAR(80) NOT NULL,
    "price" DECIMAL(14,2) NOT NULL,
    "location" VARCHAR(240) NOT NULL,
    "beds" INTEGER NOT NULL DEFAULT 0,
    "baths" INTEGER NOT NULL DEFAULT 0,
    "sqft" INTEGER NOT NULL DEFAULT 0,
    "description" VARCHAR(5000) NOT NULL,
    "amenities" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "status" "ListingStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
    "reviewedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "property_listings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "property_listings_status_createdAt_idx" ON "property_listings"("status", "createdAt");

-- CreateIndex
CREATE INDEX "property_listings_agentId_createdAt_idx" ON "property_listings"("agentId", "createdAt");

-- CreateIndex
CREATE INDEX "property_listings_listingType_category_status_idx" ON "property_listings"("listingType", "category", "status");

-- AddForeignKey
ALTER TABLE "property_listings" ADD CONSTRAINT "property_listings_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
