CREATE TYPE "room_task_kind" AS ENUM ('CLEANING', 'MAINTENANCE');
CREATE TYPE "room_task_status" AS ENUM ('OPEN', 'IN_PROGRESS', 'REVIEW', 'COMPLETED', 'CANCELLED');
CREATE TYPE "room_task_priority" AS ENUM ('LOW', 'NORMAL', 'HIGH', 'URGENT');

CREATE TABLE "room_tasks" (
  "id" UUID NOT NULL,
  "hotel_id" UUID NOT NULL,
  "room_id" UUID NOT NULL,
  "kind" "room_task_kind" NOT NULL,
  "status" "room_task_status" NOT NULL DEFAULT 'OPEN',
  "priority" "room_task_priority" NOT NULL DEFAULT 'NORMAL',
  "title" VARCHAR(180) NOT NULL,
  "description" VARCHAR(2000) NOT NULL DEFAULT '',
  "blocks_room" BOOLEAN NOT NULL DEFAULT true,
  "checklist" JSONB NOT NULL DEFAULT '[]',
  "source_key" VARCHAR(150),
  "created_by_id" UUID NOT NULL,
  "assignee_id" UUID,
  "completed_by_id" UUID,
  "due_at" TIMESTAMPTZ(6),
  "started_at" TIMESTAMPTZ(6),
  "submitted_at" TIMESTAMPTZ(6),
  "completed_at" TIMESTAMPTZ(6),
  "revision" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "room_tasks_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "room_tasks_title_check" CHECK (length(btrim("title")) >= 2),
  CONSTRAINT "room_tasks_revision_check" CHECK ("revision" >= 0),
  CONSTRAINT "room_tasks_room_id_hotel_id_fkey" FOREIGN KEY ("room_id", "hotel_id")
    REFERENCES "rooms"("id", "hotel_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "room_tasks_created_by_id_fkey" FOREIGN KEY ("created_by_id")
    REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "room_tasks_assignee_id_fkey" FOREIGN KEY ("assignee_id")
    REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "room_tasks_completed_by_id_fkey" FOREIGN KEY ("completed_by_id")
    REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "room_tasks_source_key_key" ON "room_tasks"("source_key");
CREATE INDEX "room_tasks_hotel_id_status_due_at_idx" ON "room_tasks"("hotel_id", "status", "due_at");
CREATE INDEX "room_tasks_assignee_id_status_idx" ON "room_tasks"("assignee_id", "status");
CREATE INDEX "room_tasks_room_id_kind_status_idx" ON "room_tasks"("room_id", "kind", "status");
-- Prisma không biểu diễn partial unique index; giữ index này trong migration.
CREATE UNIQUE INDEX "room_tasks_one_active_kind" ON "room_tasks"("room_id", "kind")
  WHERE "status" IN ('OPEN', 'IN_PROGRESS', 'REVIEW');