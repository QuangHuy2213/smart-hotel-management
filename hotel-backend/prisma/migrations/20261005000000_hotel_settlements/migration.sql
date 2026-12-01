BEGIN;
SET LOCAL search_path = public;
-- CreateEnum
CREATE TYPE "settlement_direction" AS ENUM ('HOTEL_TO_PLATFORM', 'PLATFORM_TO_HOTEL');

-- CreateEnum
CREATE TYPE "settlement_status" AS ENUM ('PENDING', 'AWAITING_CONFIRMATION', 'PAID', 'DISPUTED');

-- CreateEnum
CREATE TYPE "settlement_payment_status" AS ENUM ('PENDING', 'SUCCESS', 'FAILED');

-- AlterTable
ALTER TABLE "platform_commissions" ADD COLUMN     "settlement_id" UUID;

-- CreateTable
CREATE TABLE "hotel_settlements" (
    "id" UUID NOT NULL,
    "hotel_id" UUID NOT NULL,
    "partner_id" UUID NOT NULL,
    "created_by_id" UUID NOT NULL,
    "direction" "settlement_direction" NOT NULL,
    "status" "settlement_status" NOT NULL DEFAULT 'PENDING',
    "amount" DECIMAL(15,2) NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'VND',
    "period_from" DATE NOT NULL,
    "period_to" DATE NOT NULL,
    "bank_name" VARCHAR(100),
    "bank_account" VARCHAR(40),
    "account_name" VARCHAR(120),
    "transfer_reference" VARCHAR(150),
    "proof_url" TEXT,
    "transferred_at" TIMESTAMPTZ(6),
    "paid_at" TIMESTAMPTZ(6),
    "confirmed_by_id" UUID,
    "dispute_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "hotel_settlements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "settlement_payments" (
    "id" UUID NOT NULL,
    "settlement_id" UUID NOT NULL,
    "reference" VARCHAR(40) NOT NULL,
    "merchant_code" VARCHAR(30) NOT NULL,
    "amount" DECIMAL(15,2) NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'VND',
    "status" "settlement_payment_status" NOT NULL DEFAULT 'PENDING',
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "provider_transaction_id" VARCHAR(150),
    "provider_response" JSONB,
    "paid_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "settlement_payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "hotel_settlements_transfer_reference_key" ON "hotel_settlements"("transfer_reference");

-- CreateIndex
CREATE INDEX "hotel_settlements_hotel_id_status_created_at_idx" ON "hotel_settlements"("hotel_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "hotel_settlements_partner_id_direction_status_idx" ON "hotel_settlements"("partner_id", "direction", "status");

-- CreateIndex
CREATE UNIQUE INDEX "settlement_payments_reference_key" ON "settlement_payments"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "settlement_payments_provider_transaction_id_key" ON "settlement_payments"("provider_transaction_id");

-- CreateIndex
CREATE INDEX "settlement_payments_settlement_id_status_idx" ON "settlement_payments"("settlement_id", "status");

-- CreateIndex
CREATE INDEX "platform_commissions_settlement_id_idx" ON "platform_commissions"("settlement_id");

-- AddForeignKey
ALTER TABLE "platform_commissions" ADD CONSTRAINT "platform_commissions_settlement_id_fkey" FOREIGN KEY ("settlement_id") REFERENCES "hotel_settlements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hotel_settlements" ADD CONSTRAINT "hotel_settlements_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "hotels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hotel_settlements" ADD CONSTRAINT "hotel_settlements_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "partners"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hotel_settlements" ADD CONSTRAINT "hotel_settlements_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "settlement_payments" ADD CONSTRAINT "settlement_payments_settlement_id_fkey" FOREIGN KEY ("settlement_id") REFERENCES "hotel_settlements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
