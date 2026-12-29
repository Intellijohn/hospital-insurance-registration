import { createHash } from 'node:crypto'
import { pipeline } from 'node:stream/promises'
import { Router } from 'express'
import { prisma } from '../prismaClient.js'
import { asyncHandler, HttpError } from '../lib/errors.js'
import { PDF_DOCUMENT_TYPE_IDS } from '../lib/constants.js'
import { openPdf, PENDING_PDF_PREFIX, uploadPdf } from '../lib/blobStorage.js'
import { pdfBody } from '../lib/bodyLimits.js'

export const documentPdfsRouter = Router({ mergeParams: true })

// Only plain IDs can be used in blob names.
const SAFE_SESSION_ID = /^[A-Za-z0-9_-]{1,100}$/

// The parent middleware checks the draft cookie before a PDF is read or uploaded.
documentPdfsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const { sessionId, documentType } = req.params as { sessionId: string; documentType: string }
    if (!PDF_DOCUMENT_TYPE_IDS.includes(documentType as (typeof PDF_DOCUMENT_TYPE_IDS)[number])) {
      throw new HttpError(400, 'pdf_not_stored_for_document_type')
    }
    if (!SAFE_SESSION_ID.test(sessionId)) throw new HttpError(400, 'invalid_session_id')

    const document = await prisma.document.findUnique({
      where: { sessionId_documentType: { sessionId, documentType: documentType as never } },
      select: { pdfBlobName: true },
    })
    const pdf = document?.pdfBlobName ? await openPdf(document.pdfBlobName) : null
    if (!pdf) throw new HttpError(404, 'pdf_not_found')

    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Cache-Control', 'no-store')
    if (pdf.byteSize !== undefined) res.setHeader('Content-Length', pdf.byteSize)
    // Passed on piece by piece, so a slow or repeated download doesn't hold whole PDFs in memory.
    await pipeline(pdf.content, res)
  }),
)

// Stores the accepted document as a PDF in Azure Blob Storage. The body is the raw PDF bytes. It waits under
// pending-intake/<session>/ until submission moves it into the patient's MEDISEP ID folder; a retake
// replaces the pending file, so each session keeps one PDF per document type.
documentPdfsRouter.put(
  '/',
  pdfBody,
  asyncHandler(async (req, res) => {
    const { sessionId, documentType } = req.params as { sessionId: string; documentType: string }
    if (!PDF_DOCUMENT_TYPE_IDS.includes(documentType as (typeof PDF_DOCUMENT_TYPE_IDS)[number])) {
      throw new HttpError(400, 'pdf_not_stored_for_document_type')
    }
    if (!SAFE_SESSION_ID.test(sessionId)) throw new HttpError(400, 'invalid_session_id')

    const pdf = req.body as unknown
    if (!Buffer.isBuffer(pdf) || pdf.length === 0) throw new HttpError(415, 'pdf_body_required')
    if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-') throw new HttpError(415, 'not_a_pdf')

    const session = await prisma.session.findUnique({ where: { id: sessionId }, select: { submissionStatus: true } })
    if (!session) throw new HttpError(404, 'session_not_found')
    // Submission already moved this session's PDFs into the MEDISEP ID folder; a new one would never be moved.
    if (session.submissionStatus === 'submitted') throw new HttpError(409, 'session_already_submitted')

    const stored = await uploadPdf(`${PENDING_PDF_PREFIX}${sessionId}/${documentType}.pdf`, pdf)
    const data = {
      pdfBlobContainer: stored.container,
      pdfBlobName: stored.blobName,
      pdfByteSize: pdf.length,
      pdfSha256: createHash('sha256').update(pdf).digest('hex'),
      pdfUploadedAt: new Date(),
    }

    await prisma.document.upsert({
      where: { sessionId_documentType: { sessionId, documentType: documentType as never } },
      create: { sessionId, documentType: documentType as never, ...data },
      update: data,
    })

    res.json({ byteSize: data.pdfByteSize })
  }),
)
