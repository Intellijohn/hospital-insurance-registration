-- The MEDISEP ID a session was last told is eligible. Submission is refused unless the ID being submitted matches it.
--
-- Adds one new table to the amala schema; no existing table or column is changed. One row per session, removed with
-- its session. Runs in one transaction: if any statement fails, nothing is changed.
--
-- Apply (from server/):  npx prisma db execute --file sql/003_intake_eligibility.sql
-- Keep this in sync with prisma/schema.prisma; Prisma migrations are not used on this database.

BEGIN;

CREATE TABLE "amala"."intake_eligibility" (
    "sessionId" TEXT NOT NULL,
    -- Normalised: no spaces, upper case (see normalizeMedisepId in server/src/lib/eligibility.ts).
    "medisepId" TEXT NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "intake_eligibility_pkey" PRIMARY KEY ("sessionId")
);

ALTER TABLE "amala"."intake_eligibility" ADD CONSTRAINT "intake_eligibility_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "amala"."intake_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
