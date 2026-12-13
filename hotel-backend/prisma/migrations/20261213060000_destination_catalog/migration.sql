BEGIN;
-- Add only an editorial catalog. No changes to hotel, booking or ML records.
CREATE TABLE "destinations" (
  "id" UUID NOT NULL,
  "slug" VARCHAR(180) NOT NULL,
  "name" VARCHAR(180) NOT NULL,
  "province_code" VARCHAR(20) NOT NULL,
  "district_code" VARCHAR(20),
  "category" VARCHAR(20) NOT NULL DEFAULT 'OTHER',
  "image_url" TEXT,
  "summary" VARCHAR(240) NOT NULL DEFAULT '',
  "description" TEXT NOT NULL DEFAULT '',
  "status" VARCHAR(20) NOT NULL DEFAULT 'HIDDEN',
  "featured" BOOLEAN NOT NULL DEFAULT false,
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "revision" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "destinations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "destinations_province_code_fkey" FOREIGN KEY ("province_code") REFERENCES "provinces"("code") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "destinations_district_code_province_code_fkey" FOREIGN KEY ("district_code", "province_code") REFERENCES "districts"("code", "province_code") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "destinations_status_check" CHECK ("status" IN ('ACTIVE','HIDDEN','ARCHIVED')),
  CONSTRAINT "destinations_category_check" CHECK ("category" IN ('BEACH','MOUNTAIN','CITY','HERITAGE','RESORT','OTHER')),
  CONSTRAINT "destinations_sort_order_check" CHECK ("sort_order" BETWEEN 0 AND 9999),
  CONSTRAINT "destinations_revision_check" CHECK ("revision" >= 0),
  CONSTRAINT "destinations_name_check" CHECK (length(btrim("name")) >= 2),
  CONSTRAINT "destinations_slug_check" CHECK ("slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$')
);
CREATE UNIQUE INDEX "destinations_slug_key" ON "destinations"("slug");
CREATE INDEX "destinations_status_featured_sort_order_idx" ON "destinations"("status", "featured", "sort_order");
CREATE INDEX "destinations_province_code_district_code_idx" ON "destinations"("province_code", "district_code");
-- Supabase clients cannot bypass NestJS admin guards. Backend uses its existing database role.
ALTER TABLE "destinations" ENABLE ROW LEVEL SECURITY;
-- Inherit every existing province (not every administrative district).
-- The old home used the first five provinces ranked by the following names,
-- with ties in the order of the existing locations API (name ascending).
-- Keep precisely that initial selection ACTIVE; other provinces are editable HIDDEN entries.
WITH normalized AS (
  SELECT code, name,
    lower(translate(normalize(name, NFC), 'àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđÀÁẢÃẠĂẰẮẲẴẶÂẦẤẨẪẬÈÉẺẼẸÊỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢÙÚỦŨỤƯỪỨỬỮỰỲÝỶỸỴĐ', 'aaaaaaaaaaaaaaaaaeeeeeeeeeeeiiiiiooooooooooooooooouuuuuuuuuuuyyyyydAAAAAAAAAAAAAAAAAEEEEEEEEEEEIIIIIOOOOOOOOOOOOOOOOOUUUUUUUUUUUYYYYYD')) AS plain,
    regexp_replace(name, '^(Tỉnh|Thành phố)[[:space:]]+', '', 'i') AS display_name
  FROM provinces
), ranked AS (
  SELECT *, CASE
    WHEN plain LIKE '%da nang%' THEN 1
    WHEN plain LIKE '%ho chi minh%' THEN 2
    WHEN plain LIKE '%ha noi%' THEN 3
    WHEN plain LIKE '%kien giang%' THEN 4
    WHEN plain LIKE '%lam dong%' THEN 5
    WHEN plain LIKE '%khanh hoa%' THEN 6 ELSE 7 END AS priority
  FROM normalized
), ordered AS (
  SELECT *, row_number() OVER (ORDER BY priority, name, code)::int AS position
  FROM ranked
), pictures AS (
  SELECT *, CASE
    WHEN plain LIKE '%da nang%' THEN 0
    WHEN plain LIKE '%ho chi minh%' THEN 1
    WHEN plain LIKE '%ha noi%' THEN 2
    WHEN plain LIKE '%kien giang%' OR plain LIKE '%phu quoc%' THEN 3
    WHEN plain LIKE '%lam dong%' OR plain LIKE '%da lat%' THEN 4
    ELSE (position - 1) % 5 END AS picture_index
  FROM ordered
)
INSERT INTO destinations (id, slug, name, province_code, image_url, status, featured, sort_order)
SELECT gen_random_uuid(),
       CASE WHEN code ~ '^[0-9]+$' THEN
         'tinh-' || coalesce(nullif(trim(both '-' from regexp_replace(plain, '[^a-z0-9]+', '-', 'g')), ''), 'dia-phuong') || '-' || code
       ELSE 'ma-' || encode(convert_to(code, 'UTF8'), 'hex') END,
       CASE WHEN length(btrim(display_name)) >= 2 THEN btrim(display_name) ELSE name END,
       code,
       CASE WHEN position <= 5 THEN (ARRAY[
         'https://lh3.googleusercontent.com/aida-public/AB6AXuCSWyC6d_7LFFVje1xd_MaVi63Kjq8ah92jAiX25lVt8O305EOebYt3usQpw9z1BM4AdBQg0VBL2O5vS49IdOC-FoG15UcMhJpmLvoAhC6UzfCulyl2k8_RFDlTZkL-YTT_HREYPhb_gsDdH9-CcfK0V_ks_x0x-Cj29OQ4JPFCbX3fBwzWESDwEUyebFqT4w4-fZo1uqsic303lPYiS9k_leUcWqZmM-zonekMaH84mWXvkIIxEqHf',
         'https://lh3.googleusercontent.com/aida-public/AB6AXuB9mFxBLcOJXAyQyLO2MP7bKnfMw_bXXRHLQfHo064_PM3wujKWU_YqAAylfW_SqA5ON_N9GQDiOWEp5Oev5N3Jdz8SpKIPYmbc2UrrGkqS5Q6GEeLVkkH58NE-yQlc8kErAhEp_c0vcgtzHl7DVgFB-1BifxKjLN0VkzH24J-RG9vdfEyoIffnOxquoa_61dNrU3RZbK61CyAUNDFDefyaCkHzU6gqQMl7HsiCi0-6XPf2pSP0F-_Y',
         'https://lh3.googleusercontent.com/aida-public/AB6AXuBZqLsXwIs-a_ioO-MiESPbqTWYCCCuuegdsC1Z6tnUArjxogLxRf25gUVM0TM9piIKKAY9LKnD1IjJ_RhE0ldsCYLVlE9WprwmYWMtbGDx3gOu7Fv753JXLrfI9bpE8n8qiFfyrz8qNEMK6wWHi4zEWQcDRcMUngKcvC_7_RjLeJS4y0LUGuUgQ_T5NpPK7LvtjEewcIwAt4sN70RHrTvnxFnKPpqXa-AVTLMrUeiYpuhoE33hIHgc',
         'https://lh3.googleusercontent.com/aida-public/AB6AXuBCF5hJb2DuAjZwepZxc5rA7qqP7YaWPH-j_QzLwvD1PiAShULdQYIeK4MH1-1xS27I4Dp2J75FxT8C8-OVG2HzG514PcNp0eH7W6dEj86ukRzo4n1y8_oIanqAfoDH2-w7bnfd5mHBGtl5lfQGKT3uuRlrNEh8RzQnqXAXVwbElOgdkwPfIdzZjFsi0OTMyIB7VZaAwiahC8UEWLL2BMpau40_nk9VcO36_cRjSSAKyh8z4eDiGLPw',
         'https://lh3.googleusercontent.com/aida-public/AB6AXuDNB-JSIPh0aLxxWaZhMTNlV6kUCEL0C6AMIycEK0d3iUwKD3MuhjKEc1n2LTAZSJrZLnPoBM8amX3nI3ba0wXopwO8QElQbTq5Y5whpFawBtLmcVU9UfbkClpMym1hi87lxgRZ5eHKNxP9ehNBkxqf3trNO37ETI4hfPfbyX52cnMb7xrSlqUaELAOgqzVMcCMDPL8mITTFEWztkUDDmzW-2B6nUWkNhzhRS6ECFMSBb71TP2Mx97x'
       ]::text[])[picture_index + 1] ELSE NULL END,
       CASE WHEN position <= 5 THEN 'ACTIVE' ELSE 'HIDDEN' END,
       position <= 5,
       least(position, 9999)
FROM pictures;

-- Fail the transaction rather than silently leaving any old province unrepresented.
DO $$
BEGIN
  IF (SELECT count(*) FROM destinations) <> (SELECT count(*) FROM provinces)
     OR EXISTS (SELECT 1 FROM provinces p WHERE NOT EXISTS (
       SELECT 1 FROM destinations d WHERE d.province_code = p.code AND d.district_code IS NULL
     )) THEN
    RAISE EXCEPTION 'Destination migration: incomplete province inheritance';
  END IF;
  IF (SELECT count(*) FROM destinations WHERE status = 'ACTIVE' AND featured) <> least(5, (SELECT count(*) FROM provinces)) THEN
    RAISE EXCEPTION 'Destination migration: incorrect initial home selection';
  END IF;
END $$;

COMMIT;
