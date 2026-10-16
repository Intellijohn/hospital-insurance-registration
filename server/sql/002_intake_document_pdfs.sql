-- Where each accepted document's PDF lives in Azure Blob Storage (Aadhaar front + back, insurance card).
--
-- Adds nullable columns to amala.intake_documents only (a table this app created in 001); nothing
-- else in the amala schema is touched. Existing rows keep NULL until their document is captured again.
-- Runs in one transaction: if any statement fails, nothing is changed.
--
-- Apply (from server/):  npx prisma db execute --file sql/002_intake_document_pdfs.sql
-- Keep this in sync with prisma/schema.prisma; Prisma migrations are not used on this database.

BEGIN;

ALTER TABLE "amala"."intake_documents"
    ADD COLUMN "pdfBlobContainer" TEXT,
    ADD COLUMN "pdfBlobName" TEXT,
    ADD COLUMN "pdfByteSize" INTEGER,
    ADD COLUMN "pdfSha256" TEXT,
    ADD COLUMN "pdfUploadedAt" TIMESTAMP(3);

COMMIT;
