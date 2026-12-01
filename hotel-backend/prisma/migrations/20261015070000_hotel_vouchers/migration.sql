BEGIN;

-- CreateEnum
CREATE TYPE "voucher_discount_type" AS ENUM ('PERCENT', 'FIXED');

-- AlterTable
ALTER TABLE "bookings" ADD COLUMN     "voucher_id" UUID,
ADD COLUMN     "voucher_snapshot" JSONB;

-- CreateTable
CREATE TABLE "hotel_vouchers" (
    "id" UUID NOT NULL,
    "hotel_id" UUID NOT NULL,
    "code" VARCHAR(24) NOT NULL,
    "title" VARCHAR(150) NOT NULL,
    "discount_type" "voucher_discount_type" NOT NULL,
    "discount_value" DECIMAL(15,2) NOT NULL,
    "min_subtotal" DECIMAL(15,2) NOT NULL DEFAULT 0,
    "max_discount" DECIMAL(15,2),
    "min_nights" SMALLINT NOT NULL DEFAULT 1,
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "ends_at" TIMESTAMPTZ(6) NOT NULL,
    "usage_limit" INTEGER NOT NULL,
    "per_user_limit" INTEGER NOT NULL DEFAULT 1,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "reservation_version" INTEGER NOT NULL DEFAULT 0,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "hotel_vouchers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "hotel_vouchers_hotel_id_is_active_starts_at_ends_at_idx" ON "hotel_vouchers"("hotel_id", "is_active", "starts_at", "ends_at");

-- CreateIndex
CREATE UNIQUE INDEX "hotel_vouchers_hotel_id_code_key" ON "hotel_vouchers"("hotel_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "hotel_vouchers_id_hotel_id_key" ON "hotel_vouchers"("id", "hotel_id");

-- CreateIndex
CREATE INDEX "bookings_voucher_id_user_id_status_hold_expires_at_idx" ON "bookings"("voucher_id", "user_id", "status", "hold_expires_at");

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_voucher_id_hotel_id_fkey" FOREIGN KEY ("voucher_id", "hotel_id") REFERENCES "hotel_vouchers"("id", "hotel_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hotel_vouchers" ADD CONSTRAINT "hotel_vouchers_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "hotels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hotel_vouchers" ADD CONSTRAINT "hotel_vouchers_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Enforce voucher terms even for direct database writes.
ALTER TABLE "hotel_vouchers"
  ADD CONSTRAINT "hotel_vouchers_code_check"
    CHECK ("code" ~ '^[A-Z0-9_-]{4,24}$'),
  ADD CONSTRAINT "hotel_vouchers_title_check"
    CHECK (length(trim("title")) BETWEEN 2 AND 150),
  ADD CONSTRAINT "hotel_vouchers_discount_check"
    CHECK ("discount_value" > 0 AND
      ("discount_type" <> 'PERCENT' OR "discount_value" <= 99)),
  ADD CONSTRAINT "hotel_vouchers_min_subtotal_check"
    CHECK ("min_subtotal" >= 0),
  ADD CONSTRAINT "hotel_vouchers_max_discount_check"
    CHECK ("max_discount" IS NULL OR
      ("discount_type" = 'PERCENT' AND "max_discount" > 0)),
  ADD CONSTRAINT "hotel_vouchers_nights_check"
    CHECK ("min_nights" BETWEEN 1 AND 30),
  ADD CONSTRAINT "hotel_vouchers_dates_check"
    CHECK ("ends_at" > "starts_at"),
  ADD CONSTRAINT "hotel_vouchers_limits_check"
    CHECK ("usage_limit" BETWEEN 1 AND 1000000 AND
      "per_user_limit" BETWEEN 1 AND "usage_limit"),
  ADD CONSTRAINT "hotel_vouchers_versions_check"
    CHECK ("revision" >= 0 AND "reservation_version" >= 0);

COMMIT;