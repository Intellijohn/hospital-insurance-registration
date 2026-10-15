-- Patient-intake tables for the registration app, inside the shared amala_insurance database.
--
-- Creates new tables and enum types only, all named intake*, in the existing "amala" schema.
-- It never alters, renames or drops any existing amala table; the only touch on them is the
-- nullable intake.amala_case_id -> amala.cases(id) link, which is set to NULL if that case is deleted.
-- Runs in one transaction: if any statement fails, nothing is created.
--
-- Apply (from server/):  npx prisma db execute --file sql/001_amala_intake_tables.sql
-- Keep this in sync with prisma/schema.prisma; Prisma migrations are not used on this database.

BEGIN;

-- CreateEnum
CREATE TYPE "amala"."intake_language_code" AS ENUM ('en', 'ml');

-- CreateEnum
CREATE TYPE "amala"."intake_document_type" AS ENUM ('aadhaar', 'insuranceCard', 'policyDocument', 'labReport');

-- CreateEnum
CREATE TYPE "amala"."intake_document_status" AS ENUM ('not_uploaded', 'processing', 'accepted', 'retake_required', 'review_required', 'failed');

-- CreateEnum
CREATE TYPE "amala"."intake_capture_method" AS ENUM ('camera', 'upload');

-- CreateEnum
CREATE TYPE "amala"."intake_bed_type" AS ENUM ('sharing', 'single', 'deluxe', 'superDeluxe');

-- CreateEnum
CREATE TYPE "amala"."intake_relation_to_patient" AS ENUM ('self', 'spouse', 'parent', 'child', 'sibling', 'relative', 'other');

-- CreateEnum
CREATE TYPE "amala"."intake_submission_status" AS ENUM ('idle', 'submitting', 'submitted', 'failed');

-- CreateTable
CREATE TABLE "amala"."intake_sessions" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "language" "amala"."intake_language_code",
    "contactPhone" TEXT,
    "contactRelation" "amala"."intake_relation_to_patient",
    "contactSignature" TEXT,
    "bedPreferencesConfirmed" BOOLEAN NOT NULL DEFAULT false,
    "submissionStatus" "amala"."intake_submission_status" NOT NULL DEFAULT 'idle',
    "submissionReferenceId" TEXT,
    "submittedAt" TIMESTAMP(3),

    CONSTRAINT "intake_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "amala"."intake_documents" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "documentType" "amala"."intake_document_type" NOT NULL,
    "status" "amala"."intake_document_status" NOT NULL DEFAULT 'not_uploaded',
    "captureMethod" "amala"."intake_capture_method",
    "capturedAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 0,
    "rejectionReasonKey" TEXT,
    "rejectionDetailKey" TEXT,
    "extractedFields" JSONB,
    "documentReference" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "intake_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "amala"."intake_bed_preferences" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "bedType" "amala"."intake_bed_type" NOT NULL,
    "rank" INTEGER NOT NULL,

    CONSTRAINT "intake_bed_preferences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "amala"."intake" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT,
    "patientName" TEXT,
    "dateOfBirth" TIMESTAMP(3),
    "yearOfBirth" INTEGER,
    "address" TEXT,
    "aadhaarNumber" TEXT,
    "department" TEXT,
    "policy_id" TEXT,
    "medisep_id" TEXT,
    "medisep_case_id" TEXT,
    "amala_case_id" UUID,
    "room_days" INTEGER,
    "proposed_line_of_treatment" TEXT,
    "investigation_details" TEXT,
    "treating_doctor_name" TEXT,
    "dateOfAdmission" TIMESTAMP(3),
    "dateOfDischarge" TIMESTAMP(3),
    "diagnosis" TEXT,
    "packageName" TEXT,
    "estimatedCost" DECIMAL(65,30),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "intake_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "intake_documents_sessionId_documentType_key" ON "amala"."intake_documents"("sessionId", "documentType");

-- CreateIndex
CREATE UNIQUE INDEX "intake_bed_preferences_sessionId_bedType_key" ON "amala"."intake_bed_preferences"("sessionId", "bedType");

-- CreateIndex
CREATE UNIQUE INDEX "intake_bed_preferences_sessionId_rank_key" ON "amala"."intake_bed_preferences"("sessionId", "rank");

-- CreateIndex
CREATE UNIQUE INDEX "intake_sessionId_key" ON "amala"."intake"("sessionId");

-- AddForeignKey
ALTER TABLE "amala"."intake_documents" ADD CONSTRAINT "intake_documents_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "amala"."intake_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "amala"."intake_bed_preferences" ADD CONSTRAINT "intake_bed_preferences_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "amala"."intake_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "amala"."intake" ADD CONSTRAINT "intake_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "amala"."intake_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "amala"."intake" ADD CONSTRAINT "intake_amala_case_id_fkey" FOREIGN KEY ("amala_case_id") REFERENCES "amala"."cases"("id") ON DELETE SET NULL ON UPDATE CASCADE;

COMMIT;
