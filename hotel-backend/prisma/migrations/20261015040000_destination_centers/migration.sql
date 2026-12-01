ALTER TABLE "provinces"
  ADD COLUMN "center_name" VARCHAR(180),
  ADD COLUMN "center_latitude" DECIMAL(10,7),
  ADD COLUMN "center_longitude" DECIMAL(10,7),
  ADD COLUMN "center_revision" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "provinces" ADD CONSTRAINT "provinces_center_complete"
  CHECK (
    ("center_name" IS NULL AND "center_latitude" IS NULL AND "center_longitude" IS NULL)
    OR (
      "center_name" IS NOT NULL AND length(btrim("center_name")) >= 2
      AND "center_latitude" IS NOT NULL AND "center_latitude" BETWEEN -90 AND 90
      AND "center_longitude" IS NOT NULL AND "center_longitude" BETWEEN -180 AND 180
    )
  );