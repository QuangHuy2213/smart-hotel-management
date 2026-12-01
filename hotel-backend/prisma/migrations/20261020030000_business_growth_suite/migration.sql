-- AlterTable
ALTER TABLE "users" ADD COLUMN     "email_verified_at" TIMESTAMPTZ(6),
ADD COLUMN     "recommendations_enabled" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "hotels" ADD COLUMN     "loyalty_enabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "loyalty_max_discount_percent" INTEGER NOT NULL DEFAULT 10;

-- AlterTable
ALTER TABLE "reviews" ADD COLUMN     "replied_at" TIMESTAMPTZ(6),
ADD COLUMN     "reply_by_id" UUID,
ADD COLUMN     "reply_content" VARCHAR(3000),
ADD COLUMN     "reply_revision" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "audit_logs" ADD COLUMN     "hotel_id" UUID;

-- AlterTable
ALTER TABLE "hotel_vouchers" ADD COLUMN     "reserved_for_user_id" UUID;

-- CreateTable
CREATE TABLE "account_actions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "purpose" VARCHAR(30) NOT NULL,
    "token_hash" VARCHAR(64) NOT NULL,
    "token_ciphertext" TEXT,
    "token_version" INTEGER NOT NULL,
    "context_id" UUID,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "used_at" TIMESTAMPTZ(6),
    "delivery_state" VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "available_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "locked_until" TIMESTAMPTZ(6),
    "claim_token" UUID,
    "sent_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "account_actions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "team_invitations" (
    "id" UUID NOT NULL,
    "partner_id" UUID NOT NULL,
    "recipient_id" UUID NOT NULL,
    "email" VARCHAR(255) NOT NULL,
    "invited_by_id" UUID NOT NULL,
    "hotel_ids" UUID[],
    "position" VARCHAR(100) NOT NULL,
    "state" VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "decided_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "team_invitations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loyalty_ledger" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "source_key" VARCHAR(150) NOT NULL,
    "booking_id" UUID,
    "redemption_id" UUID,
    "delta" INTEGER NOT NULL,
    "kind" VARCHAR(20) NOT NULL,
    "description" VARCHAR(255) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "loyalty_ledger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loyalty_redemptions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "hotel_id" UUID NOT NULL,
    "voucher_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "points" INTEGER NOT NULL,
    "cancelled_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "loyalty_redemptions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "account_actions_token_hash_key" ON "account_actions"("token_hash");

-- CreateIndex
CREATE INDEX "account_actions_user_id_purpose_created_at_idx" ON "account_actions"("user_id", "purpose", "created_at");

-- CreateIndex
CREATE INDEX "account_actions_delivery_state_available_at_idx" ON "account_actions"("delivery_state", "available_at");

-- CreateIndex
CREATE INDEX "team_invitations_recipient_id_state_expires_at_idx" ON "team_invitations"("recipient_id", "state", "expires_at");

-- CreateIndex
CREATE INDEX "team_invitations_partner_id_state_idx" ON "team_invitations"("partner_id", "state");

-- CreateIndex
CREATE UNIQUE INDEX "loyalty_ledger_source_key_key" ON "loyalty_ledger"("source_key");

-- CreateIndex
CREATE INDEX "loyalty_ledger_user_id_created_at_idx" ON "loyalty_ledger"("user_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "loyalty_redemptions_voucher_id_key" ON "loyalty_redemptions"("voucher_id");

-- CreateIndex
CREATE UNIQUE INDEX "loyalty_redemptions_request_id_key" ON "loyalty_redemptions"("request_id");

-- CreateIndex
CREATE INDEX "loyalty_redemptions_user_id_created_at_idx" ON "loyalty_redemptions"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_logs_hotel_id_created_at_idx" ON "audit_logs"("hotel_id", "created_at");

-- AddForeignKey
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_reply_by_id_fkey" FOREIGN KEY ("reply_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "hotels"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hotel_vouchers" ADD CONSTRAINT "hotel_vouchers_reserved_for_user_id_fkey" FOREIGN KEY ("reserved_for_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "account_actions" ADD CONSTRAINT "account_actions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team_invitations" ADD CONSTRAINT "team_invitations_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "partners"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team_invitations" ADD CONSTRAINT "team_invitations_recipient_id_fkey" FOREIGN KEY ("recipient_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team_invitations" ADD CONSTRAINT "team_invitations_invited_by_id_fkey" FOREIGN KEY ("invited_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_ledger" ADD CONSTRAINT "loyalty_ledger_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_ledger" ADD CONSTRAINT "loyalty_ledger_redemption_id_fkey" FOREIGN KEY ("redemption_id") REFERENCES "loyalty_redemptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_ledger" ADD CONSTRAINT "loyalty_ledger_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_redemptions" ADD CONSTRAINT "loyalty_redemptions_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "hotels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_redemptions" ADD CONSTRAINT "loyalty_redemptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_redemptions" ADD CONSTRAINT "loyalty_redemptions_voucher_id_fkey" FOREIGN KEY ("voucher_id") REFERENCES "hotel_vouchers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Ràng buộc nghiệp vụ bổ sung; chỉ thêm dữ liệu/cấu trúc, không xóa dữ liệu cũ.
ALTER TABLE hotels ADD CONSTRAINT hotels_loyalty_discount_bounds
  CHECK (loyalty_max_discount_percent BETWEEN 1 AND 30);
ALTER TABLE reviews ADD CONSTRAINT reviews_reply_revision_nonnegative CHECK (reply_revision >= 0);
ALTER TABLE account_actions ADD CONSTRAINT account_actions_valid
  CHECK (purpose IN ('RESET_PASSWORD','VERIFY_EMAIL','TEAM_INVITE')
    AND delivery_state IN ('PENDING','SENDING','SENT','PREVIEW','FAILED','CANCELLED','EXPIRED')
    AND attempts BETWEEN 0 AND 5 AND token_version >= 0
    AND token_hash ~ '^[a-f0-9]{64}$' AND expires_at > created_at);
ALTER TABLE team_invitations ADD CONSTRAINT team_invitations_valid
  CHECK (state IN ('PENDING','ACCEPTED','REJECTED','REVOKED','EXPIRED')
    AND hotel_ids IS NOT NULL AND cardinality(hotel_ids) BETWEEN 1 AND 100 AND revision >= 0
    AND recipient_id <> invited_by_id AND expires_at > created_at);
ALTER TABLE loyalty_redemptions ADD CONSTRAINT loyalty_redemptions_points_valid
  CHECK (points BETWEEN 100 AND 1000 AND points % 100 = 0);
ALTER TABLE loyalty_ledger ADD CONSTRAINT loyalty_ledger_entry_valid
  CHECK ((kind IN ('EARN','RETURN') AND delta > 0) OR (kind = 'REDEEM' AND delta < 0));

CREATE FUNCTION check_loyalty_ledger_insert() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE current_points BIGINT; owner_id UUID;
BEGIN
  PERFORM id FROM users WHERE id=NEW.user_id FOR UPDATE;
  SELECT COALESCE(SUM(delta),0) INTO current_points FROM loyalty_ledger WHERE user_id=NEW.user_id;
  IF current_points + NEW.delta < 0 THEN
    RAISE EXCEPTION 'Loyalty balance cannot be negative' USING ERRCODE='23514';
  END IF;
  IF NEW.kind='EARN' THEN
    SELECT user_id INTO owner_id FROM bookings WHERE id=NEW.booking_id;
    IF owner_id IS DISTINCT FROM NEW.user_id THEN
      RAISE EXCEPTION 'Loyalty booking ownership mismatch' USING ERRCODE='23514';
    END IF;
  ELSE
    SELECT user_id INTO owner_id FROM loyalty_redemptions WHERE id=NEW.redemption_id;
    IF owner_id IS DISTINCT FROM NEW.user_id THEN
      RAISE EXCEPTION 'Loyalty redemption ownership mismatch' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER loyalty_ledger_insert_guard BEFORE INSERT ON loyalty_ledger
  FOR EACH ROW EXECUTE FUNCTION check_loyalty_ledger_insert();

CREATE FUNCTION immutable_loyalty_ledger() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Loyalty ledger is append-only' USING ERRCODE='23514';
END;
$$;
CREATE TRIGGER loyalty_ledger_immutable BEFORE UPDATE OR DELETE ON loyalty_ledger
  FOR EACH ROW EXECUTE FUNCTION immutable_loyalty_ledger();

CREATE FUNCTION check_loyalty_voucher_owner() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE voucher_hotel UUID; voucher_owner UUID;
BEGIN
  SELECT hotel_id, reserved_for_user_id INTO voucher_hotel,voucher_owner
    FROM hotel_vouchers WHERE id=NEW.voucher_id;
  IF voucher_hotel IS DISTINCT FROM NEW.hotel_id OR voucher_owner IS DISTINCT FROM NEW.user_id THEN
    RAISE EXCEPTION 'Loyalty voucher scope mismatch' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER loyalty_redemption_scope BEFORE INSERT OR UPDATE ON loyalty_redemptions
  FOR EACH ROW EXECUTE FUNCTION check_loyalty_voucher_owner();