-- Apply before deploying the cookie-based API. Old drafts have no recovery credential.
ALTER TABLE "amala"."intake_sessions"
    ADD COLUMN IF NOT EXISTS "draftTokenHash" TEXT,
    ADD COLUMN IF NOT EXISTS "draftExpiresAt" TIMESTAMP(3);
