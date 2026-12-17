-- Remove the retired employee-invitation workflow only.
-- Run via Prisma migrate deploy after backing up the database.
BEGIN;

-- Do not discard context data from any unrelated account actions.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "account_actions"
    WHERE "purpose" <> 'TEAM_INVITE' AND "context_id" IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Non-invitation account actions contain context_id; review before migration';
  END IF;
END $$;

DELETE FROM "account_actions" WHERE "purpose" = 'TEAM_INVITE';
ALTER TABLE "account_actions" DROP CONSTRAINT IF EXISTS "account_actions_valid";
ALTER TABLE "account_actions" ADD CONSTRAINT "account_actions_valid"
  CHECK (purpose IN ('RESET_PASSWORD','VERIFY_EMAIL')
    AND delivery_state IN ('PENDING','SENDING','SENT','PREVIEW','FAILED','CANCELLED','EXPIRED')
    AND attempts BETWEEN 0 AND 5 AND token_version >= 0
    AND token_hash ~ '^[a-f0-9]{64}$' AND expires_at > created_at);
ALTER TABLE "account_actions" DROP COLUMN "context_id";
-- No CASCADE: unexpected dependencies must cause the transaction to roll back.
DROP TABLE "team_invitations";
COMMIT;
