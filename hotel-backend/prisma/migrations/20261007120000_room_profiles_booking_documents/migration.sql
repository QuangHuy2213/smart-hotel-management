-- Additive migration: preserves existing room, booking and payment data.
ALTER TABLE "rooms"
  ADD COLUMN "display_name" VARCHAR(100),
  ADD COLUMN "zone" VARCHAR(80),
  ADD COLUMN "notes" TEXT,
  ADD COLUMN "in_service_date" DATE,
  ADD COLUMN "image_urls" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

ALTER TABLE "bookings"
  ADD COLUMN "guest_profiles" JSONB NOT NULL DEFAULT '[]'::JSONB,
  ADD COLUMN "billing_name" VARCHAR(180),
  ADD COLUMN "billing_tax_code" VARCHAR(30),
  ADD COLUMN "billing_address" VARCHAR(255);

ALTER TABLE "hotel_products"
  ADD COLUMN "category" VARCHAR(80),
  ADD COLUMN "barcode" VARCHAR(80),
  ADD COLUMN "cost_price" DECIMAL(15,2) NOT NULL DEFAULT 0,
  ADD COLUMN "minimum_stock" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "description" TEXT,
  ADD COLUMN "image_url" TEXT;