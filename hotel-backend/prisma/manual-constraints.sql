-- Dùng với cấu trúc sau migration:
-- 20261022060000_booking_room_normalization
--
-- Booking giữ thông tin chung của đơn.
-- BookingDetail giữ thông tin từng phòng và kỳ lưu trú.

BEGIN;

SET CONSTRAINTS ALL IMMEDIATE;

/* =========================================================
   XÓA TRIGGER CŨ ĐỂ CẬP NHẬT
   ========================================================= */

DROP TRIGGER IF EXISTS
  booking_details_validate_before_write
ON public.booking_details;

DROP TRIGGER IF EXISTS
  booking_details_prevent_overlap
ON public.booking_details;

DROP TRIGGER IF EXISTS
  bookings_prevent_overlap_on_header_change
ON public.bookings;

DROP TRIGGER IF EXISTS
  booking_details_totals_consistent
ON public.booking_details;

DROP TRIGGER IF EXISTS
  bookings_totals_consistent
ON public.bookings;

DROP TRIGGER IF EXISTS
  rooms_keep_booking_scope
ON public.rooms;

/* =========================================================
   XÓA CHECK CONSTRAINT CŨ ĐỂ CẬP NHẬT
   ========================================================= */

ALTER TABLE public.bookings
DROP CONSTRAINT IF EXISTS bookings_valid_amounts;

ALTER TABLE public.booking_details
DROP CONSTRAINT IF EXISTS booking_details_valid_stay;

ALTER TABLE public.booking_details
DROP CONSTRAINT IF EXISTS
  booking_details_valid_guests_and_amounts;

ALTER TABLE public.payments
DROP CONSTRAINT IF EXISTS payments_positive_amount;

ALTER TABLE public.refunds
DROP CONSTRAINT IF EXISTS refunds_positive_amount;

ALTER TABLE public.reviews
DROP CONSTRAINT IF EXISTS reviews_rating_between_1_and_5;

ALTER TABLE public.reviews
DROP CONSTRAINT IF EXISTS reviews_sentiment_score_valid;

ALTER TABLE public.hotels
DROP CONSTRAINT IF EXISTS hotels_star_rating_between_0_and_5;

ALTER TABLE public.hotels
DROP CONSTRAINT IF EXISTS hotels_average_rating_between_0_and_5;

ALTER TABLE public.hotels
DROP CONSTRAINT IF EXISTS hotels_valid_coordinates;

ALTER TABLE public.room_types
DROP CONSTRAINT IF EXISTS room_types_valid_capacity_and_price;

ALTER TABLE public.recommendations
DROP CONSTRAINT IF EXISTS recommendations_valid_score_and_rank;

ALTER TABLE public.recommendations
DROP CONSTRAINT IF EXISTS recommendations_valid_rank;

ALTER TABLE public.outbox_events
DROP CONSTRAINT IF EXISTS outbox_events_non_negative_attempts;

ALTER TABLE public.user_interactions
DROP CONSTRAINT IF EXISTS interactions_have_a_target;

/* =========================================================
   THANH TOÁN VÀ HOÀN TIỀN
   ========================================================= */

ALTER TABLE public.payments
ADD CONSTRAINT payments_positive_amount
CHECK (amount > 0);

ALTER TABLE public.refunds
ADD CONSTRAINT refunds_positive_amount
CHECK (amount > 0);

/* =========================================================
   ĐÁNH GIÁ
   ========================================================= */

ALTER TABLE public.reviews
ADD CONSTRAINT reviews_rating_between_1_and_5
CHECK (rating BETWEEN 1 AND 5);

ALTER TABLE public.reviews
ADD CONSTRAINT reviews_sentiment_score_valid
CHECK (
  sentiment_score IS NULL
  OR sentiment_score BETWEEN -1 AND 1
);

/* =========================================================
   KHÁCH SẠN
   ========================================================= */

ALTER TABLE public.hotels
ADD CONSTRAINT hotels_star_rating_between_0_and_5
CHECK (star_rating BETWEEN 0 AND 5);

ALTER TABLE public.hotels
ADD CONSTRAINT hotels_average_rating_between_0_and_5
CHECK (average_rating BETWEEN 0 AND 5);

ALTER TABLE public.hotels
ADD CONSTRAINT hotels_valid_coordinates
CHECK (
  (
    latitude IS NULL
    AND longitude IS NULL
  )
  OR (
    latitude BETWEEN -90 AND 90
    AND longitude BETWEEN -180 AND 180
  )
);

/* =========================================================
   HẠNG PHÒNG
   ========================================================= */

ALTER TABLE public.room_types
ADD CONSTRAINT room_types_valid_capacity_and_price
CHECK (
  base_price >= 0
  AND max_adults >= 1
  AND max_children >= 0
  AND bed_count >= 1
  AND (
    area_sqm IS NULL
    OR area_sqm > 0
  )
);

/* =========================================================
   GỢI Ý CÁ NHÂN HÓA, OUTBOX VÀ TƯƠNG TÁC
   ========================================================= */

ALTER TABLE public.recommendations
ADD CONSTRAINT recommendations_valid_rank
CHECK (rank >= 1);

ALTER TABLE public.outbox_events
ADD CONSTRAINT outbox_events_non_negative_attempts
CHECK (attempts >= 0);

ALTER TABLE public.user_interactions
ADD CONSTRAINT interactions_have_a_target
CHECK (
  type = 'SEARCH'::public.interaction_type
  OR hotel_id IS NOT NULL
  OR room_type_id IS NOT NULL
);

/* =========================================================
   THÔNG TIN VÀ GIÁ CỦA TỪNG PHÒNG
   ========================================================= */

ALTER TABLE public.booking_details
ADD CONSTRAINT booking_details_valid_guests_and_amounts
CHECK (
  adults >= 1
  AND children >= 0
  AND price_per_night >= 0
  AND subtotal >= 0
);

ALTER TABLE public.booking_details
ADD CONSTRAINT booking_details_valid_stay
CHECK (
  check_out > check_in
  AND nights = check_out - check_in
  AND nights >= 1
  AND (
    billed_units IS NULL
    OR billed_units >= 1
  )
  AND (
    (
      arrival_at IS NULL
      AND departure_at IS NULL
    )
    OR (
      arrival_at IS NOT NULL
      AND departure_at IS NOT NULL
      AND departure_at > arrival_at
    )
  )
);

/* =========================================================
   SỐ TIỀN CHUNG CỦA ĐƠN
   ========================================================= */

ALTER TABLE public.bookings
ADD CONSTRAINT bookings_valid_amounts
CHECK (
  discount_amount >= 0
  AND tax_amount >= 0
  AND total_amount >= 0
);

/* =========================================================
   KIỂM TRA PHÒNG, KHÁCH SẠN VÀ SỨC CHỨA
   ========================================================= */

CREATE OR REPLACE FUNCTION public.validate_booking_detail()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  maximum_adults smallint;
  maximum_children smallint;
BEGIN
  IF TG_OP = 'UPDATE'
    AND NEW.booking_id IS DISTINCT FROM OLD.booking_id
  THEN
    RAISE EXCEPTION
      'A room detail cannot move to another booking'
      USING ERRCODE = '23514';
  END IF;

  SELECT
    rt.max_adults,
    rt.max_children
  INTO
    maximum_adults,
    maximum_children
  FROM public.rooms r
  JOIN public.room_types rt
    ON rt.id = r.room_type_id
  WHERE r.id = NEW.room_id
    AND r.hotel_id = (
      SELECT b.hotel_id
      FROM public.bookings b
      WHERE b.id = NEW.booking_id
    )
    AND r.room_type_id = NEW.room_type_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION
      'Room, hotel or room type does not match'
      USING ERRCODE = '23503';
  END IF;

  IF NEW.adults < 1
    OR NEW.children < 0
    OR NEW.adults > maximum_adults
    OR NEW.children > maximum_children
  THEN
    RAISE EXCEPTION
      'Guest count exceeds room capacity'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.price_per_night < 0
    OR NEW.subtotal < 0
  THEN
    RAISE EXCEPTION
      'Room prices cannot be negative'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER booking_details_validate_before_write
BEFORE INSERT OR UPDATE OF
  booking_id,
  room_id,
  room_type_id,
  adults,
  children,
  price_per_night,
  subtotal
ON public.booking_details
FOR EACH ROW
EXECUTE FUNCTION public.validate_booking_detail();

/* =========================================================
   KIỂM TRA TỔNG TIỀN ĐƠN
   ========================================================= */

-- Tổng trước giảm giá lấy từ các BookingDetail.
--
-- total_amount
--   = SUM(BookingDetail.subtotal)
--   - discount_amount
--   + tax_amount
--
-- Kiểm tra cuối transaction để cho phép tạo hoặc sửa
-- Booking và các BookingDetail trong cùng transaction.

CREATE OR REPLACE FUNCTION public.validate_booking_totals()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  target_id uuid;
  header public.bookings%ROWTYPE;
  room_amount numeric;
  room_count integer;
BEGIN
  IF TG_TABLE_NAME = 'bookings' THEN
    target_id := NEW.id;
  ELSIF TG_OP = 'DELETE' THEN
    target_id := OLD.booking_id;
  ELSE
    target_id := NEW.booking_id;
  END IF;

  SELECT *
  INTO header
  FROM public.bookings
  WHERE id = target_id;

  -- Booking đã bị xóa thì bỏ qua kiểm tra.
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT
    COUNT(*),
    COALESCE(SUM(subtotal), 0)
  INTO
    room_count,
    room_amount
  FROM public.booking_details
  WHERE booking_id = target_id;

  IF room_count = 0
    OR header.discount_amount > room_amount
    OR header.total_amount <>
      room_amount
      - header.discount_amount
      + header.tax_amount
  THEN
    RAISE EXCEPTION
      'Booking % has inconsistent room totals',
      target_id
      USING ERRCODE = '23514';
  END IF;

  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER booking_details_totals_consistent
AFTER INSERT OR UPDATE OR DELETE
ON public.booking_details
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION public.validate_booking_totals();

CREATE CONSTRAINT TRIGGER bookings_totals_consistent
AFTER INSERT OR UPDATE
ON public.bookings
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION public.validate_booking_totals();

/* =========================================================
   KIỂM TRA TRÙNG LỊCH CỦA MỘT PHÒNG
   ========================================================= */

CREATE OR REPLACE FUNCTION public.assert_booking_room_available(
  candidate public.booking_details,
  parent_status public.booking_status,
  hold_until timestamptz
)
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  candidate_start timestamptz;
  candidate_end timestamptz;

  check_in_time time;
  check_out_time time;
BEGIN
  -- Booking kết thúc/hủy không giữ phòng.
  -- Hold có thời hạn đã hết cũng không giữ phòng.
  IF parent_status NOT IN (
    'PENDING_PAYMENT',
    'CONFIRMED',
    'CHECKED_IN'
  )
  OR (
    parent_status = 'PENDING_PAYMENT'
    AND hold_until IS NOT NULL
    AND hold_until <= CURRENT_TIMESTAMP
  )
  THEN
    RETURN;
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended(
      candidate.room_id::text,
      0
    )
  );

  SELECT
    h.check_in_time,
    h.check_out_time
  INTO
    check_in_time,
    check_out_time
  FROM public.hotels h
  JOIN public.bookings b
    ON b.hotel_id = h.id
  WHERE b.id = candidate.booking_id;

  candidate_start := COALESCE(
    candidate.arrival_at,
    (
      candidate.check_in + check_in_time
    ) AT TIME ZONE 'Asia/Ho_Chi_Minh'
  );

  candidate_end := COALESCE(
    candidate.departure_at,
    (
      candidate.check_out + check_out_time
    ) AT TIME ZONE 'Asia/Ho_Chi_Minh'
  );

  IF EXISTS (
    SELECT 1
    FROM public.booking_details other
    JOIN public.bookings b
      ON b.id = other.booking_id
    JOIN public.hotels h
      ON h.id = b.hotel_id
    CROSS JOIN LATERAL (
      SELECT
        COALESCE(
          other.arrival_at,
          (
            other.check_in + h.check_in_time
          ) AT TIME ZONE 'Asia/Ho_Chi_Minh'
        ) AS starts_at,

        COALESCE(
          other.departure_at,
          (
            other.check_out + h.check_out_time
          ) AT TIME ZONE 'Asia/Ho_Chi_Minh'
        ) AS ends_at
    ) span
    WHERE other.room_id = candidate.room_id
      AND other.id IS DISTINCT FROM candidate.id
      AND (
        b.status IN (
          'CONFIRMED',
          'CHECKED_IN'
        )
        OR (
          b.status = 'PENDING_PAYMENT'
          AND (
            b.hold_expires_at IS NULL
            OR b.hold_expires_at > CURRENT_TIMESTAMP
          )
        )
      )
      AND span.starts_at < candidate_end
      AND (
        span.ends_at > candidate_start
        OR (
          b.status = 'CHECKED_IN'
          AND span.ends_at <= CURRENT_TIMESTAMP
        )
      )
  )
  THEN
    RAISE EXCEPTION
      'Room % is already reserved',
      candidate.room_id
      USING ERRCODE = '23P01';
  END IF;
END;
$$;

/* =========================================================
   KIỂM TRA TRÙNG KHI THÊM HOẶC SỬA DETAIL
   ========================================================= */

CREATE OR REPLACE FUNCTION
  public.prevent_booking_detail_overlap()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  parent_status public.booking_status;
  hold_until timestamptz;
BEGIN
  SELECT
    b.status,
    b.hold_expires_at
  INTO
    parent_status,
    hold_until
  FROM public.bookings b
  WHERE b.id = NEW.booking_id;

  PERFORM public.assert_booking_room_available(
    NEW,
    parent_status,
    hold_until
  );

  RETURN NEW;
END;
$$;

CREATE TRIGGER booking_details_prevent_overlap
BEFORE INSERT OR UPDATE OF
  booking_id,
  room_id,
  check_in,
  check_out,
  arrival_at,
  departure_at
ON public.booking_details
FOR EACH ROW
EXECUTE FUNCTION public.prevent_booking_detail_overlap();

/* =========================================================
   KIỂM TRA KHI ĐỔI TRẠNG THÁI HOẶC HOLD CỦA ĐƠN
   ========================================================= */

CREATE OR REPLACE FUNCTION
  public.prevent_booking_header_overlap()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  selected_room public.booking_details%ROWTYPE;
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.booking_details d
    JOIN public.rooms r
      ON r.id = d.room_id
    WHERE d.booking_id = NEW.id
      AND r.hotel_id <> NEW.hotel_id
  )
  THEN
    RAISE EXCEPTION
      'A booking cannot contain rooms from another hotel'
      USING ERRCODE = '23514';
  END IF;

  FOR selected_room IN
    SELECT *
    FROM public.booking_details
    WHERE booking_id = NEW.id
    ORDER BY room_id
  LOOP
    PERFORM public.assert_booking_room_available(
      selected_room,
      NEW.status,
      NEW.hold_expires_at
    );
  END LOOP;

  RETURN NEW;
END;
$$;

CREATE TRIGGER bookings_prevent_overlap_on_header_change
BEFORE UPDATE OF
  hotel_id,
  status,
  hold_expires_at
ON public.bookings
FOR EACH ROW
EXECUTE FUNCTION public.prevent_booking_header_overlap();

/* =========================================================
   GIỮ PHÒNG ĐÚNG KHÁCH SẠN VÀ HẠNG PHÒNG
   ========================================================= */

-- Phòng đã có lịch sử đặt không được chuyển sang
-- khách sạn hoặc hạng phòng khác.

CREATE OR REPLACE FUNCTION public.keep_booked_room_scope()
RETLANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF (
    NEW.hotel_id IS DISTINCT FROM OLD.hotel_id
    OR NEW.room_type_id IS DISTINCT FROM OLD.room_type_id
  )
  AND EXISTS (
    SELECT 1
    FROM public.booking_details
    WHERE room_id = OLD.id
  )
  THEN
    RAISE EXCEPTION
      'A booked room must keep its hotel and room type'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER rooms_keep_booking_scope
BEFORE UPDATE OF
  hotel_id,
  room_type_id
ON public.rooms
FOR EACH ROW
EXECUTE FUNCTION public.keep_booked_room_scope();

COMMIT;