-- CreateEnum
CREATE TYPE "support_category" AS ENUM ('GENERAL', 'ROOM_ISSUE', 'CLEANLINESS', 'SERVICE', 'PAYMENT', 'OTHER');

-- CreateEnum
CREATE TYPE "support_priority" AS ENUM ('NORMAL', 'HIGH', 'URGENT');

-- CreateEnum
CREATE TYPE "support_state" AS ENUM ('OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED');

-- AlterTable
ALTER TABLE "chat_conversations" ADD COLUMN     "booking_id" UUID,
ADD COLUMN     "resolved_at" TIMESTAMPTZ(6),
ADD COLUMN     "revision" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "subject" VARCHAR(180),
ADD COLUMN     "support_category" "support_category",
ADD COLUMN     "support_priority" "support_priority",
ADD COLUMN     "support_state" "support_state";

-- AlterTable
ALTER TABLE "chat_messages" ADD COLUMN     "sequence" INTEGER;

-- CreateIndex
CREATE INDEX "chat_conversations_hotel_id_support_state_support_priority__idx" ON "chat_conversations"("hotel_id", "support_state", "support_priority", "updated_at");

-- CreateIndex
CREATE INDEX "chat_conversations_booking_id_support_category_support_stat_idx" ON "chat_conversations"("booking_id", "support_category", "support_state");

-- CreateIndex
CREATE UNIQUE INDEX "chat_messages_conversation_id_sequence_key" ON "chat_messages"("conversation_id", "sequence");

-- AddForeignKey
ALTER TABLE "chat_conversations" ADD CONSTRAINT "chat_conversations_booking_id_user_id_hotel_id_fkey" FOREIGN KEY ("booking_id", "user_id", "hotel_id") REFERENCES "bookings"("id", "user_id", "hotel_id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Các hội thoại cũ không có support_state tiếp tục giữ nguyên.
ALTER TABLE chat_conversations
ADD CONSTRAINT support_thread_shape CHECK (
  support_state IS NULL OR (
    booking_id IS NOT NULL AND hotel_id IS NOT NULL AND subject IS NOT NULL
    AND char_length(btrim(subject)) BETWEEN 5 AND 180
    AND support_category IS NOT NULL AND support_priority IS NOT NULL AND revision >= 1
    AND ((support_state = 'CLOSED' AND status = 'CLOSED' AND closed_at IS NOT NULL)
      OR (support_state <> 'CLOSED' AND status = 'ACTIVE' AND closed_at IS NULL))
    AND (support_state <> 'RESOLVED' OR resolved_at IS NOT NULL)
  )
),
ADD CONSTRAINT support_revision_nonnegative CHECK (revision >= 0);

ALTER TABLE chat_messages
ADD CONSTRAINT support_message_sequence CHECK (sequence IS NULL OR sequence > 0);

CREATE UNIQUE INDEX support_one_active_category
ON chat_conversations (booking_id, support_category)
WHERE support_state IN ('OPEN', 'IN_PROGRESS');