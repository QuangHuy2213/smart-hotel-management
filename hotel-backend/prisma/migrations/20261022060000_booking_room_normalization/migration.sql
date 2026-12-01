-- Apply after 20261022030000_booking_detail_guests.
-- Booking stores order ownership and settled financial terms.
-- Every room stores its own stay, occupants and room subtotal.
BEGIN;
SET LOCAL lock_timeout = '15s';
SET LOCAL statement_timeout = '120s';

LOCK TABLE public.bookings, public.booking_details
  IN ACCESS EXCLUSIVE MODE;
SET CONSTRAINTS ALL IMMEDIATE;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.bookings b
    WHERE NOT EXISTS (
      SELECT 1 FROM public.booking_details d WHERE d.booking_id = b.id
    )
  ) THEN
    RAISE EXCEPTION 'A booking has no room details; repair it first.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.bookings b
    JOIN LATERAL (
      SELECT SUM(d.subtotal) AS amount,
        SUM(d.adults) AS adults, SUM(d.children) AS children
      FROM public.booking_details d WHERE d.booking_id = b.id
    ) t ON true
    WHERE b.subtotal IS DISTINCT FROM t.amount
      OR b.adults IS DISTINCT FROM t.adults
      OR b.children IS DISTINCT FROM t.children
      OR b.total_amount <> t.amount - b.discount_amount + b.tax_amount
  ) THEN
    RAISE EXCEPTION 'Booking totals differ from rooms; repair them first.';
  END IF;
END $$;

-- Replace the old functions that read stay dates/totals from Booking.
DROP TRIGGER IF EXISTS booking_details_validate_before_write
  ON public.booking_details;
DROP TRIGGER IF EXISTS booking_details_prevent_overlap
  ON public.booking_details;
DROP TRIGGER IF EXISTS bookings_prevent_overlap_on_header_change
  ON public.bookings;
DROP TRIGGER IF EXISTS booking_details_totals_consistent
  ON public.booking_details;
DROP TRIGGER IF EXISTS bookings_totals_consistent ON public.bookings;

ALTER TABLE public.booking_details
  ADD COLUMN check_in date,
  ADD COLUMN check_out date,
  ADD COLUMN arrival_at timestamptz(6),
  ADD COLUMN departure_at timestamptz(6),
  ADD COLUMN pricing_unit public.stay_pricing_unit NOT NULL DEFAULT 'NIGHT',
  ADD COLUMN billed_units integer,
  ADD COLUMN nights smallint;

UPDATE public.booking_details d SET
  check_in = b.check_in,
  check_out = b.check_out,
  arrival_at = b.arrival_at,
  departure_at = b.departure_at,
  pricing_unit = b.pricing_unit,
  billed_units = b.billed_units,
  nights = b.nights
FROM public.bookings b WHERE b.id = d.booking_id;

SET CONSTRAINTS ALL IMMEDIATE;

ALTER TABLE public.booking_details
  ALTER COLUMN check_in SET NOT NULL,
  ALTER COLUMN check_out SET NOT NULL,
  ALTER COLUMN nights SET NOT NULL;

-- Rebuild room links without duplicating the hotel's ID on a detail.
ALTER TABLE public.booking_charges
  DROP CONSTRAINT booking_charges_detail_id_booking_id_hotel_id_fkey;
ALTER TABLE public.booking_details
  DROP CONSTRAINT booking_details_booking_id_hotel_id_fkey,
  DROP CONSTRAINT booking_details_room_id_hotel_id_room_type_id_fkey;
ALTER TABLE public.booking_details
  DROP CONSTRAINT IF EXISTS booking_details_id_booking_id_hotel_id_key;
DROP INDEX IF EXISTS public.booking_details_id_booking_id_hotel_id_key;
ALTER TABLE public.booking_details DROP COLUMN hotel_id;

CREATE UNIQUE INDEX booking_details_id_booking_id_key
  ON public.booking_details(id, booking_id);
CREATE UNIQUE INDEX rooms_id_room_type_id_key
  ON public.rooms(id, room_type_id);
ALTER TABLE public.booking_details
  ADD CONSTRAINT booking_details_booking_id_fkey
    FOREIGN KEY (booking_id) REFERENCES public.bookings(id)
    ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT booking_details_room_id_room_type_id_fkey
    FOREIGN KEY (room_id, room_type_id)
    REFERENCES public.rooms(id, room_type_id)
    ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE public.booking_charges
  ADD CONSTRAINT booking_charges_detail_id_booking_id_fkey
    FOREIGN KEY (detail_id, booking_id)
    REFERENCES public.booking_details(id, booking_id)
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE public.bookings
  DROP CONSTRAINT IF EXISTS bookings_valid_date_range,
  DROP CONSTRAINT IF EXISTS bookings_valid_guests,
  DROP CONSTRAINT IF EXISTS bookings_valid_amounts,
  DROP COLUMN check_in,
  DROP COLUMN check_out,
  DROP COLUMN arrival_at,
  DROP COLUMN departure_at,
  DROP COLUMN pricing_unit,
  DROP COLUMN billed_units,
  DROP COLUMN nights,
  DROP COLUMN adults,
  DROP COLUMN children,
  DROP COLUMN subtotal;

CREATE INDEX bookings_hotel_id_status_created_at_idx
  ON public.bookings(hotel_id, status, created_at);
CREATE INDEX booking_details_room_id_check_in_check_out_idx
  ON public.booking_details(room_id, check_in, check_out);
CREATE INDEX booking_details_room_id_arrival_at_departure_at_idx
  ON public.booking_details(room_id, arrival_at, departure_at);

ALTER TABLE public.booking_details
  ADD CONSTRAINT booking_details_valid_stay CHECK (
    check_out > check_in AND nights = check_out - check_in
    AND nights >= 1
    AND (billed_units IS NULL OR billed_units >= 1)
    AND (
      (arrival_at IS NULL AND departure_at IS NULL)
      OR (
        arrival_at IS NOT NULL AND departure_at IS NOT NULL
        AND departure_at > arrival_at
      )
    )
  );
ALTER TABLE public.bookings
  ADD CONSTRAINT bookings_valid_amounts CHECK (
    discount_amount >= 0 AND tax_amount >= 0 AND total_amount >= 0
  );

-- Match the room to the hotel of its parent booking.
CREATE OR REPLACE FUNCTION public.validate_booking_detail()
RETURNS trigger LANGUAGE plpgsql
SET search_path = public, pg_temp AS $$
DECLARE
  maximum_adults smallint;
  maximum_children smallint;
BEGIN
  IF TG_OP = 'UPDATE'
    AND NEW.booking_id IS DISTINCT FROM OLD.booking_id THEN
    RAISE EXCEPTION 'A room detail cannot move to another booking'
      USING ERRCODE = '23514';
  END IF;
  SELECT rt.max_adults, rt.max_children
    INTO maximum_adults, maximum_children
  FROM public.rooms r
  JOIN public.room_types rt ON rt.id = r.room_type_id
  WHERE r.id = NEW.room_id
    AND r.hotel_id = (
      SELECT hotel_id FROM public.bookings WHERE id = NEW.booking_id
    )
    AND r.room_type_id = NEW.room_type_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Room, hotel or room type does not match'
      USING ERRCODE = '23503';
  END IF;
  IF NEW.adults < 1 OR NEW.children < 0
    OR NEW.adults > maximum_adults
    OR NEW.children > maximum_children THEN
    RAISE EXCEPTION 'Guest count exceeds room capacity'
      USING ERRCODE = '23514';
  END IF;
  IF NEW.price_per_night < 0 OR NEW.subtotal < 0 THEN
    RAISE EXCEPTION 'Room prices cannot be negative'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER booking_details_validate_before_write
BEFORE INSERT OR UPDATE OF booking_id, room_id, room_type_id,
  adults, children, price_per_night, subtotal
ON public.booking_details FOR EACH ROW
EXECUTE FUNCTION public.validate_booking_detail();

-- Keep one immutable financial agreement for the complete order.
-- Room subtotals remain the sole source for the amount before discount.
CREATE OR REPLACE FUNCTION public.validate_booking_totals()
RETURNS trigger LANGUAGE plpgsql
SET search_path = public, pg_temp AS $$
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
  SELECT * INTO header FROM public.bookings WHERE id = target_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT COUNT(*), COALESCE(SUM(subtotal), 0)
    INTO room_count, room_amount
  FROM public.booking_details WHERE booking_id = target_id;
  IF room_count = 0 OR header.discount_amount > room_amount
    OR header.total_amount <>
      room_amount - header.discount_amount + header.tax_amount THEN
    RAISE EXCEPTION 'Booking % has inconsistent room totals', target_id
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER booking_details_totals_consistent
AFTER INSERT OR UPDATE OR DELETE ON public.booking_details
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
EXECUTE FUNCTION public.validate_booking_totals();

CREATE CONSTRAINT TRIGGER bookings_totals_consistent
AFTER INSERT OR UPDATE ON public.bookings
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
EXECUTE FUNCTION public.validate_booking_totals();

CREATE OR REPLACE FUNCTION public.assert_booking_room_available(
  candidate public.booking_details,
  parent_status public.booking_status,
  hold_until timestamptz
) RETURNS void LANGUAGE plpgsql
SET search_path = public, pg_temp AS $$
DECLARE
  candidate_start timestamptz;
  candidate_end timestamptz;
  check_in_time time;
  check_out_time time;
BEGIN
  IF parent_status NOT IN ('PENDING_PAYMENT', 'CONFIRMED', 'CHECKED_IN')
    OR (
      parent_status = 'PENDING_PAYMENT'
      AND hold_until IS NOT NULL AND hold_until <= CURRENT_TIMESTAMP
    ) THEN RETURN; END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended(candidate.room_id::text, 0)
  );
  SELECT h.check_in_time, h.check_out_time
    INTO check_in_time, check_out_time
  FROM public.hotels h
  JOIN public.bookings b ON b.hotel_id = h.id
  WHERE b.id = candidate.booking_id;
  candidate_start := COALESCE(candidate.arrival_at,
    (candidate.check_in + check_in_time)
      AT TIME ZONE 'Asia/Ho_Chi_Minh');
  candidate_end := COALESCE(candidate.departure_at,
    (candidate.check_out + check_out_time)
      AT TIME ZONE 'Asia/Ho_Chi_Minh');

  IF EXISTS (
    SELECT 1
    FROM public.booking_details other
    JOIN public.bookings b ON b.id = other.booking_id
    JOIN public.hotels h ON h.id = b.hotel_id
    CROSS JOIN LATERAL (
      SELECT
        COALESCE(other.arrival_at,
          (other.check_in + h.check_in_time)
            AT TIME ZONE 'Asia/Ho_Chi_Minh') AS starts_at,
        COALESCE(other.departure_at,
          (other.check_out + h.check_out_time)
            AT TIME ZONE 'Asia/Ho_Chi_Minh') AS ends_at
    ) span
    WHERE other.room_id = candidate.room_id
      AND other.id IS DISTINCT FROM candidate.id
      AND (
        b.status IN ('CONFIRMED', 'CHECKED_IN')
        OR (
          b.status = 'PENDING_PAYMENT'
          AND (b.hold_expires_at IS NULL
            OR b.hold_expires_at > CURRENT_TIMESTAMP)
        )
      )
      AND span.starts_at < candidate_end
      AND (
        span.ends_at > candidate_start
        OR (b.status = 'CHECKED_IN'
          AND span.ends_at <= CURRENT_TIMESTAMP)
      )
  ) THEN
    RAISE EXCEPTION 'Room % is already reserved', candidate.room_id
      USING ERRCODE = '23P01';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.prevent_booking_detail_overlap()
RETURNS trigger LANGUAGE plpgsql
SET search_path = public, pg_temp AS $$
DECLARE
  parent_status public.booking_status;
  hold_until timestamptz;
BEGIN
  SELECT status, hold_expires_at INTO parent_status, hold_until
  FROM public.bookings WHERE id = NEW.booking_id;
  PERFORM public.assert_booking_room_available(
    NEW, parent_status, hold_until
  );
  RETURN NEW;
END $$;

CREATE TRIGGER booking_details_prevent_overlap
BEFORE INSERT OR UPDATE OF booking_id, room_id, check_in, check_out,
  arrival_at, departure_at ON public.booking_details
FOR EACH ROW EXECUTE FUNCTION public.prevent_booking_detail_overlap();

CREATE OR REPLACE FUNCTION public.prevent_booking_header_overlap()
RETURNS trigger LANGUAGE plpgsql
SET search_path = public, pg_temp AS $$
DECLARE
  selected_room public.booking_details%ROWTYPE;
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.booking_details d
    JOIN public.rooms r ON r.id = d.room_id
    WHERE d.booking_id = NEW.id AND r.hotel_id <> NEW.hotel_id
  ) THEN
    RAISE EXCEPTION 'A booking cannot contain rooms from another hotel'
      USING ERRCODE = '23514';
  END IF;
  FOR selected_room IN
    SELECT * FROM public.booking_details
    WHERE booking_id = NEW.id ORDER BY room_id
  LOOP
    PERFORM public.assert_booking_room_available(
      selected_room, NEW.status, NEW.hold_expires_at
    );
  END LOOP;
  RETURN NEW;
END $$;

CREATE TRIGGER bookings_prevent_overlap_on_header_change
BEFORE UPDATE OF hotel_id, status, hold_expires_at ON public.bookings
FOR EACH ROW EXECUTE FUNCTION public.prevent_booking_header_overlap();

-- A room with historical bookings keeps its hotel and room type.
CREATE OR REPLACE FUNCTION public.keep_booked_room_scope()
RETURNS trigger LANGUAGE plpgsql
SET search_path = public, pg_temp AS $$
BEGIN
  IF (
    NEW.hotel_id IS DISTINCT FROM OLD.hotel_id
    OR NEW.room_type_id IS DISTINCT FROM OLD.room_type_id
  ) AND EXISTS (
    SELECT 1 FROM public.booking_details WHERE room_id = OLD.id
  ) THEN
    RAISE EXCEPTION 'A booked room must keep its hotel and room type'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER rooms_keep_booking_scope
BEFORE UPDATE OF hotel_id, room_type_id ON public.rooms
FOR EACH ROW EXECUTE FUNCTION public.keep_booked_room_scope();

COMMIT;