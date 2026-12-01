-- DRAFT BASELINE FOR A FRESH DATABASE ONLY.
-- DO NOT EXECUTE THIS FILE ON THE EXISTING SUPABASE DATABASE.
-- 1. Prisma-supported schema copied from user's live-database diff.
-- 2. PostgreSQL-specific CHECK constraints, functions and triggers appended
--    from user's manual-constraints.sql.
-- Existing production: after independent verification, use migrate resolve
-- --applied 0_smart_hotel_baseline (marks history, does NOT execute this SQL).
-- IMPORTANT: pg_cron schedule and other non-public Supabase objects are not included.

-- CreateSchema

CREATE SCHEMA IF NOT EXISTS "public";



-- CreateEnum

CREATE TYPE "public"."bed_type" AS ENUM ('SINGLE', 'DOUBLE', 'TWIN', 'QUEEN', 'KING', 'BUNK');



-- CreateEnum

CREATE TYPE "public"."booking_status" AS ENUM ('PENDING_PAYMENT', 'CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT', 'CANCELLED', 'EXPIRED', 'NO_SHOW');



-- CreateEnum

CREATE TYPE "public"."conversation_status" AS ENUM ('ACTIVE', 'CLOSED');



-- CreateEnum

CREATE TYPE "public"."hotel_status" AS ENUM ('DRAFT', 'ACTIVE', 'INACTIVE');



-- CreateEnum

CREATE TYPE "public"."interaction_type" AS ENUM ('VIEW', 'CLICK', 'SEARCH', 'FAVORITE', 'UNFAVORITE', 'BOOKING', 'REVIEW');



-- CreateEnum

CREATE TYPE "public"."message_sender" AS ENUM ('USER', 'BOT', 'STAFF');



-- CreateEnum

CREATE TYPE "public"."model_run_status" AS ENUM ('TRAINING', 'COMPLETED', 'FAILED');



-- CreateEnum

CREATE TYPE "public"."model_type" AS ENUM ('RECOMMENDATION', 'SENTIMENT');



-- CreateEnum

CREATE TYPE "public"."notification_type" AS ENUM ('BOOKING', 'PAYMENT', 'ROOM', 'REVIEW', 'RECOMMENDATION', 'SYSTEM');



-- CreateEnum

CREATE TYPE "public"."outbox_status" AS ENUM ('PENDING', 'PUBLISHED', 'FAILED');



-- CreateEnum

CREATE TYPE "public"."payment_method" AS ENUM ('VNPAY', 'CASH', 'CARD', 'BANK_TRANSFER');



-- CreateEnum

CREATE TYPE "public"."payment_status" AS ENUM ('PENDING', 'SUCCESS', 'FAILED', 'PARTIALLY_REFUNDED', 'REFUNDED');



-- CreateEnum

CREATE TYPE "public"."recommendation_method" AS ENUM ('CONTENT_BASED', 'COLLABORATIVE', 'HYBRID', 'POPULARITY');



-- CreateEnum

CREATE TYPE "public"."refund_status" AS ENUM ('PENDING', 'SUCCESS', 'FAILED');



-- CreateEnum

CREATE TYPE "public"."review_status" AS ENUM ('PENDING', 'PUBLISHED', 'HIDDEN');



-- CreateEnum

CREATE TYPE "public"."room_status" AS ENUM ('AVAILABLE', 'OCCUPIED', 'CLEANING', 'MAINTENANCE', 'OUT_OF_SERVICE');



-- CreateEnum

CREATE TYPE "public"."sentiment_label" AS ENUM ('UNPROCESSED', 'POSITIVE', 'NEUTRAL', 'NEGATIVE');



-- CreateEnum

CREATE TYPE "public"."user_role" AS ENUM ('CUSTOMER', 'STAFF', 'ADMIN');



-- CreateEnum

CREATE TYPE "public"."user_status" AS ENUM ('ACTIVE', 'INACTIVE', 'BANNED');



-- CreateTable

CREATE TABLE "public"."amenities" (

    "id" UUID NOT NULL,

    "code" VARCHAR(80) NOT NULL,

    "name" VARCHAR(120) NOT NULL,

    "icon" VARCHAR(100),

    "category" VARCHAR(80),



    CONSTRAINT "amenities_pkey" PRIMARY KEY ("id")

);



-- CreateTable

CREATE TABLE "public"."audit_logs" (

    "id" BIGSERIAL NOT NULL,

    "actor_id" UUID,

    "action" VARCHAR(80) NOT NULL,

    "entity_type" VARCHAR(80) NOT NULL,

    "entity_id" VARCHAR(100) NOT NULL,

    "before_data" JSONB,

    "after_data" JSONB,

    "ip_address" INET,

    "user_agent" TEXT,

    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,



    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")

);



-- CreateTable

CREATE TABLE "public"."booking_details" (

    "id" UUID NOT NULL DEFAULT gen_random_uuid(),

    "booking_id" UUID NOT NULL,

    "hotel_id" UUID NOT NULL,

    "room_id" UUID NOT NULL,

    "room_type_id" UUID NOT NULL,

    "adults" SMALLINT NOT NULL DEFAULT 1,

    "children" SMALLINT NOT NULL DEFAULT 0,

    "price_per_night" DECIMAL(15,2) NOT NULL,

    "subtotal" DECIMAL(15,2) NOT NULL,

    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    "updated_at" TIMESTAMPTZ(6) NOT NULL,



    CONSTRAINT "booking_details_pkey" PRIMARY KEY ("id")

);



-- CreateTable

CREATE TABLE "public"."bookings" (

    "id" UUID NOT NULL,

    "code" VARCHAR(30) NOT NULL,

    "user_id" UUID NOT NULL,

    "hotel_id" UUID NOT NULL,

    "check_in" DATE NOT NULL,

    "check_out" DATE NOT NULL,

    "adults" SMALLINT NOT NULL DEFAULT 1,

    "children" SMALLINT NOT NULL DEFAULT 0,

    "guest_name" VARCHAR(120) NOT NULL,

    "guest_email" VARCHAR(255) NOT NULL,

    "guest_phone" VARCHAR(20) NOT NULL,

    "special_request" TEXT,

    "nights" SMALLINT NOT NULL,

    "subtotal" DECIMAL(15,2) NOT NULL,

    "discount_amount" DECIMAL(15,2) NOT NULL DEFAULT 0,

    "tax_amount" DECIMAL(15,2) NOT NULL DEFAULT 0,

    "total_amount" DECIMAL(15,2) NOT NULL,

    "currency" CHAR(3) NOT NULL DEFAULT 'VND',

    "status" "public"."booking_status" NOT NULL DEFAULT 'PENDING_PAYMENT',

    "hold_token" VARCHAR(100),

    "hold_expires_at" TIMESTAMPTZ(6),

    "confirmed_at" TIMESTAMPTZ(6),

    "checked_in_at" TIMESTAMPTZ(6),

    "checked_out_at" TIMESTAMPTZ(6),

    "cancelled_at" TIMESTAMPTZ(6),

    "cancellation_reason" TEXT,

    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    "updated_at" TIMESTAMPTZ(6) NOT NULL,



    CONSTRAINT "bookings_pkey" PRIMARY KEY ("id")

);



-- CreateTable

CREATE TABLE "public"."chat_conversations" (

    "id" UUID NOT NULL,

    "user_id" UUID NOT NULL,

    "status" "public"."conversation_status" NOT NULL DEFAULT 'ACTIVE',

    "context" JSONB,

    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    "closed_at" TIMESTAMPTZ(6),

    "hotel_id" UUID,



    CONSTRAINT "chat_conversations_pkey" PRIMARY KEY ("id")

);



-- CreateTable

CREATE TABLE "public"."chat_messages" (

    "id" UUID NOT NULL,

    "conversation_id" UUID NOT NULL,

    "staff_user_id" UUID,

    "sender" "public"."message_sender" NOT NULL,

    "content" TEXT NOT NULL,

    "metadata" JSONB,

    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,



    CONSTRAINT "chat_messages_pkey" PRIMARY KEY ("id")

);



-- CreateTable

CREATE TABLE "public"."districts" (

    "code" VARCHAR(20) NOT NULL,

    "province_code" VARCHAR(20) NOT NULL,

    "name" VARCHAR(120) NOT NULL,



    CONSTRAINT "districts_pkey" PRIMARY KEY ("code")

);



-- CreateTable

CREATE TABLE "public"."favorites" (

    "user_id" UUID NOT NULL,

    "hotel_id" UUID NOT NULL,

    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,



    CONSTRAINT "favorites_pkey" PRIMARY KEY ("user_id","hotel_id")

);



-- CreateTable

CREATE TABLE "public"."hotel_amenities" (

    "hotel_id" UUID NOT NULL,

    "amenity_id" UUID NOT NULL,



    CONSTRAINT "hotel_amenities_pkey" PRIMARY KEY ("hotel_id","amenity_id")

);



-- CreateTable

CREATE TABLE "public"."hotel_images" (

    "id" UUID NOT NULL,

    "hotel_id" UUID NOT NULL,

    "url" TEXT NOT NULL,

    "alt_text" VARCHAR(255),

    "sort_order" INTEGER NOT NULL DEFAULT 0,

    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,



    CONSTRAINT "hotel_images_pkey" PRIMARY KEY ("id")

);



-- CreateTable

CREATE TABLE "public"."hotel_staff" (

    "id" UUID NOT NULL,

    "hotel_id" UUID NOT NULL,

    "user_id" UUID NOT NULL,

    "position" VARCHAR(100),

    "is_active" BOOLEAN NOT NULL DEFAULT true,

    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,



    CONSTRAINT "hotel_staff_pkey" PRIMARY KEY ("id")

);



-- CreateTable

CREATE TABLE "public"."hotels" (

    "id" UUID NOT NULL,

    "province_code" VARCHAR(20) NOT NULL,

    "district_code" VARCHAR(20) NOT NULL,

    "name" VARCHAR(180) NOT NULL,

    "slug" VARCHAR(200) NOT NULL,

    "description" TEXT,

    "star_rating" SMALLINT NOT NULL DEFAULT 0,

    "address_line" VARCHAR(255) NOT NULL,

    "latitude" DECIMAL(10,7),

    "longitude" DECIMAL(10,7),

    "phone" VARCHAR(20),

    "email" VARCHAR(255),

    "check_in_time" TIME(0) NOT NULL,

    "check_out_time" TIME(0) NOT NULL,

    "status" "public"."hotel_status" NOT NULL DEFAULT 'DRAFT',

    "average_rating" DECIMAL(3,2) NOT NULL DEFAULT 0,

    "review_count" INTEGER NOT NULL DEFAULT 0,

    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    "updated_at" TIMESTAMPTZ(6) NOT NULL,



    CONSTRAINT "hotels_pkey" PRIMARY KEY ("id")

);



-- CreateTable

CREATE TABLE "public"."model_runs" (

    "id" UUID NOT NULL,

    "type" "public"."model_type" NOT NULL,

    "version" VARCHAR(80) NOT NULL,

    "status" "public"."model_run_status" NOT NULL DEFAULT 'TRAINING',

    "algorithm" VARCHAR(120) NOT NULL,

    "parameters" JSONB,

    "metrics" JSONB,

    "artifact_uri" TEXT,

    "trained_from" TIMESTAMPTZ(6),

    "trained_to" TIMESTAMPTZ(6),

    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    "completed_at" TIMESTAMPTZ(6),

    "error_message" TEXT,



    CONSTRAINT "model_runs_pkey" PRIMARY KEY ("id")

);



-- CreateTable

CREATE TABLE "public"."notifications" (

    "id" UUID NOT NULL,

    "user_id" UUID NOT NULL,

    "type" "public"."notification_type" NOT NULL,

    "title" VARCHAR(180) NOT NULL,

    "body" TEXT NOT NULL,

    "data" JSONB,

    "read_at" TIMESTAMPTZ(6),

    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,



    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")

);



-- CreateTable

CREATE TABLE "public"."outbox_events" (

    "id" BIGSERIAL NOT NULL,

    "event_id" UUID NOT NULL,

    "aggregate_type" VARCHAR(80) NOT NULL,

    "aggregate_id" VARCHAR(100) NOT NULL,

    "event_type" VARCHAR(120) NOT NULL,

    "payload" JSONB NOT NULL,

    "status" "public"."outbox_status" NOT NULL DEFAULT 'PENDING',

    "attempts" INTEGER NOT NULL DEFAULT 0,

    "available_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    "processed_at" TIMESTAMPTZ(6),

    "last_error" TEXT,

    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,



    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")

);



-- CreateTable

CREATE TABLE "public"."payments" (

    "id" UUID NOT NULL,

    "booking_id" UUID NOT NULL,

    "idempotency_key" VARCHAR(100) NOT NULL,

    "method" "public"."payment_method" NOT NULL,

    "status" "public"."payment_status" NOT NULL DEFAULT 'PENDING',

    "amount" DECIMAL(15,2) NOT NULL,

    "currency" CHAR(3) NOT NULL DEFAULT 'VND',

    "provider_transaction_id" VARCHAR(150),

    "provider_response" JSONB,

    "paid_at" TIMESTAMPTZ(6),

    "failed_at" TIMESTAMPTZ(6),

    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    "updated_at" TIMESTAMPTZ(6) NOT NULL,



    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")

);



-- CreateTable

CREATE TABLE "public"."provinces" (

    "code" VARCHAR(20) NOT NULL,

    "name" VARCHAR(120) NOT NULL,



    CONSTRAINT "provinces_pkey" PRIMARY KEY ("code")

);



-- CreateTable

CREATE TABLE "public"."recommendations" (

    "id" BIGSERIAL NOT NULL,

    "user_id" UUID NOT NULL,

    "room_type_id" UUID NOT NULL,

    "method" "public"."recommendation_method" NOT NULL,

    "score" DOUBLE PRECISION NOT NULL,

    "rank" INTEGER NOT NULL,

    "reasons" JSONB,

    "model_version" VARCHAR(80) NOT NULL,

    "generated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    "expires_at" TIMESTAMPTZ(6),



    CONSTRAINT "recommendations_pkey" PRIMARY KEY ("id")

);



-- CreateTable

CREATE TABLE "public"."refunds" (

    "id" UUID NOT NULL,

    "payment_id" UUID NOT NULL,

    "amount" DECIMAL(15,2) NOT NULL,

    "reason" TEXT,

    "status" "public"."refund_status" NOT NULL DEFAULT 'PENDING',

    "provider_transaction_id" VARCHAR(150),

    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    "completed_at" TIMESTAMPTZ(6),



    CONSTRAINT "refunds_pkey" PRIMARY KEY ("id")

);



-- CreateTable

CREATE TABLE "public"."reviews" (

    "id" UUID NOT NULL,

    "booking_id" UUID NOT NULL,

    "user_id" UUID NOT NULL,

    "hotel_id" UUID NOT NULL,

    "room_type_id" UUID,

    "rating" SMALLINT NOT NULL,

    "title" VARCHAR(160),

    "content" TEXT NOT NULL,

    "status" "public"."review_status" NOT NULL DEFAULT 'PENDING',

    "sentiment_label" "public"."sentiment_label" NOT NULL DEFAULT 'UNPROCESSED',

    "sentiment_score" DOUBLE PRECISION,

    "sentiment_model_version" VARCHAR(80),

    "sentiment_processed_at" TIMESTAMPTZ(6),

    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    "updated_at" TIMESTAMPTZ(6) NOT NULL,



    CONSTRAINT "reviews_pkey" PRIMARY KEY ("id")

);



-- CreateTable

CREATE TABLE "public"."room_type_amenities" (

    "room_type_id" UUID NOT NULL,

    "amenity_id" UUID NOT NULL,



    CONSTRAINT "room_type_amenities_pkey" PRIMARY KEY ("room_type_id","amenity_id")

);



-- CreateTable

CREATE TABLE "public"."room_type_images" (

    "id" UUID NOT NULL,

    "room_type_id" UUID NOT NULL,

    "url" TEXT NOT NULL,

    "alt_text" VARCHAR(255),

    "sort_order" INTEGER NOT NULL DEFAULT 0,

    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,



    CONSTRAINT "room_type_images_pkey" PRIMARY KEY ("id")

);



-- CreateTable

CREATE TABLE "public"."room_types" (

    "id" UUID NOT NULL,

    "hotel_id" UUID NOT NULL,

    "name" VARCHAR(150) NOT NULL,

    "slug" VARCHAR(180) NOT NULL,

    "description" TEXT,

    "base_price" DECIMAL(15,2) NOT NULL,

    "max_adults" SMALLINT NOT NULL,

    "max_children" SMALLINT NOT NULL DEFAULT 0,

    "bed_type" "public"."bed_type" NOT NULL,

    "bed_count" SMALLINT NOT NULL DEFAULT 1,

    "area_sqm" DECIMAL(8,2),

    "is_active" BOOLEAN NOT NULL DEFAULT true,

    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    "updated_at" TIMESTAMPTZ(6) NOT NULL,



    CONSTRAINT "room_types_pkey" PRIMARY KEY ("id")

);



-- CreateTable

CREATE TABLE "public"."rooms" (

    "id" UUID NOT NULL,

    "hotel_id" UUID NOT NULL,

    "room_type_id" UUID NOT NULL,

    "room_number" VARCHAR(30) NOT NULL,

    "floor" SMALLINT,

    "status" "public"."room_status" NOT NULL DEFAULT 'AVAILABLE',

    "is_active" BOOLEAN NOT NULL DEFAULT true,

    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    "updated_at" TIMESTAMPTZ(6) NOT NULL,



    CONSTRAINT "rooms_pkey" PRIMARY KEY ("id")

);



-- CreateTable

CREATE TABLE "public"."user_interactions" (

    "id" BIGSERIAL NOT NULL,

    "user_id" UUID,

    "session_id" VARCHAR(100) NOT NULL,

    "hotel_id" UUID,

    "room_type_id" UUID,

    "type" "public"."interaction_type" NOT NULL,

    "weight" DOUBLE PRECISION NOT NULL DEFAULT 1,

    "metadata" JSONB,

    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,



    CONSTRAINT "user_interactions_pkey" PRIMARY KEY ("id")

);



-- CreateTable

CREATE TABLE "public"."users" (

    "id" UUID NOT NULL,

    "email" VARCHAR(255) NOT NULL,

    "phone" VARCHAR(20),

    "password_hash" VARCHAR(255) NOT NULL,

    "full_name" VARCHAR(120) NOT NULL,

    "avatar_url" TEXT,

    "date_of_birth" DATE,

    "role" "public"."user_role" NOT NULL DEFAULT 'CUSTOMER',

    "status" "public"."user_status" NOT NULL DEFAULT 'ACTIVE',

    "last_login_at" TIMESTAMPTZ(6),

    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    "updated_at" TIMESTAMPTZ(6) NOT NULL,



    CONSTRAINT "users_pkey" PRIMARY KEY ("id")

);



-- CreateIndex

CREATE UNIQUE INDEX "amenities_code_key" ON "public"."amenities"("code" ASC);



-- CreateIndex

CREATE INDEX "audit_logs_actor_id_created_at_idx" ON "public"."audit_logs"("actor_id" ASC, "created_at" ASC);



-- CreateIndex

CREATE INDEX "audit_logs_entity_type_entity_id_created_at_idx" ON "public"."audit_logs"("entity_type" ASC, "entity_id" ASC, "created_at" ASC);



-- CreateIndex

CREATE INDEX "booking_details_booking_id_idx" ON "public"."booking_details"("booking_id" ASC);



-- CreateIndex

CREATE UNIQUE INDEX "booking_details_booking_id_room_id_key" ON "public"."booking_details"("booking_id" ASC, "room_id" ASC);



-- CreateIndex

CREATE INDEX "booking_details_room_id_idx" ON "public"."booking_details"("room_id" ASC);



-- CreateIndex

CREATE INDEX "booking_details_room_type_id_idx" ON "public"."booking_details"("room_type_id" ASC);



-- CreateIndex

CREATE UNIQUE INDEX "bookings_code_key" ON "public"."bookings"("code" ASC);



-- CreateIndex

CREATE UNIQUE INDEX "bookings_hold_token_key" ON "public"."bookings"("hold_token" ASC);



-- CreateIndex

CREATE INDEX "bookings_hotel_id_status_check_in_check_out_idx" ON "public"."bookings"("hotel_id" ASC, "status" ASC, "check_in" ASC, "check_out" ASC);



-- CreateIndex

CREATE UNIQUE INDEX "bookings_id_hotel_id_key" ON "public"."bookings"("id" ASC, "hotel_id" ASC);



-- CreateIndex

CREATE UNIQUE INDEX "bookings_id_user_id_hotel_id_key" ON "public"."bookings"("id" ASC, "user_id" ASC, "hotel_id" ASC);



-- CreateIndex

CREATE INDEX "bookings_status_hold_expires_at_idx" ON "public"."bookings"("status" ASC, "hold_expires_at" ASC);



-- CreateIndex

CREATE INDEX "bookings_user_id_created_at_idx" ON "public"."bookings"("user_id" ASC, "created_at" ASC);



-- CreateIndex

CREATE INDEX "chat_conversations_hotel_id_status_updated_at_idx" ON "public"."chat_conversations"("hotel_id" ASC, "status" ASC, "updated_at" ASC);



-- CreateIndex

CREATE INDEX "chat_conversations_user_id_status_updated_at_idx" ON "public"."chat_conversations"("user_id" ASC, "status" ASC, "updated_at" ASC);



-- CreateIndex

CREATE INDEX "chat_messages_conversation_id_created_at_idx" ON "public"."chat_messages"("conversation_id" ASC, "created_at" ASC);



-- CreateIndex

CREATE UNIQUE INDEX "districts_code_province_code_key" ON "public"."districts"("code" ASC, "province_code" ASC);



-- CreateIndex

CREATE INDEX "districts_province_code_name_idx" ON "public"."districts"("province_code" ASC, "name" ASC);



-- CreateIndex

CREATE INDEX "favorites_hotel_id_created_at_idx" ON "public"."favorites"("hotel_id" ASC, "created_at" ASC);



-- CreateIndex

CREATE INDEX "hotel_images_hotel_id_sort_order_idx" ON "public"."hotel_images"("hotel_id" ASC, "sort_order" ASC);



-- CreateIndex

CREATE UNIQUE INDEX "hotel_staff_hotel_id_user_id_key" ON "public"."hotel_staff"("hotel_id" ASC, "user_id" ASC);



-- CreateIndex

CREATE INDEX "hotel_staff_user_id_is_active_idx" ON "public"."hotel_staff"("user_id" ASC, "is_active" ASC);



-- CreateIndex

CREATE INDEX "hotels_average_rating_idx" ON "public"."hotels"("average_rating" ASC);



-- CreateIndex

CREATE INDEX "hotels_province_code_district_code_status_idx" ON "public"."hotels"("province_code" ASC, "district_code" ASC, "status" ASC);



-- CreateIndex

CREATE UNIQUE INDEX "hotels_slug_key" ON "public"."hotels"("slug" ASC);



-- CreateIndex

CREATE INDEX "model_runs_type_status_started_at_idx" ON "public"."model_runs"("type" ASC, "status" ASC, "started_at" ASC);



-- CreateIndex

CREATE UNIQUE INDEX "model_runs_type_version_key" ON "public"."model_runs"("type" ASC, "version" ASC);



-- CreateIndex

CREATE INDEX "notifications_user_id_read_at_created_at_idx" ON "public"."notifications"("user_id" ASC, "read_at" ASC, "created_at" ASC);



-- CreateIndex

CREATE INDEX "outbox_events_aggregate_type_aggregate_id_idx" ON "public"."outbox_events"("aggregate_type" ASC, "aggregate_id" ASC);



-- CreateIndex

CREATE UNIQUE INDEX "outbox_events_event_id_key" ON "public"."outbox_events"("event_id" ASC);



-- CreateIndex

CREATE INDEX "outbox_events_status_available_at_idx" ON "public"."outbox_events"("status" ASC, "available_at" ASC);



-- CreateIndex

CREATE INDEX "payments_booking_id_status_idx" ON "public"."payments"("booking_id" ASC, "status" ASC);



-- CreateIndex

CREATE UNIQUE INDEX "payments_idempotency_key_key" ON "public"."payments"("idempotency_key" ASC);



-- CreateIndex

CREATE UNIQUE INDEX "payments_provider_transaction_id_key" ON "public"."payments"("provider_transaction_id" ASC);



-- CreateIndex

CREATE INDEX "payments_status_created_at_idx" ON "public"."payments"("status" ASC, "created_at" ASC);



-- CreateIndex

CREATE INDEX "recommendations_expires_at_idx" ON "public"."recommendations"("expires_at" ASC);



-- CreateIndex

CREATE INDEX "recommendations_user_id_generated_at_rank_idx" ON "public"."recommendations"("user_id" ASC, "generated_at" ASC, "rank" ASC);



-- CreateIndex

CREATE UNIQUE INDEX "recommendations_user_id_model_version_rank_key" ON "public"."recommendations"("user_id" ASC, "model_version" ASC, "rank" ASC);



-- CreateIndex

CREATE UNIQUE INDEX "recommendations_user_id_room_type_id_model_version_key" ON "public"."recommendations"("user_id" ASC, "room_type_id" ASC, "model_version" ASC);



-- CreateIndex

CREATE INDEX "refunds_payment_id_status_idx" ON "public"."refunds"("payment_id" ASC, "status" ASC);



-- CreateIndex

CREATE UNIQUE INDEX "refunds_provider_transaction_id_key" ON "public"."refunds"("provider_transaction_id" ASC);



-- CreateIndex

CREATE UNIQUE INDEX "reviews_booking_id_key" ON "public"."reviews"("booking_id" ASC);



-- CreateIndex

CREATE UNIQUE INDEX "reviews_booking_id_user_id_hotel_id_key" ON "public"."reviews"("booking_id" ASC, "user_id" ASC, "hotel_id" ASC);



-- CreateIndex

CREATE INDEX "reviews_hotel_id_status_created_at_idx" ON "public"."reviews"("hotel_id" ASC, "status" ASC, "created_at" ASC);



-- CreateIndex

CREATE INDEX "reviews_room_type_id_rating_idx" ON "public"."reviews"("room_type_id" ASC, "rating" ASC);



-- CreateIndex

CREATE INDEX "reviews_sentiment_label_sentiment_processed_at_idx" ON "public"."reviews"("sentiment_label" ASC, "sentiment_processed_at" ASC);



-- CreateIndex

CREATE INDEX "room_type_images_room_type_id_sort_order_idx" ON "public"."room_type_images"("room_type_id" ASC, "sort_order" ASC);



-- CreateIndex

CREATE INDEX "room_types_hotel_id_is_active_base_price_idx" ON "public"."room_types"("hotel_id" ASC, "is_active" ASC, "base_price" ASC);



-- CreateIndex

CREATE UNIQUE INDEX "room_types_hotel_id_slug_key" ON "public"."room_types"("hotel_id" ASC, "slug" ASC);



-- CreateIndex

CREATE UNIQUE INDEX "room_types_id_hotel_id_key" ON "public"."room_types"("id" ASC, "hotel_id" ASC);



-- CreateIndex

CREATE UNIQUE INDEX "rooms_hotel_id_room_number_key" ON "public"."rooms"("hotel_id" ASC, "room_number" ASC);



-- CreateIndex

CREATE UNIQUE INDEX "rooms_id_hotel_id_key" ON "public"."rooms"("id" ASC, "hotel_id" ASC);



-- CreateIndex

CREATE UNIQUE INDEX "rooms_id_hotel_id_room_type_id_key" ON "public"."rooms"("id" ASC, "hotel_id" ASC, "room_type_id" ASC);



-- CreateIndex

CREATE INDEX "rooms_room_type_id_status_is_active_idx" ON "public"."rooms"("room_type_id" ASC, "status" ASC, "is_active" ASC);



-- CreateIndex

CREATE INDEX "user_interactions_hotel_id_type_occurred_at_idx" ON "public"."user_interactions"("hotel_id" ASC, "type" ASC, "occurred_at" ASC);



-- CreateIndex

CREATE INDEX "user_interactions_room_type_id_type_occurred_at_idx" ON "public"."user_interactions"("room_type_id" ASC, "type" ASC, "occurred_at" ASC);



-- CreateIndex

CREATE INDEX "user_interactions_session_id_occurred_at_idx" ON "public"."user_interactions"("session_id" ASC, "occurred_at" ASC);



-- CreateIndex

CREATE INDEX "user_interactions_user_id_occurred_at_idx" ON "public"."user_interactions"("user_id" ASC, "occurred_at" ASC);



-- CreateIndex

CREATE UNIQUE INDEX "users_email_key" ON "public"."users"("email" ASC);



-- CreateIndex

CREATE UNIQUE INDEX "users_phone_key" ON "public"."users"("phone" ASC);



-- CreateIndex

CREATE INDEX "users_role_status_idx" ON "public"."users"("role" ASC, "status" ASC);



-- AddForeignKey

ALTER TABLE "public"."audit_logs" ADD CONSTRAINT "audit_logs_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;



-- AddForeignKey

ALTER TABLE "public"."booking_details" ADD CONSTRAINT "booking_details_booking_id_hotel_id_fkey" FOREIGN KEY ("booking_id", "hotel_id") REFERENCES "public"."bookings"("id", "hotel_id") ON DELETE CASCADE ON UPDATE CASCADE;



-- AddForeignKey

ALTER TABLE "public"."booking_details" ADD CONSTRAINT "booking_details_room_id_hotel_id_room_type_id_fkey" FOREIGN KEY ("room_id", "hotel_id", "room_type_id") REFERENCES "public"."rooms"("id", "hotel_id", "room_type_id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- AddForeignKey

ALTER TABLE "public"."bookings" ADD CONSTRAINT "bookings_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "public"."hotels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- AddForeignKey

ALTER TABLE "public"."bookings" ADD CONSTRAINT "bookings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- AddForeignKey

ALTER TABLE "public"."chat_conversations" ADD CONSTRAINT "chat_conversations_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "public"."hotels"("id") ON DELETE SET NULL ON UPDATE CASCADE;



-- AddForeignKey

ALTER TABLE "public"."chat_conversations" ADD CONSTRAINT "chat_conversations_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE;



-- AddForeignKey

ALTER TABLE "public"."chat_messages" ADD CONSTRAINT "chat_messages_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "public"."chat_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;



-- AddForeignKey

ALTER TABLE "public"."chat_messages" ADD CONSTRAINT "chat_messages_staff_user_id_fkey" FOREIGN KEY ("staff_user_id") REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;



-- AddForeignKey

ALTER TABLE "public"."districts" ADD CONSTRAINT "districts_province_code_fkey" FOREIGN KEY ("province_code") REFERENCES "public"."provinces"("code") ON DELETE RESTRICT ON UPDATE CASCADE;



-- AddForeignKey

ALTER TABLE "public"."favorites" ADD CONSTRAINT "favorites_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "public"."hotels"("id") ON DELETE CASCADE ON UPDATE CASCADE;



-- AddForeignKey

ALTER TABLE "public"."favorites" ADD CONSTRAINT "favorites_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE;



-- AddForeignKey

ALTER TABLE "public"."hotel_amenities" ADD CONSTRAINT "hotel_amenities_amenity_id_fkey" FOREIGN KEY ("amenity_id") REFERENCES "public"."amenities"("id") ON DELETE CASCADE ON UPDATE CASCADE;



-- AddForeignKey

ALTER TABLE "public"."hotel_amenities" ADD CONSTRAINT "hotel_amenities_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "public"."hotels"("id") ON DELETE CASCADE ON UPDATE CASCADE;



-- AddForeignKey

ALTER TABLE "public"."hotel_images" ADD CONSTRAINT "hotel_images_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "public"."hotels"("id") ON DELETE CASCADE ON UPDATE CASCADE;



-- AddForeignKey

ALTER TABLE "public"."hotel_staff" ADD CONSTRAINT "hotel_staff_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "public"."hotels"("id") ON DELETE CASCADE ON UPDATE CASCADE;



-- AddForeignKey

ALTER TABLE "public"."hotel_staff" ADD CONSTRAINT "hotel_staff_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE;



-- AddForeignKey

ALTER TABLE "public"."hotels" ADD CONSTRAINT "hotels_district_code_province_code_fkey" FOREIGN KEY ("district_code", "province_code") REFERENCES "public"."districts"("code", "province_code") ON DELETE RESTRICT ON UPDATE CASCADE;



-- AddForeignKey

ALTER TABLE "public"."hotels" ADD CONSTRAINT "hotels_province_code_fkey" FOREIGN KEY ("province_code") REFERENCES "public"."provinces"("code") ON DELETE RESTRICT ON UPDATE CASCADE;



-- AddForeignKey

ALTER TABLE "public"."notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE;



-- AddForeignKey

ALTER TABLE "public"."payments" ADD CONSTRAINT "payments_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- AddForeignKey

ALTER TABLE "public"."recommendations" ADD CONSTRAINT "recommendations_room_type_id_fkey" FOREIGN KEY ("room_type_id") REFERENCES "public"."room_types"("id") ON DELETE CASCADE ON UPDATE CASCADE;



-- AddForeignKey

ALTER TABLE "public"."recommendations" ADD CONSTRAINT "recommendations_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE;



-- AddForeignKey

ALTER TABLE "public"."refunds" ADD CONSTRAINT "refunds_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- AddForeignKey

ALTER TABLE "public"."reviews" ADD CONSTRAINT "reviews_booking_id_user_id_hotel_id_fkey" FOREIGN KEY ("booking_id", "user_id", "hotel_id") REFERENCES "public"."bookings"("id", "user_id", "hotel_id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- AddForeignKey

ALTER TABLE "public"."reviews" ADD CONSTRAINT "reviews_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "public"."hotels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- AddForeignKey

ALTER TABLE "public"."reviews" ADD CONSTRAINT "reviews_room_type_id_hotel_id_fkey" FOREIGN KEY ("room_type_id", "hotel_id") REFERENCES "public"."room_types"("id", "hotel_id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- AddForeignKey

ALTER TABLE "public"."reviews" ADD CONSTRAINT "reviews_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- AddForeignKey

ALTER TABLE "public"."room_type_amenities" ADD CONSTRAINT "room_type_amenities_amenity_id_fkey" FOREIGN KEY ("amenity_id") REFERENCES "public"."amenities"("id") ON DELETE CASCADE ON UPDATE CASCADE;



-- AddForeignKey

ALTER TABLE "public"."room_type_amenities" ADD CONSTRAINT "room_type_amenities_room_type_id_fkey" FOREIGN KEY ("room_type_id") REFERENCES "public"."room_types"("id") ON DELETE CASCADE ON UPDATE CASCADE;



-- AddForeignKey

ALTER TABLE "public"."room_type_images" ADD CONSTRAINT "room_type_images_room_type_id_fkey" FOREIGN KEY ("room_type_id") REFERENCES "public"."room_types"("id") ON DELETE CASCADE ON UPDATE CASCADE;



-- AddForeignKey

ALTER TABLE "public"."room_types" ADD CONSTRAINT "room_types_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "public"."hotels"("id") ON DELETE CASCADE ON UPDATE CASCADE;



-- AddForeignKey

ALTER TABLE "public"."rooms" ADD CONSTRAINT "rooms_room_type_id_hotel_id_fkey" FOREIGN KEY ("room_type_id", "hotel_id") REFERENCES "public"."room_types"("id", "hotel_id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- AddForeignKey

ALTER TABLE "public"."user_interactions" ADD CONSTRAINT "user_interactions_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "public"."hotels"("id") ON DELETE SET NULL ON UPDATE CASCADE;



-- AddForeignKey

ALTER TABLE "public"."user_interactions" ADD CONSTRAINT "user_interactions_room_type_id_fkey" FOREIGN KEY ("room_type_id") REFERENCES "public"."room_types"("id") ON DELETE SET NULL ON UPDATE CASCADE;



-- AddForeignKey

ALTER TABLE "public"."user_interactions" ADD CONSTRAINT "user_interactions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ================================================================
-- Custom PostgreSQL constraints and triggers (manual-constraints.sql)
-- ================================================================
SET search_path TO public, pg_catalog;

-- Run this through a customized Prisma migration.

-- These rules cannot be expressed completely in Prisma Schema Language.



-- File này có thể chạy lại nhiều lần.

-- Các constraint và trigger cũ sẽ được xóa trước khi tạo lại.



ALTER TABLE "bookings"

DROP CONSTRAINT IF EXISTS "bookings_valid_date_range";



ALTER TABLE "bookings"

DROP CONSTRAINT IF EXISTS "bookings_valid_guests";



ALTER TABLE "bookings"

DROP CONSTRAINT IF EXISTS "bookings_valid_amounts";



ALTER TABLE "booking_details"

DROP CONSTRAINT IF EXISTS "booking_details_valid_guests_and_amounts";



ALTER TABLE "payments"

DROP CONSTRAINT IF EXISTS "payments_positive_amount";



ALTER TABLE "refunds"

DROP CONSTRAINT IF EXISTS "refunds_positive_amount";



ALTER TABLE "reviews"

DROP CONSTRAINT IF EXISTS "reviews_rating_between_1_and_5";



ALTER TABLE "reviews"

DROP CONSTRAINT IF EXISTS "reviews_sentiment_score_valid";



ALTER TABLE "hotels"

DROP CONSTRAINT IF EXISTS "hotels_star_rating_between_0_and_5";



ALTER TABLE "hotels"

DROP CONSTRAINT IF EXISTS "hotels_average_rating_between_0_and_5";



ALTER TABLE "hotels"

DROP CONSTRAINT IF EXISTS "hotels_valid_coordinates";



ALTER TABLE "room_types"

DROP CONSTRAINT IF EXISTS "room_types_valid_capacity_and_price";



ALTER TABLE "recommendations"

DROP CONSTRAINT IF EXISTS "recommendations_valid_score_and_rank";



ALTER TABLE "recommendations"

DROP CONSTRAINT IF EXISTS "recommendations_valid_rank";



ALTER TABLE "outbox_events"

DROP CONSTRAINT IF EXISTS "outbox_events_non_negative_attempts";



ALTER TABLE "user_interactions"

DROP CONSTRAINT IF EXISTS "interactions_have_a_target";



DROP TRIGGER IF EXISTS

  "booking_details_validate_before_write"

ON "booking_details";



DROP TRIGGER IF EXISTS

  "booking_details_prevent_overlap"

ON "booking_details";



DROP TRIGGER IF EXISTS

  "bookings_prevent_overlap_on_header_change"

ON "bookings";



DROP TRIGGER IF EXISTS

  "booking_details_totals_consistent"

ON "booking_details";



DROP TRIGGER IF EXISTS

  "bookings_totals_consistent"

ON "bookings";



-- ============================================================

-- BASIC CHECK CONSTRAINTS

-- ============================================================



-- Ngày trả phòng phải sau ngày nhận phòng.

-- Số đêm phải đúng bằng check_out - check_in.

ALTER TABLE "bookings"

ADD CONSTRAINT "bookings_valid_date_range"

CHECK (

  "check_out" > "check_in"

  AND "nights" = ("check_out" - "check_in")

);



-- Booking phải có ít nhất một người lớn.

ALTER TABLE "bookings"

ADD CONSTRAINT "bookings_valid_guests"

CHECK (

  "adults" >= 1

  AND "children" >= 0

);



-- Kiểm tra các giá trị tiền của booking.

ALTER TABLE "bookings"

ADD CONSTRAINT "bookings_valid_amounts"

CHECK (

  "nights" >= 1

  AND "subtotal" >= 0

  AND "discount_amount" >= 0

  AND "discount_amount" <= "subtotal"

  AND "tax_amount" >= 0

  AND (

    "total_amount"

    =

    "subtotal" - "discount_amount" + "tax_amount"

  )

);



-- Kiểm tra số khách và số tiền của từng phòng.

ALTER TABLE "booking_details"

ADD CONSTRAINT "booking_details_valid_guests_and_amounts"

CHECK (

  "adults" >= 1

  AND "children" >= 0

  AND "price_per_night" >= 0

  AND "subtotal" >= 0

);



ALTER TABLE "payments"

ADD CONSTRAINT "payments_positive_amount"

CHECK ("amount" > 0);



ALTER TABLE "refunds"

ADD CONSTRAINT "refunds_positive_amount"

CHECK ("amount" > 0);



ALTER TABLE "reviews"

ADD CONSTRAINT "reviews_rating_between_1_and_5"

CHECK ("rating" BETWEEN 1 AND 5);



ALTER TABLE "reviews"

ADD CONSTRAINT "reviews_sentiment_score_valid"

CHECK (

  "sentiment_score" IS NULL

  OR "sentiment_score" BETWEEN -1 AND 1

);



ALTER TABLE "hotels"

ADD CONSTRAINT "hotels_star_rating_between_0_and_5"

CHECK ("star_rating" BETWEEN 0 AND 5);



ALTER TABLE "hotels"

ADD CONSTRAINT "hotels_average_rating_between_0_and_5"

CHECK ("average_rating" BETWEEN 0 AND 5);



ALTER TABLE "hotels"

ADD CONSTRAINT "hotels_valid_coordinates"

CHECK (

  (

    "latitude" IS NULL

    AND "longitude" IS NULL

  )

  OR (

    "latitude" BETWEEN -90 AND 90

    AND "longitude" BETWEEN -180 AND 180

  )

);



ALTER TABLE "room_types"

ADD CONSTRAINT "room_types_valid_capacity_and_price"

CHECK (

  "base_price" >= 0

  AND "max_adults" >= 1

  AND "max_children" >= 0

  AND "bed_count" >= 1

  AND (

    "area_sqm" IS NULL

    OR "area_sqm" > 0

  )

);



ALTER TABLE "recommendations"

ADD CONSTRAINT "recommendations_valid_rank"

CHECK ("rank" >= 1);



ALTER TABLE "outbox_events"

ADD CONSTRAINT "outbox_events_non_negative_attempts"

CHECK ("attempts" >= 0);



ALTER TABLE "user_interactions"

ADD CONSTRAINT "interactions_have_a_target"

CHECK (

  "type" = 'SEARCH'::"interaction_type"

  OR "hotel_id" IS NOT NULL

  OR "room_type_id" IS NOT NULL

);



-- ============================================================

-- BOOKING DETAIL VALIDATION

-- ============================================================



-- Kiểm tra:

-- 1. Booking tồn tại.

-- 2. Phòng tồn tại.

-- 3. Số khách không vượt quá sức chứa.

-- 4. Thành tiền của phòng đúng.

-- 5. Không chuyển một detail sang booking khác.



CREATE OR REPLACE FUNCTION validate_booking_detail()

RETURNS TRIGGER

LANGUAGE plpgsql

AS $$

DECLARE

  booking_nights SMALLINT;

  room_max_adults SMALLINT;

  room_max_children SMALLINT;

BEGIN

  IF TG_OP = 'UPDATE'

     AND NEW."booking_id"

       IS DISTINCT FROM OLD."booking_id" THEN

    RAISE EXCEPTION

      'A booking detail cannot be moved to another booking'

      USING ERRCODE = '23514';

  END IF;



  SELECT b."nights"

  INTO booking_nights

  FROM "bookings" b

  WHERE b."id" = NEW."booking_id";



  IF booking_nights IS NULL THEN

    RAISE EXCEPTION

      'Booking % does not exist',

      NEW."booking_id"

      USING ERRCODE = '23503';

  END IF;



  SELECT

    rt."max_adults",

    rt."max_children"

  INTO

    room_max_adults,

    room_max_children

  FROM "rooms" r

  JOIN "room_types" rt

    ON rt."id" = r."room_type_id"

  WHERE r."id" = NEW."room_id";



  IF room_max_adults IS NULL THEN

    RAISE EXCEPTION

      'Room % does not exist',

      NEW."room_id"

      USING ERRCODE = '23503';

  END IF;



  IF NEW."adults" > room_max_adults

     OR NEW."children" > room_max_children THEN

    RAISE EXCEPTION

      'Guest count exceeds room capacity'

      USING ERRCODE = '23514';

  END IF;



  IF NEW."subtotal"

     <> NEW."price_per_night" * booking_nights THEN

    RAISE EXCEPTION

      'Booking detail subtotal is invalid'

      USING ERRCODE = '23514';

  END IF;



  RETURN NEW;

END;

$$;



CREATE TRIGGER "booking_details_validate_before_write"

BEFORE INSERT OR UPDATE OF

  "booking_id",

  "hotel_id",

  "room_id",

  "room_type_id",

  "adults",

  "children",

  "price_per_night",

  "subtotal"

ON "booking_details"

FOR EACH ROW

EXECUTE FUNCTION validate_booking_detail();



-- ============================================================

-- DOUBLE-BOOKING PROTECTION

-- ============================================================



-- Khóa transaction theo room_id để ngăn hai request đồng thời

-- cùng đặt một phòng.

--

-- Khoảng ngày sử dụng dạng [check_in, check_out).

-- Vì vậy:

-- 10/10 -> 12/10 và 12/10 -> 14/10 không bị xem là trùng.



CREATE OR REPLACE FUNCTION prevent_booking_detail_overlap()

RETURNS TRIGGER

LANGUAGE plpgsql

AS $$

DECLARE

  new_check_in DATE;

  new_check_out DATE;

  new_status "booking_status";

BEGIN

  SELECT

    b."check_in",

    b."check_out",

    b."status"

  INTO

    new_check_in,

    new_check_out,

    new_status

  FROM "bookings" b

  WHERE b."id" = NEW."booking_id";



  IF new_status IN (

    'PENDING_PAYMENT'::"booking_status",

    'CONFIRMED'::"booking_status",

    'CHECKED_IN'::"booking_status"

  ) THEN

    PERFORM pg_advisory_xact_lock(

      hashtextextended(

        NEW."room_id"::TEXT,

        0

      )

    );



    IF EXISTS (

      SELECT 1

      FROM "booking_details" existing_detail

      JOIN "bookings" existing_booking

        ON existing_booking."id"

           = existing_detail."booking_id"

      WHERE existing_detail."room_id"

              = NEW."room_id"

        AND existing_detail."id"

              IS DISTINCT FROM NEW."id"

        AND existing_booking."status" IN (

          'PENDING_PAYMENT'::"booking_status",

          'CONFIRMED'::"booking_status",

          'CHECKED_IN'::"booking_status"

        )

        AND daterange(

          existing_booking."check_in",

          existing_booking."check_out",

          '[)'

        ) && daterange(

          new_check_in,

          new_check_out,

          '[)'

        )

    ) THEN

      RAISE EXCEPTION

        'Room % is already reserved for the selected dates',

        NEW."room_id"

        USING ERRCODE = '23P01';

    END IF;

  END IF;



  RETURN NEW;

END;

$$;



CREATE TRIGGER "booking_details_prevent_overlap"

BEFORE INSERT OR UPDATE OF

  "booking_id",

  "room_id"

ON "booking_details"

FOR EACH ROW

EXECUTE FUNCTION prevent_booking_detail_overlap();



-- Kiểm tra lại trùng phòng khi:

-- 1. Thay đổi ngày nhận phòng.

-- 2. Thay đổi ngày trả phòng.

-- 3. Thay đổi trạng thái booking.



CREATE OR REPLACE FUNCTION prevent_booking_header_overlap()

RETURNS TRIGGER

LANGUAGE plpgsql

AS $$

DECLARE

  selected_room RECORD;

BEGIN

  IF NEW."status" IN (

    'PENDING_PAYMENT'::"booking_status",

    'CONFIRMED'::"booking_status",

    'CHECKED_IN'::"booking_status"

  ) THEN

    FOR selected_room IN

      SELECT bd."room_id"

      FROM "booking_details" bd

      WHERE bd."booking_id" = NEW."id"

      ORDER BY bd."room_id"

    LOOP

      PERFORM pg_advisory_xact_lock(

        hashtextextended(

          selected_room."room_id"::TEXT,

          0

        )

      );



      IF EXISTS (

        SELECT 1

        FROM "booking_details" existing_detail

        JOIN "bookings" existing_booking

          ON existing_booking."id"

             = existing_detail."booking_id"

        WHERE existing_detail."room_id"

                = selected_room."room_id"

          AND existing_booking."id"

                <> NEW."id"

          AND existing_booking."status" IN (

            'PENDING_PAYMENT'::"booking_status",

            'CONFIRMED'::"booking_status",

            'CHECKED_IN'::"booking_status"

          )

          AND daterange(

            existing_booking."check_in",

            existing_booking."check_out",

            '[)'

          ) && daterange(

            NEW."check_in",

            NEW."check_out",

            '[)'

          )

      ) THEN

        RAISE EXCEPTION

          'A room in booking % is already reserved for the selected dates',

          NEW."id"

          USING ERRCODE = '23P01';

      END IF;

    END LOOP;

  END IF;



  RETURN NEW;

END;

$$;



CREATE TRIGGER "bookings_prevent_overlap_on_header_change"

BEFORE UPDATE OF

  "check_in",

  "check_out",

  "status"

ON "bookings"

FOR EACH ROW

EXECUTE FUNCTION prevent_booking_header_overlap();



-- ============================================================

-- BOOKING HEADER/DETAIL TOTAL CONSISTENCY

-- ============================================================



-- Đảm bảo:

-- Booking.adults = tổng BookingDetail.adults.

-- Booking.children = tổng BookingDetail.children.

-- Booking.subtotal = tổng BookingDetail.subtotal.

-- Detail.subtotal = price_per_night * nights.

--

-- Constraint trigger được hoãn đến cuối transaction.

-- Vì vậy Booking và BookingDetail phải được tạo trong cùng transaction.



CREATE OR REPLACE FUNCTION validate_booking_totals()

RETURNS TRIGGER

LANGUAGE plpgsql

AS $$

DECLARE

  target_booking_id UUID;

  expected_adults INTEGER;

  expected_children INTEGER;

  expected_subtotal NUMERIC(15, 2);

  actual_adults INTEGER;

  actual_children INTEGER;

  actual_subtotal NUMERIC(15, 2);

BEGIN

  IF TG_TABLE_NAME = 'bookings' THEN

    IF TG_OP = 'DELETE' THEN

      target_booking_id := OLD."id";

    ELSE

      target_booking_id := NEW."id";

    END IF;

  ELSE

    IF TG_OP = 'DELETE' THEN

      target_booking_id := OLD."booking_id";

    ELSE

      target_booking_id := NEW."booking_id";

    END IF;

  END IF;



  SELECT

    b."adults",

    b."children",

    b."subtotal"

  INTO

    expected_adults,

    expected_children,

    expected_subtotal

  FROM "bookings" b

  WHERE b."id" = target_booking_id;



  -- Booking đã bị xóa thì không cần kiểm tra.

  IF NOT FOUND THEN

    RETURN NULL;

  END IF;



  IF EXISTS (

    SELECT 1

    FROM "booking_details" bd

    WHERE bd."booking_id" = target_booking_id

      AND bd."subtotal"

          <> bd."price_per_night" * (

            SELECT b."nights"

            FROM "bookings" b

            WHERE b."id" = target_booking_id

          )

  ) THEN

    RAISE EXCEPTION

      'A detail subtotal in booking % is invalid',

      target_booking_id

      USING ERRCODE = '23514';

  END IF;



  SELECT

    COALESCE(SUM(bd."adults"), 0),

    COALESCE(SUM(bd."children"), 0),

    COALESCE(SUM(bd."subtotal"), 0)

  INTO

    actual_adults,

    actual_children,

    actual_subtotal

  FROM "booking_details" bd

  WHERE bd."booking_id" = target_booking_id;



  IF actual_adults <> expected_adults

     OR actual_children <> expected_children

     OR actual_subtotal <> expected_subtotal THEN

    RAISE EXCEPTION

      'Booking % totals do not match its details',

      target_booking_id

      USING ERRCODE = '23514';

  END IF;



  RETURN NULL;

END;

$$;



CREATE CONSTRAINT TRIGGER

  "booking_details_totals_consistent"

AFTER INSERT OR UPDATE OR DELETE

ON "booking_details"

DEFERRABLE INITIALLY DEFERRED

FOR EACH ROW

EXECUTE FUNCTION validate_booking_totals();



CREATE CONSTRAINT TRIGGER

  "bookings_totals_consistent"

AFTER INSERT OR UPDATE

ON "bookings"

DEFERRABLE INITIALLY DEFERRED

FOR EACH ROW

EXECUTE FUNCTION validate_booking_totals();
