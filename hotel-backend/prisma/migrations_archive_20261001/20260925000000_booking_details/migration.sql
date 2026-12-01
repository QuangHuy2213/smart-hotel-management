-- ============================================================
-- MIGRATION: BOOKING -> BOOKING + BOOKING_DETAILS
-- ============================================================
-- 1. Tạo bảng booking_details.
-- 2. Chuyển dữ liệu booking cũ sang booking_details.
-- 3. Kiểm tra dữ liệu trước khi xóa cột cũ.
-- 4. Xóa room_id và price_per_night khỏi bookings.
-- 5. Cập nhật các khóa ngoại liên quan.
--
-- Nếu bất kỳ bước nào lỗi, toàn bộ transaction sẽ rollback.
-- ============================================================

BEGIN;

LOCK TABLE
  "bookings",
  "rooms",
  "room_types",
  "hotels",
  "reviews"
IN ACCESS EXCLUSIVE MODE;

-- ============================================================
-- KIỂM TRA DỮ LIỆU CŨ
-- ============================================================

DO $$
BEGIN
  -- Booking không được chứa phòng thuộc khách sạn khác.
  IF EXISTS (
    SELECT 1
    FROM "bookings" b
    JOIN "rooms" r
      ON r."id" = b."room_id"
    WHERE b."hotel_id" <> r."hotel_id"
  ) THEN
    RAISE EXCEPTION
      'Migration stopped: a booking references a room from another hotel';
  END IF;

  -- Quận/huyện phải thuộc đúng tỉnh/thành của khách sạn.
  IF EXISTS (
    SELECT 1
    FROM "hotels" h
    JOIN "districts" d
      ON d."code" = h."district_code"
    WHERE d."province_code" <> h."province_code"
  ) THEN
    RAISE EXCEPTION
      'Migration stopped: a hotel district does not belong to its province';
  END IF;

  -- Review phải thuộc đúng người dùng và khách sạn của booking.
  IF EXISTS (
    SELECT 1
    FROM "reviews" rv
    JOIN "bookings" b
      ON b."id" = rv."booking_id"
    WHERE rv."user_id" <> b."user_id"
       OR rv."hotel_id" <> b."hotel_id"
  ) THEN
    RAISE EXCEPTION
      'Migration stopped: a review does not match its booking user/hotel';
  END IF;

  -- Hạng phòng trong review phải thuộc đúng khách sạn.
  IF EXISTS (
    SELECT 1
    FROM "reviews" rv
    JOIN "room_types" rt
      ON rt."id" = rv."room_type_id"
    WHERE rv."room_type_id" IS NOT NULL
      AND rv."hotel_id" <> rt."hotel_id"
  ) THEN
    RAISE EXCEPTION
      'Migration stopped: a review room type belongs to another hotel';
  END IF;

  -- Không được có hai recommendation cùng thứ hạng.
  IF EXISTS (
    SELECT 1
    FROM "recommendations"
    GROUP BY
      "user_id",
      "model_version",
      "rank"
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION
      'Migration stopped: duplicate recommendation ranks exist';
  END IF;
END;
$$;

-- ============================================================
-- XÓA RÀNG BUỘC CHỐNG TRÙNG PHÒNG CŨ
-- ============================================================

ALTER TABLE "bookings"
DROP CONSTRAINT IF EXISTS
  "bookings_no_overlapping_active_stays";

-- ============================================================
-- THÊM CÁC KHÓA GHÉP
-- ============================================================

ALTER TABLE "districts"
ADD CONSTRAINT "districts_code_province_code_key"
UNIQUE (
  "code",
  "province_code"
);

ALTER TABLE "rooms"
ADD CONSTRAINT "rooms_id_hotel_id_room_type_id_key"
UNIQUE (
  "id",
  "hotel_id",
  "room_type_id"
);

ALTER TABLE "bookings"
ADD CONSTRAINT "bookings_id_hotel_id_key"
UNIQUE (
  "id",
  "hotel_id"
);

ALTER TABLE "bookings"
ADD CONSTRAINT "bookings_id_user_id_hotel_id_key"
UNIQUE (
  "id",
  "user_id",
  "hotel_id"
);

ALTER TABLE "recommendations"
ADD CONSTRAINT
  "recommendations_user_id_model_version_rank_key"
UNIQUE (
  "user_id",
  "model_version",
  "rank"
);

-- ============================================================
-- SỬA QUAN HỆ HOTEL - DISTRICT
-- ============================================================

ALTER TABLE "hotels"
DROP CONSTRAINT IF EXISTS "hotels_district_code_fkey";

ALTER TABLE "hotels"
ADD CONSTRAINT
  "hotels_district_code_province_code_fkey"
FOREIGN KEY (
  "district_code",
  "province_code"
)
REFERENCES "districts" (
  "code",
  "province_code"
)
ON DELETE RESTRICT
ON UPDATE CASCADE;

-- ============================================================
-- TẠO BẢNG BOOKING_DETAILS
-- ============================================================

CREATE TABLE "booking_details" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),

  "booking_id" UUID NOT NULL,
  "hotel_id" UUID NOT NULL,
  "room_id" UUID NOT NULL,
  "room_type_id" UUID NOT NULL,

  "adults" SMALLINT NOT NULL DEFAULT 1,
  "children" SMALLINT NOT NULL DEFAULT 0,

  "price_per_night" DECIMAL(15, 2) NOT NULL,
  "subtotal" DECIMAL(15, 2) NOT NULL,

  "created_at" TIMESTAMPTZ(6)
    NOT NULL DEFAULT CURRENT_TIMESTAMP,

  "updated_at" TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "booking_details_pkey"
    PRIMARY KEY ("id"),

  CONSTRAINT "booking_details_booking_id_room_id_key"
    UNIQUE (
      "booking_id",
      "room_id"
    ),

  CONSTRAINT "booking_details_booking_id_hotel_id_fkey"
    FOREIGN KEY (
      "booking_id",
      "hotel_id"
    )
    REFERENCES "bookings" (
      "id",
      "hotel_id"
    )
    ON DELETE CASCADE
    ON UPDATE CASCADE,

  CONSTRAINT
    "booking_details_room_id_hotel_id_room_type_id_fkey"
    FOREIGN KEY (
      "room_id",
      "hotel_id",
      "room_type_id"
    )
    REFERENCES "rooms" (
      "id",
      "hotel_id",
      "room_type_id"
    )
    ON DELETE RESTRICT
    ON UPDATE CASCADE
);

CREATE INDEX "booking_details_booking_id_idx"
ON "booking_details" ("booking_id");

CREATE INDEX "booking_details_room_id_idx"
ON "booking_details" ("room_id");

CREATE INDEX "booking_details_room_type_id_idx"
ON "booking_details" ("room_type_id");

-- ============================================================
-- CHUYỂN DỮ LIỆU BOOKING CŨ
-- ============================================================

-- Mỗi booking cũ chỉ có một room_id.
-- Do đó mỗi booking cũ sẽ tạo một booking_detail.

INSERT INTO "booking_details" (
  "booking_id",
  "hotel_id",
  "room_id",
  "room_type_id",
  "adults",
  "children",
  "price_per_night",
  "subtotal",
  "created_at",
  "updated_at"
)
SELECT
  b."id",
  b."hotel_id",
  b."room_id",
  r."room_type_id",
  b."adults",
  b."children",
  b."price_per_night",
  b."subtotal",
  b."created_at",
  b."updated_at"
FROM "bookings" b
JOIN "rooms" r
  ON r."id" = b."room_id";

-- ============================================================
-- KIỂM TRA SỐ LƯỢNG DỮ LIỆU
-- ============================================================

DO $$
DECLARE
  booking_count BIGINT;
  detail_count BIGINT;
BEGIN
  SELECT COUNT(*)
  INTO booking_count
  FROM "bookings";

  SELECT COUNT(*)
  INTO detail_count
  FROM "booking_details";

  IF booking_count <> detail_count THEN
    RAISE EXCEPTION
      'Migration stopped: expected % booking detail rows but created %',
      booking_count,
      detail_count;
  END IF;
END;
$$;

-- ============================================================
-- XÓA KHÓA NGOẠI CŨ CỦA BOOKINGS.ROOM_ID
-- ============================================================

-- Tự tìm tên khóa ngoại để không phụ thuộc vào tên Prisma sinh ra.

DO $$
DECLARE
  fk_name TEXT;
BEGIN
  FOR fk_name IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_attribute a
      ON a.attrelid = c.conrelid
     AND a.attnum = ANY(c.conkey)
    WHERE c.conrelid = 'bookings'::regclass
      AND c.contype = 'f'
      AND a.attname = 'room_id'
  LOOP
    EXECUTE format(
      'ALTER TABLE "bookings" DROP CONSTRAINT %I',
      fk_name
    );
  END LOOP;
END;
$$;

DROP INDEX IF EXISTS
  "bookings_room_id_check_in_check_out_idx";

-- Constraint cũ có sử dụng price_per_night.
ALTER TABLE "bookings"
DROP CONSTRAINT IF EXISTS "bookings_valid_amounts";

-- ============================================================
-- XÓA CỘT CŨ KHỎI BOOKINGS
-- ============================================================

ALTER TABLE "bookings"
DROP COLUMN "room_id",
DROP COLUMN "price_per_night";

-- Booking liên kết trực tiếp với Hotel.
ALTER TABLE "bookings"
ADD CONSTRAINT "bookings_hotel_id_fkey"
FOREIGN KEY ("hotel_id")
REFERENCES "hotels" ("id")
ON DELETE RESTRICT
ON UPDATE CASCADE;

-- Khóa ghép cũ không còn được sử dụng.
ALTER TABLE "rooms"
DROP CONSTRAINT IF EXISTS "rooms_id_hotel_id_key";

-- ============================================================
-- SỬA QUAN HỆ REVIEW
-- ============================================================

-- Một booking nhiều hạng phòng nên room_type_id trong review
-- được phép để trống.
ALTER TABLE "reviews"
ALTER COLUMN "room_type_id" DROP NOT NULL;

ALTER TABLE "reviews"
DROP CONSTRAINT IF EXISTS "reviews_booking_id_fkey";

ALTER TABLE "reviews"
ADD CONSTRAINT
  "reviews_booking_id_user_id_hotel_id_fkey"
FOREIGN KEY (
  "booking_id",
  "user_id",
  "hotel_id"
)
REFERENCES "bookings" (
  "id",
  "user_id",
  "hotel_id"
)
ON DELETE RESTRICT
ON UPDATE CASCADE;

ALTER TABLE "reviews"
DROP CONSTRAINT IF EXISTS "reviews_room_type_id_fkey";

ALTER TABLE "reviews"
ADD CONSTRAINT
  "reviews_room_type_id_hotel_id_fkey"
FOREIGN KEY (
  "room_type_id",
  "hotel_id"
)
REFERENCES "room_types" (
  "id",
  "hotel_id"
)
ON DELETE RESTRICT
ON UPDATE CASCADE;

ALTER TABLE "reviews"
ADD CONSTRAINT
  "reviews_booking_id_user_id_hotel_id_key"
UNIQUE (
  "booking_id",
  "user_id",
  "hotel_id"
);

-- ============================================================
-- THÊM HOTEL VÀO CHAT CONVERSATION
-- ============================================================

ALTER TABLE "chat_conversations"
ADD COLUMN "hotel_id" UUID;

ALTER TABLE "chat_conversations"
ADD CONSTRAINT "chat_conversations_hotel_id_fkey"
FOREIGN KEY ("hotel_id")
REFERENCES "hotels" ("id")
ON DELETE SET NULL
ON UPDATE CASCADE;

CREATE INDEX
  "chat_conversations_hotel_id_status_updated_at_idx"
ON "chat_conversations" (
  "hotel_id",
  "status",
  "updated_at"
);

COMMIT;