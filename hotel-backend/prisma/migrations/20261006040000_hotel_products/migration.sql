BEGIN;

CREATE TABLE "public"."hotel_products" (
  "id" UUID NOT NULL,
  "hotel_id" UUID NOT NULL,
  "code" VARCHAR(40) NOT NULL,
  "name" VARCHAR(150) NOT NULL,
  "unit" VARCHAR(30) NOT NULL DEFAULT 'cái',
  "price" DECIMAL(15,2) NOT NULL,
  "stock" INTEGER NOT NULL DEFAULT 0,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(6)
    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "hotel_products_pkey"
    PRIMARY KEY ("id"),

  CONSTRAINT "hotel_products_price_check"
    CHECK (
      "price" > 0
      AND "price" <= 1000000000
    ),

  CONSTRAINT "hotel_products_stock_check"
    CHECK (
      "stock" >= 0
      AND "stock" <= 1000000
    ),

  CONSTRAINT "hotel_products_hotel_id_fkey"
    FOREIGN KEY ("hotel_id")
    REFERENCES "public"."hotels"("id")
    ON DELETE RESTRICT
    ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "hotel_products_hotel_id_code_key"
  ON "public"."hotel_products"(
    "hotel_id",
    "code"
  );

CREATE INDEX "hotel_products_hotel_id_is_active_idx"
  ON "public"."hotel_products"(
    "hotel_id",
    "is_active"
  );

COMMIT;