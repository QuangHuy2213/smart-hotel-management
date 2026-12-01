CREATE TYPE "booking_origin" AS ENUM ('ONLINE', 'FRONT_DESK');
CREATE TYPE "stay_pricing_unit" AS ENUM ('HOUR', 'NIGHT', 'DAY', 'MONTH');

ALTER TABLE "room_types"
  ADD COLUMN "hourly_price" DECIMAL(15,2),
  ADD COLUMN "daily_price" DECIMAL(15,2),
  ADD COLUMN "monthly_price" DECIMAL(15,2);

ALTER TABLE "bookings"
  ALTER COLUMN "user_id" DROP NOT NULL,
  ADD COLUMN "created_by_id" UUID,
  ADD COLUMN "origin" "booking_origin" NOT NULL DEFAULT 'ONLINE',
  ADD COLUMN "front_desk_request_id" UUID,
  ADD COLUMN "front_desk_request_hash" VARCHAR(64),
  ADD COLUMN "arrival_at" TIMESTAMPTZ(6),
  ADD COLUMN "departure_at" TIMESTAMPTZ(6),
  ADD COLUMN "pricing_unit" "stay_pricing_unit" NOT NULL DEFAULT 'NIGHT',
  ADD COLUMN "billed_units" INTEGER,
  ADD COLUMN "source_channel" VARCHAR(60);

ALTER TABLE "payments"
  ADD COLUMN "receipt_group_id" UUID,
  ADD COLUMN "received_by_id" UUID,
  ADD COLUMN "memo" VARCHAR(500);

CREATE UNIQUE INDEX "bookings_front_desk_request_id_key"
  ON "bookings"("front_desk_request_id");
CREATE INDEX "bookings_hotel_id_arrival_at_departure_at_idx"
  ON "bookings"("hotel_id", "arrival_at", "departure_at");
CREATE INDEX "payments_booking_id_receipt_group_id_idx"
  ON "payments"("booking_id", "receipt_group_id");

ALTER TABLE "bookings" ADD CONSTRAINT "bookings_created_by_id_fkey"
  FOREIGN KEY ("created_by_id") REFERENCES "users"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payments" ADD CONSTRAINT "payments_received_by_id_fkey"
  FOREIGN KEY ("received_by_id") REFERENCES "users"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "room_types" ADD CONSTRAINT "room_types_optional_prices_positive"
  CHECK ((hourly_price IS NULL OR hourly_price > 0)
     AND (daily_price IS NULL OR daily_price > 0)
     AND (monthly_price IS NULL OR monthly_price > 0));
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_front_desk_snapshot_valid"
  CHECK ((origin = 'ONLINE' AND user_id IS NOT NULL)
    OR (origin = 'FRONT_DESK' AND created_by_id IS NOT NULL
      AND front_desk_request_id IS NOT NULL AND front_desk_request_hash IS NOT NULL
      AND arrival_at IS NOT NULL AND departure_at IS NOT NULL
      AND departure_at > arrival_at
      AND billed_units IS NOT NULL AND billed_units > 0));