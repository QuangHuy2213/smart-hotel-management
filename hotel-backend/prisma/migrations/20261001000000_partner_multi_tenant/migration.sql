BEGIN;
SET LOCAL search_path = public;

-- CreateEnum
CREATE TYPE "partner_status" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED', 'INACTIVE');

-- CreateEnum
CREATE TYPE "partner_member_role" AS ENUM ('OWNER', 'MANAGER', 'STAFF');

-- CreateEnum
CREATE TYPE "hotel_module_code" AS ENUM ('PRODUCTS', 'VEHICLE_RENTAL', 'RESTAURANT', 'SPA', 'LAUNDRY', 'AIRPORT_TRANSFER', 'TOUR_ACTIVITY', 'EVENT_SERVICE', 'ROOM_SERVICE');

-- CreateEnum
CREATE TYPE "commission_status" AS ENUM ('PENDING', 'EARNED', 'SETTLED', 'REVERSED');

-- AlterTable
ALTER TABLE "hotels" ADD COLUMN     "google_place_id" VARCHAR(255),
ADD COLUMN     "partner_id" UUID;

-- CreateTable
CREATE TABLE "partners" (
    "id" UUID NOT NULL,
    "code" VARCHAR(30) NOT NULL,
    "name" VARCHAR(180) NOT NULL,
    "legal_name" VARCHAR(255),
    "tax_code" VARCHAR(30),
    "email" VARCHAR(255) NOT NULL,
    "phone" VARCHAR(20) NOT NULL,
    "address" VARCHAR(255),
    "representative_name" VARCHAR(120),
    "representative_phone" VARCHAR(20),
    "business_license_url" TEXT,
    "logo_url" TEXT,
    "website_url" TEXT,
    "status" "partner_status" NOT NULL DEFAULT 'PENDING',
    "commission_rate" DECIMAL(5,2) NOT NULL DEFAULT 10,
    "approved_by_id" UUID,
    "approved_at" TIMESTAMPTZ(6),
    "rejection_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "partners_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "partner_members" (
    "id" UUID NOT NULL,
    "partner_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" "partner_member_role" NOT NULL DEFAULT 'STAFF',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "partner_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hotel_modules" (
    "hotel_id" UUID NOT NULL,
    "code" "hotel_module_code" NOT NULL,
    "is_enabled" BOOLEAN NOT NULL DEFAULT true,
    "settings" JSONB,
    "activated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "hotel_modules_pkey" PRIMARY KEY ("hotel_id","code")
);

-- CreateTable
CREATE TABLE "platform_commissions" (
    "id" UUID NOT NULL,
    "partner_id" UUID NOT NULL,
    "hotel_id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "rate" DECIMAL(5,2) NOT NULL DEFAULT 10,
    "gross_amount" DECIMAL(15,2) NOT NULL,
    "commission_amount" DECIMAL(15,2) NOT NULL,
    "partner_net_amount" DECIMAL(15,2) NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'VND',
    "status" "commission_status" NOT NULL DEFAULT 'PENDING',
    "earned_at" TIMESTAMPTZ(6),
    "settled_at" TIMESTAMPTZ(6),
    "reversed_at" TIMESTAMPTZ(6),
    "reversal_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "platform_commissions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "partners_code_key" ON "partners"("code");

-- CreateIndex
CREATE UNIQUE INDEX "partners_tax_code_key" ON "partners"("tax_code");

-- CreateIndex
CREATE INDEX "partners_status_created_at_idx" ON "partners"("status", "created_at");

-- CreateIndex
CREATE INDEX "partners_approved_by_id_idx" ON "partners"("approved_by_id");

-- CreateIndex
CREATE INDEX "partner_members_user_id_is_active_idx" ON "partner_members"("user_id", "is_active");

-- CreateIndex
CREATE INDEX "partner_members_partner_id_role_is_active_idx" ON "partner_members"("partner_id", "role", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "partner_members_partner_id_user_id_key" ON "partner_members"("partner_id", "user_id");

-- CreateIndex
CREATE INDEX "hotel_modules_code_is_enabled_idx" ON "hotel_modules"("code", "is_enabled");

-- CreateIndex
CREATE UNIQUE INDEX "platform_commissions_payment_id_key" ON "platform_commissions"("payment_id");

-- CreateIndex
CREATE INDEX "platform_commissions_partner_id_status_created_at_idx" ON "platform_commissions"("partner_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "platform_commissions_hotel_id_status_created_at_idx" ON "platform_commissions"("hotel_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "platform_commissions_booking_id_idx" ON "platform_commissions"("booking_id");

-- CreateIndex
CREATE INDEX "platform_commissions_status_created_at_idx" ON "platform_commissions"("status", "created_at");

-- CreateIndex
CREATE INDEX "hotel_staff_hotel_id_is_active_idx" ON "hotel_staff"("hotel_id", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "hotels_google_place_id_key" ON "hotels"("google_place_id");

-- CreateIndex
CREATE INDEX "hotels_partner_id_status_idx" ON "hotels"("partner_id", "status");

-- CreateIndex
CREATE INDEX "hotels_latitude_longitude_idx" ON "hotels"("latitude", "longitude");

-- AddForeignKey
ALTER TABLE "partners" ADD CONSTRAINT "partners_approved_by_id_fkey" FOREIGN KEY ("approved_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "partner_members" ADD CONSTRAINT "partner_members_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "partners"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "partner_members" ADD CONSTRAINT "partner_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hotels" ADD CONSTRAINT "hotels_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "partners"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hotel_modules" ADD CONSTRAINT "hotel_modules_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "hotels"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_commissions" ADD CONSTRAINT "platform_commissions_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "partners"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_commissions" ADD CONSTRAINT "platform_commissions_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "hotels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_commissions" ADD CONSTRAINT "platform_commissions_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_commissions" ADD CONSTRAINT "platform_commissions_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
