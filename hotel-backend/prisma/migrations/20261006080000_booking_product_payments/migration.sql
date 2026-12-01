BEGIN;

CREATE TYPE "public"."payment_purpose" AS ENUM (
  'ROOM_BOOKING', 'PRODUCT_USAGE'
);
ALTER TABLE "public"."payments"
  ADD COLUMN "purpose" "public"."payment_purpose" NOT NULL DEFAULT 'ROOM_BOOKING',
  ADD COLUMN "expires_at" TIMESTAMPTZ(6);
ALTER TABLE "public"."booking_product_usages"
  ADD COLUMN "payment_id" UUID;

CREATE UNIQUE INDEX "payments_id_booking_id_key"
ON "public"."payments" ("id", "booking_id");
CREATE INDEX "payments_booking_id_purpose_status_idx"
ON "public"."payments" ("booking_id", "purpose", "status");
CREATE INDEX "booking_product_usages_payment_id_idx"
ON "public"."booking_product_usages" ("payment_id");
ALTER TABLE "public"."booking_product_usages"
  ADD CONSTRAINT "booking_product_usages_payment_id_booking_id_fkey"
  FOREIGN KEY ("payment_id", "booking_id")
  REFERENCES "public"."payments" ("id", "booking_id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- Một booking chỉ có một giao dịch sản phẩm đang chờ xác nhận.
CREATE UNIQUE INDEX "payments_one_pending_product_per_booking"
ON "public"."payments" ("booking_id")
WHERE "purpose" = 'PRODUCT_USAGE' AND "status" = 'PENDING';

COMMIT;