BEGIN;

CREATE UNIQUE INDEX "hotel_products_id_hotel_id_key"
ON "public"."hotel_products" ("id", "hotel_id");

CREATE TABLE "public"."booking_product_usages" (
  "id" UUID NOT NULL,
  "booking_id" UUID NOT NULL,
  "hotel_id" UUID NOT NULL,
  "product_id" UUID NOT NULL,
  "request_id" UUID NOT NULL,
  "product_name" VARCHAR(150) NOT NULL,
  "unit" VARCHAR(30) NOT NULL,
  "unit_price" DECIMAL(15,2) NOT NULL,
  "quantity" INTEGER NOT NULL,
  "amount" DECIMAL(15,2) NOT NULL,
  "created_by_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "voided_at" TIMESTAMPTZ(6),
  "voided_by_id" UUID,
  CONSTRAINT "booking_product_usages_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "booking_product_usages_quantity_check"
    CHECK ("quantity" BETWEEN 1 AND 1000),
  CONSTRAINT "booking_product_usages_price_check"
    CHECK ("unit_price" > 0 AND "amount" = "unit_price" * "quantity"),
  CONSTRAINT "booking_product_usages_void_check"
    CHECK (("voided_at" IS NULL) = ("voided_by_id" IS NULL)),
  CONSTRAINT "booking_product_usages_booking_id_hotel_id_fkey"
    FOREIGN KEY ("booking_id", "hotel_id")
    REFERENCES "public"."bookings" ("id", "hotel_id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "booking_product_usages_product_id_hotel_id_fkey"
    FOREIGN KEY ("product_id", "hotel_id")
    REFERENCES "public"."hotel_products" ("id", "hotel_id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "booking_product_usages_created_by_id_fkey"
    FOREIGN KEY ("created_by_id") REFERENCES "public"."users" ("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "booking_product_usages_voided_by_id_fkey"
    FOREIGN KEY ("voided_by_id") REFERENCES "public"."users" ("id")
    ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "booking_product_usages_booking_id_request_id_key"
ON "public"."booking_product_usages" ("booking_id", "request_id");
CREATE INDEX "booking_product_usages_booking_id_created_at_idx"
ON "public"."booking_product_usages" ("booking_id", "created_at");
CREATE INDEX "booking_product_usages_hotel_id_product_id_idx"
ON "public"."booking_product_usages" ("hotel_id", "product_id");

ALTER TABLE "public"."booking_product_usages" ENABLE ROW LEVEL SECURITY;

COMMIT;