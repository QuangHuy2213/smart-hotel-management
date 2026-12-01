-- CreateEnum
CREATE TYPE "booking_change_status" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'EXPIRED');

-- CreateTable
CREATE TABLE "booking_change_requests" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "hotel_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "check_in" DATE NOT NULL,
    "check_out" DATE NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "status" "booking_change_status" NOT NULL DEFAULT 'PENDING',
    "quote" JSONB NOT NULL,
    "booking_hash" VARCHAR(64) NOT NULL,
    "quote_hash" VARCHAR(64) NOT NULL,
    "request_hash" VARCHAR(64) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "decided_by_id" UUID,
    "decision_reason" VARCHAR(500),
    "decided_at" TIMESTAMPTZ(6),
    "revision" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "booking_change_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "booking_change_requests_hotel_id_status_created_at_idx" ON "booking_change_requests"("hotel_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "booking_change_requests_customer_id_created_at_idx" ON "booking_change_requests"("customer_id", "created_at");

-- CreateIndex
CREATE INDEX "booking_change_requests_booking_id_created_at_idx" ON "booking_change_requests"("booking_id", "created_at");

-- AddForeignKey
ALTER TABLE "booking_change_requests" ADD CONSTRAINT "booking_change_requests_booking_id_customer_id_hotel_id_fkey" FOREIGN KEY ("booking_id", "customer_id", "hotel_id") REFERENCES "bookings"("id", "user_id", "hotel_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_change_requests" ADD CONSTRAINT "booking_change_requests_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_change_requests" ADD CONSTRAINT "booking_change_requests_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Chỉ có một yêu cầu chờ duyệt cho mỗi booking.
-- Yêu cầu hết hạn được chuyển EXPIRED trong transaction gửi yêu cầu mới.
CREATE UNIQUE INDEX booking_change_one_pending
ON booking_change_requests (booking_id) WHERE status = 'PENDING';

ALTER TABLE booking_change_requests
ADD CONSTRAINT booking_change_valid_dates CHECK (check_out > check_in AND check_out - check_in <= 30),
ADD CONSTRAINT booking_change_revision_nonnegative CHECK (revision >= 0),
ADD CONSTRAINT booking_change_reason_length CHECK (char_length(btrim(reason)) BETWEEN 5 AND 500),
ADD CONSTRAINT booking_change_decision_consistent CHECK (
  (status IN ('APPROVED', 'REJECTED') AND decided_by_id IS NOT NULL AND decided_at IS NOT NULL
    AND decision_reason IS NOT NULL AND char_length(btrim(decision_reason)) BETWEEN 5 AND 500)
  OR (status NOT IN ('APPROVED', 'REJECTED') AND decided_by_id IS NULL
    AND decided_at IS NULL AND decision_reason IS NULL)
);