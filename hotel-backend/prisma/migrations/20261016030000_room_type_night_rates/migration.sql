BEGIN;
ALTER TABLE "room_types" ADD COLUMN "calendar_version" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "room_types" ADD CONSTRAINT "room_types_calendar_version_check" CHECK ("calendar_version" >= 0);
ALTER TABLE "booking_details" ADD COLUMN "nightly_prices" JSONB;
CREATE TABLE "room_type_night_rates" (
  "room_type_id" UUID NOT NULL,
  "hotel_id" UUID NOT NULL,
  "stay_date" DATE NOT NULL,
  "price" DECIMAL(15,2) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "room_type_night_rates_pkey" PRIMARY KEY ("room_type_id", "stay_date"),
  CONSTRAINT "room_type_night_rates_price_check" CHECK ("price" > 0),
  CONSTRAINT "room_type_night_rates_room_type_id_hotel_id_fkey"
    FOREIGN KEY ("room_type_id", "hotel_id") REFERENCES "room_types"("id", "hotel_id")
    ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "room_type_night_rates_hotel_id_stay_date_idx" ON "room_type_night_rates"("hotel_id", "stay_date");
COMMIT;