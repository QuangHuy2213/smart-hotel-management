-- Move room representatives and occupants to booking_details.
-- Keep booking ownership, billing and aggregate amounts unchanged.
BEGIN;

LOCK TABLE
  public.bookings,
  public.booking_details
IN SHARE ROW EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.bookings b
    WHERE NOT EXISTS (
      SELECT 1
      FROM public.booking_details d
      WHERE d.booking_id = b.id
    )
  ) THEN
    RAISE EXCEPTION
      'Cannot migrate: a booking has no booking_details.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.bookings b
    WHERE jsonb_typeof(b.guest_profiles) <> 'array'
  ) THEN
    RAISE EXCEPTION
      'Cannot migrate: guest_profiles must be a JSON array.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.bookings b
    WHERE jsonb_array_length(b.guest_profiles) > (
      SELECT coalesce(sum(d.adults + d.children), 0)
      FROM public.booking_details d
      WHERE d.booking_id = b.id
    )
  ) THEN
    RAISE EXCEPTION
      'Cannot migrate: guest count exceeds room capacity.';
  END IF;
END $$;

ALTER TABLE public.booking_details
  ADD COLUMN guest_name varchar(120),
  ADD COLUMN guest_email varchar(255),
  ADD COLUMN guest_phone varchar(20),
  ADD COLUMN special_request text,
  ADD COLUMN guest_profiles jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN is_primary_contact boolean NOT NULL DEFAULT false,
  ADD COLUMN guest_profiles_need_review boolean NOT NULL DEFAULT false;

WITH allocated AS (
  SELECT
    d.id,
    b.guest_name,
    b.guest_email,
    b.guest_phone,
    b.special_request,
    b.guest_profiles,

    row_number() OVER (
      PARTITION BY d.booking_id
      ORDER BY d.created_at, d.id
    ) AS position,

    count(*) OVER (
      PARTITION BY d.booking_id
    ) AS room_count,

    coalesce(
      sum(d.adults + d.children) OVER (
        PARTITION BY d.booking_id
        ORDER BY d.created_at, d.id
        ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
      ),
      0
    ) AS first_guest,

    d.adults + d.children AS capacity

  FROM public.booking_details d
  JOIN public.bookings b
    ON b.id = d.booking_id
)
UPDATE public.booking_details d
SET
  guest_name = a.guest_name,
  guest_email = a.guest_email,
  guest_phone = a.guest_phone,
  special_request = a.special_request,
  is_primary_contact = (a.position = 1),

  -- Shared old rosters need room allocation review.
  guest_profiles_need_review = (
    a.room_count > 1
    AND jsonb_array_length(a.guest_profiles) > 0
  ),

  guest_profiles = coalesce(
    (
      SELECT jsonb_agg(
        person.value ORDER BY person.ordinality
      )
      FROM jsonb_array_elements(a.guest_profiles)
        WITH ORDINALITY AS person(value, ordinality)
      WHERE person.ordinality > a.first_guest
        AND person.ordinality <= a.first_guest + a.capacity
    ),
    '[]'::jsonb
  )

FROM allocated a
WHERE a.id = d.id;

-- Flush deferred constraint triggers before altering either table.
SET CONSTRAINTS ALL IMMEDIATE;

ALTER TABLE public.booking_details
  ALTER COLUMN guest_name SET NOT NULL,
  ALTER COLUMN guest_email SET NOT NULL,
  ALTER COLUMN guest_phone SET NOT NULL;

CREATE UNIQUE INDEX booking_details_one_primary_contact
  ON public.booking_details(booking_id)
  WHERE is_primary_contact = true;

CREATE INDEX booking_details_booking_id_is_primary_contact_idx
  ON public.booking_details(booking_id, is_primary_contact);

ALTER TABLE public.bookings
  DROP COLUMN guest_name,
  DROP COLUMN guest_email,
  DROP COLUMN guest_phone,
  DROP COLUMN special_request,
  DROP COLUMN guest_profiles;

COMMIT;