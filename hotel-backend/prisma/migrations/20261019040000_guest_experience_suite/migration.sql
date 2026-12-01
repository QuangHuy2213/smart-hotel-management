-- CreateEnum
CREATE TYPE "cancellation_state" AS ENUM ('REQUESTED', 'APPROVED', 'REJECTED', 'WITHDRAWN', 'COMPLETED');

-- CreateEnum
CREATE TYPE "refund_transfer_state" AS ENUM ('READY', 'PROCESSING', 'PENDING_PROVIDER', 'UNKNOWN', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "service_request_state" AS ENUM ('REQUESTED', 'ACCEPTED', 'IN_PROGRESS', 'COMPLETED', 'REJECTED', 'CANCELLED');

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "email_notifications" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "token_version" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "hotels" ADD COLUMN     "cancellation_policy" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "cancellation_policy_version" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "bookings" ADD COLUMN     "cancellation_policy_snapshot" JSONB;

-- AlterTable
ALTER TABLE "refunds" ADD COLUMN     "cancellation_id" UUID,
ADD COLUMN     "processed_by_id" UUID,
ADD COLUMN     "provider_request_id" VARCHAR(32),
ADD COLUMN     "provider_response" JSONB,
ADD COLUMN     "revision" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "transfer_reference" VARCHAR(150),
ADD COLUMN     "transfer_state" "refund_transfer_state";

-- AlterTable
ALTER TABLE "platform_commissions" ADD COLUMN     "refunded_commission_amount" DECIMAL(15,2) NOT NULL DEFAULT 0,
ADD COLUMN     "refunded_gross_amount" DECIMAL(15,2) NOT NULL DEFAULT 0,
ADD COLUMN     "refunded_partner_net_amount" DECIMAL(15,2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "booking_cancellations" (
    "id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "hotel_id" UUID NOT NULL,
    "requested_by_id" UUID NOT NULL,
    "reason" VARCHAR(1000) NOT NULL,
    "state" "cancellation_state" NOT NULL DEFAULT 'REQUESTED',
    "quoted_paid_amount" DECIMAL(15,2) NOT NULL,
    "quoted_refund_amount" DECIMAL(15,2) NOT NULL,
    "approved_refund_amount" DECIMAL(15,2),
    "policy_snapshot" JSONB NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "decision_reason" VARCHAR(1000),
    "decided_by_id" UUID,
    "decided_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "booking_cancellations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_service_requests" (
    "stock_reserved" BOOLEAN NOT NULL DEFAULT false,
    "id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "hotel_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "product_name" VARCHAR(150) NOT NULL,
    "unit" VARCHAR(30) NOT NULL,
    "unit_price" DECIMAL(15,2) NOT NULL,
    "quantity" INTEGER NOT NULL,
    "amount" DECIMAL(15,2) NOT NULL,
    "note" VARCHAR(1000),
    "state" "service_request_state" NOT NULL DEFAULT 'REQUESTED',
    "decision_reason" VARCHAR(1000),
    "processed_by_id" UUID,
    "usage_id" UUID,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "completed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "booking_service_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "saved_travellers" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "full_name" VARCHAR(120) NOT NULL,
    "date_of_birth" DATE,
    "gender" VARCHAR(20),
    "nationality" VARCHAR(80),
    "phone" VARCHAR(20),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "saved_travellers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "email_deliveries" (
    "subject" VARCHAR(255),
    "preview_html" TEXT,
    "last_retry_at" TIMESTAMPTZ(6),
    "id" UUID NOT NULL,
    "deduplication_key" VARCHAR(150) NOT NULL,
    "booking_id" UUID NOT NULL,
    "kind" VARCHAR(50) NOT NULL,
    "recipient" VARCHAR(255) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "available_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "locked_until" TIMESTAMPTZ(6),
    "claim_token" UUID,
    "sent_at" TIMESTAMPTZ(6),
    "last_error" VARCHAR(500),
    "provider_message_id" VARCHAR(255),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "email_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "booking_cancellations_request_id_key" ON "booking_cancellations"("request_id");

-- CreateIndex
CREATE INDEX "booking_cancellations_hotel_id_state_created_at_idx" ON "booking_cancellations"("hotel_id", "state", "created_at");

-- CreateIndex
CREATE INDEX "booking_cancellations_booking_id_created_at_idx" ON "booking_cancellations"("booking_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "booking_service_requests_request_id_key" ON "booking_service_requests"("request_id");

-- CreateIndex
CREATE UNIQUE INDEX "booking_service_requests_usage_id_key" ON "booking_service_requests"("usage_id");

-- CreateIndex
CREATE INDEX "booking_service_requests_hotel_id_state_created_at_idx" ON "booking_service_requests"("hotel_id", "state", "created_at");

-- CreateIndex
CREATE INDEX "booking_service_requests_booking_id_created_at_idx" ON "booking_service_requests"("booking_id", "created_at");

-- CreateIndex
CREATE INDEX "saved_travellers_user_id_created_at_idx" ON "saved_travellers"("user_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "email_deliveries_deduplication_key_key" ON "email_deliveries"("deduplication_key");

-- CreateIndex
CREATE INDEX "email_deliveries_status_available_at_idx" ON "email_deliveries"("status", "available_at");

-- CreateIndex
CREATE INDEX "email_deliveries_booking_id_created_at_idx" ON "email_deliveries"("booking_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "booking_product_usages_id_booking_id_key" ON "booking_product_usages"("id", "booking_id");

-- CreateIndex
CREATE UNIQUE INDEX "refunds_provider_request_id_key" ON "refunds"("provider_request_id");

-- CreateIndex
CREATE UNIQUE INDEX "refunds_transfer_reference_key" ON "refunds"("transfer_reference");

-- CreateIndex
CREATE UNIQUE INDEX "refunds_cancellation_id_payment_id_key" ON "refunds"("cancellation_id", "payment_id");

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_cancellation_id_fkey" FOREIGN KEY ("cancellation_id") REFERENCES "booking_cancellations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_cancellations" ADD CONSTRAINT "booking_cancellations_booking_id_hotel_id_fkey" FOREIGN KEY ("booking_id", "hotel_id") REFERENCES "bookings"("id", "hotel_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_service_requests" ADD CONSTRAINT "booking_service_requests_usage_id_booking_id_fkey" FOREIGN KEY ("usage_id", "booking_id") REFERENCES "booking_product_usages"("id", "booking_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_service_requests" ADD CONSTRAINT "booking_service_requests_booking_id_hotel_id_fkey" FOREIGN KEY ("booking_id", "hotel_id") REFERENCES "bookings"("id", "hotel_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_service_requests" ADD CONSTRAINT "booking_service_requests_product_id_hotel_id_fkey" FOREIGN KEY ("product_id", "hotel_id") REFERENCES "hotel_products"("id", "hotel_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "saved_travellers" ADD CONSTRAINT "saved_travellers_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_deliveries" ADD CONSTRAINT "email_deliveries_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- One active cancellation workflow per booking; rejected/withdrawn history is retained.
CREATE UNIQUE INDEX "booking_cancellations_one_active_booking"
ON "booking_cancellations" ("booking_id")
WHERE "state" IN ('REQUESTED', 'APPROVED', 'COMPLETED');

ALTER TABLE "booking_cancellations" ADD CONSTRAINT "booking_cancellations_money_check"
CHECK ("quoted_paid_amount" >= 0 AND "quoted_refund_amount" >= 0
  AND "quoted_refund_amount" <= "quoted_paid_amount"
  AND ("approved_refund_amount" IS NULL OR
    ("approved_refund_amount" >= 0 AND "approved_refund_amount" <= "quoted_refund_amount"))
  AND "revision" >= 0);

ALTER TABLE "booking_service_requests" ADD CONSTRAINT "booking_service_requests_money_check"
CHECK ("quantity" BETWEEN 1 AND 100 AND "unit_price" > 0
  AND "amount" = "unit_price" * "quantity" AND "revision" >= 0);
ALTER TABLE "booking_service_requests" ADD CONSTRAINT "booking_service_requests_fulfillment_check"
CHECK (("stock_reserved" = ("state" IN ('ACCEPTED', 'IN_PROGRESS')))
  AND ("state" <> 'COMPLETED' OR ("usage_id" IS NOT NULL AND "completed_at" IS NOT NULL)));

ALTER TABLE "email_deliveries" ADD CONSTRAINT "email_deliveries_state_check"
CHECK ("status" IN ('PENDING','SENDING','SENT','PREVIEW','FAILED','SKIPPED')
  AND "attempts" BETWEEN 0 AND 5
  AND ("status" <> 'SENDING' OR ("claim_token" IS NOT NULL AND "locked_until" IS NOT NULL))
  AND ("status" <> 'SENT' OR "sent_at" IS NOT NULL));

ALTER TABLE "platform_commissions" ADD CONSTRAINT "platform_commissions_refund_offsets_check"
CHECK ("refunded_gross_amount" BETWEEN 0 AND "gross_amount"
  AND "refunded_commission_amount" BETWEEN 0 AND "commission_amount"
  AND "refunded_partner_net_amount" BETWEEN 0 AND "partner_net_amount"
  AND "refunded_commission_amount" + "refunded_partner_net_amount" = "refunded_gross_amount");

-- Existing refund rows are retained. The new workflow requires positive transfer amounts.
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_cancellation_transfer_check"
CHECK ("cancellation_id" IS NULL OR ("amount" > 0 AND "transfer_state" IS NOT NULL
  AND ("transfer_state" <> 'COMPLETED' OR "status" = 'SUCCESS')));

CREATE FUNCTION check_cancellation_refund_booking() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.cancellation_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM payments p JOIN booking_cancellations c ON c.booking_id = p.booking_id
    WHERE p.id = NEW.payment_id AND c.id = NEW.cancellation_id
  ) THEN
    RAISE EXCEPTION 'Refund payment does not belong to the cancellation booking' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER refunds_validate_cancellation_booking
BEFORE INSERT OR UPDATE OF payment_id, cancellation_id ON refunds
FOR EACH ROW EXECUTE FUNCTION check_cancellation_refund_booking();  