-- CreateEnum
CREATE TYPE "booking_charge_kind" AS ENUM ('EARLY_CHECK_IN', 'LATE_CHECK_OUT', 'EXTRA_ADULT', 'EXTRA_CHILD', 'EXTRA_BED', 'ROOM_UPGRADE', 'OTHER');

-- AlterEnum
ALTER TYPE "payment_purpose" ADD VALUE 'STAY_CHARGE';

-- AlterTable
ALTER TABLE "hotels" ADD COLUMN     "charge_policy" JSONB NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "booking_details" ADD COLUMN     "effective_unit_price" DECIMAL(15,2);

-- CreateTable
CREATE TABLE "booking_charges" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "hotel_id" UUID NOT NULL,
    "detail_id" UUID,
    "payment_id" UUID,
    "request_id" UUID NOT NULL,
    "request_hash" VARCHAR(64) NOT NULL,
    "kind" "booking_charge_kind" NOT NULL,
    "name" VARCHAR(180) NOT NULL,
    "room_number" VARCHAR(20),
    "unit" VARCHAR(30) NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unit_price" DECIMAL(15,2) NOT NULL,
    "amount" DECIMAL(15,2) NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "basis" JSONB,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voided_at" TIMESTAMPTZ(6),
    "voided_by_id" UUID,
    "void_reason" VARCHAR(500),

    CONSTRAINT "booking_charges_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "booking_charges_booking_id_voided_at_created_at_idx" ON "booking_charges"("booking_id", "voided_at", "created_at");

-- CreateIndex
CREATE INDEX "booking_charges_payment_id_idx" ON "booking_charges"("payment_id");

-- CreateIndex
CREATE INDEX "booking_charges_detail_id_idx" ON "booking_charges"("detail_id");

-- CreateIndex
CREATE UNIQUE INDEX "booking_charges_booking_id_request_id_key" ON "booking_charges"("booking_id", "request_id");

-- CreateIndex
CREATE UNIQUE INDEX "booking_details_id_booking_id_hotel_id_key" ON "booking_details"("id", "booking_id", "hotel_id");

-- AddForeignKey
ALTER TABLE "booking_charges" ADD CONSTRAINT "booking_charges_booking_id_hotel_id_fkey" FOREIGN KEY ("booking_id", "hotel_id") REFERENCES "bookings"("id", "hotel_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_charges" ADD CONSTRAINT "booking_charges_detail_id_booking_id_hotel_id_fkey" FOREIGN KEY ("detail_id", "booking_id", "hotel_id") REFERENCES "booking_details"("id", "booking_id", "hotel_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_charges" ADD CONSTRAINT "booking_charges_payment_id_booking_id_fkey" FOREIGN KEY ("payment_id", "booking_id") REFERENCES "payments"("id", "booking_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_charges" ADD CONSTRAINT "booking_charges_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_charges" ADD CONSTRAINT "booking_charges_voided_by_id_fkey" FOREIGN KEY ("voided_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Các ràng buộc đối với dòng phụ thu đã chốt.
ALTER TABLE "booking_charges"
  ADD CONSTRAINT "booking_charges_quantity_check" CHECK (quantity BETWEEN 1 AND 10000),
  ADD CONSTRAINT "booking_charges_money_check" CHECK (unit_price > 0 AND amount = unit_price * quantity),
  ADD CONSTRAINT "booking_charges_void_check" CHECK (
    (voided_at IS NULL AND voided_by_id IS NULL AND void_reason IS NULL) OR
    (voided_at IS NOT NULL AND voided_by_id IS NOT NULL AND void_reason IS NOT NULL AND length(trim(void_reason)) >= 3)
  );
ALTER TABLE "booking_details"
  ADD CONSTRAINT "booking_details_effective_price_check"
    CHECK (effective_unit_price IS NULL OR effective_unit_price >= price_per_night);