BEGIN;

DROP INDEX public.hotel_products_hotel_id_code_key;

ALTER TABLE public.hotel_products
  DROP COLUMN code;

COMMIT;