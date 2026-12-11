import type { DocumentRejection, DocumentStatus, DocumentTypeId, ExtractedField } from '@/types'
import { recognizeDigitsOnly, recognizeDocumentText, ServiceProblemError, type OcrLayout } from '@/services/ocr/ocrEngine'
import { extractFieldsForDocument, hasVerifiedAadhaarNumber } from '@/services/ocr/fieldExtraction'
import type { ImageQuality } from '@/services/ocr/imagePreprocess'
import {
  cardEdgesProblem,
  diagnoseFailedRead,
  hardQualityProblem,
  hasAadhaarBackAuthority,
  HARD_MIN_SHARPNESS,
  looksLikeAadhaarBack,
  looksLikeDocument,
  rejectionKeys,
  type RejectionReason,
} from '@/services/ocr/documentChecks'
import { DOCUMENT_META_BY_ID } from '@/utils/documentMeta'
import { hashString } from '@/services/mock/prng'

export interface DocumentProcessResult {
  outcome: DocumentStatus
  /** With 'failed': the fault is on our side, so a new photo won't help. */
  systemProblem?: boolean
  rejection?: DocumentRejection
  extractedFields?: ExtractedField[]
  documentReference?: string
}

export interface ProcessDocumentParams {
  sessionId: string
  documentType: DocumentTypeId
  sizeBytes: number
  dataUrl: string
  mimeType: string
  onProgress?: (percent: number) => void
}

const MIN_ACCEPTABLE_SIZE_BYTES = 15_000
const MIN_TEXT_LENGTH = 8
const LOW_CONFIDENCE_THRESHOLD = 35
// There is no manual staff review: anything the reader cannot confirm with this confidence is sent back for a retake.
const MIN_CONFIDENCE_TO_ACCEPT = 65

function rejectionFor(reason: RejectionReason): DocumentRejection {
  return rejectionKeys(reason)
}

function referenceFor(documentType: DocumentTypeId, sessionId: string, text: string): string {
  const hash = hashString(`${sessionId}|${documentType}|${text}`)
  return `DOC-${documentType}-${hash % 1_000_000}`
}

/** What is known about a read besides its text; used to explain why it wasn't good enough. */
interface ReadContext {
  sharpness?: number
  quality?: ImageQuality
  /** Read with the weaker in-browser fallback because our side failed. */
  serviceProblem?: boolean
}

type SideOcrOutcome =
  | ({ status: 'ok'; text: string; confidence: number } & ReadContext)
  | { status: 'retake'; rejection: DocumentRejection }
  | { status: 'failed'; systemProblem?: boolean }

/**
 * If the general OCR pass didn't read a checksum-valid 12-digit Aadhaar number, re-reads the image
 * with a digits-only alphabet and appends the result.
 */
async function enrichAadhaarText(text: string, dataUrl: string): Promise<string> {
  if (hasVerifiedAadhaarNumber(text)) return text
  const digits = await recognizeDigitsOnly(dataUrl)
  return digits.trim() ? `${text}
${digits}` : text
}

async function ocrForImage(params: {
  documentType: DocumentTypeId
  sizeBytes: number
  dataUrl: string
  onProgress?: (percent: number) => void
  /** False for pages rendered from a PDF: they are digital, so lighting and resolution checks don't apply. */
  isPhoto?: boolean
}): Promise<SideOcrOutcome> {
  if (params.sizeBytes < MIN_ACCEPTABLE_SIZE_BYTES) {
    return { status: 'retake', rejection: rejectionFor('lowResolution') }
  }
  const layout: OcrLayout = DOCUMENT_META_BY_ID[params.documentType].captureFrame
  let ocr: Awaited<ReturnType<typeof recognizeDocumentText>>
  try {
    ocr = await recognizeDocumentText(params.dataUrl, params.onProgress, layout)
  } catch (error) {
    return { status: 'failed', systemProblem: error instanceof ServiceProblemError }
  }
  if (ocr.sharpness !== undefined && ocr.sharpness < HARD_MIN_SHARPNESS) {
    return { status: 'retake', rejection: rejectionFor('blurry') }
  }
  const qualityProblem =
    params.isPhoto === false
      ? undefined
      : (hardQualityProblem(ocr.quality) ?? cardEdgesProblem(ocr.quality, ocr.textBounds))
  if (import.meta.env.DEV || qualityProblem) {
    console.info('[ocr] photo checks', {
      edges: ocr.quality?.cardEdges,
      textBounds: ocr.textBounds,
      sharpness: ocr.sharpness && Math.round(ocr.sharpness),
      brightness: ocr.quality && Math.round(ocr.quality.brightness),
      rejected: qualityProblem,
    })
  }
  if (qualityProblem) return { status: 'retake', rejection: rejectionFor(qualityProblem) }
  // From here on a rejection rests on how well the text was read, which says nothing about the photo when the
  // proper reader was unavailable.
  if (ocr.text.trim().length < MIN_TEXT_LENGTH || ocr.confidence < LOW_CONFIDENCE_THRESHOLD) {
    if (ocr.serviceProblem) return { status: 'failed', systemProblem: true }
    return { status: 'retake', rejection: rejectionFor(diagnoseFailedRead(ocr.quality, ocr.sharpness)) }
  }
  if (!looksLikeDocument(params.documentType, ocr.text)) {
    if (ocr.serviceProblem) return { status: 'failed', systemProblem: true }
    return { status: 'retake', rejection: rejectionFor('wrongDocument') }
  }
  let text = ocr.text
  if (params.documentType === 'aadhaar') text = await enrichAadhaarText(text, params.dataUrl)
  return {
    status: 'ok',
    text,
    confidence: ocr.confidence,
    sharpness: ocr.sharpness,
    quality: ocr.quality,
    serviceProblem: ocr.serviceProblem,
  }
}

/**
 * Renders a PDF's pages to images and OCRs each one, joining the text (so a two-page e-Aadhaar gives
 * name/DOB/number from the front page and the address from the back). Pages that can't be read are
 * skipped; if no page yields text the PDF is rejected, with the first page's reason when there is one.
 */
type PdfOcrOutcome = SideOcrOutcome

async function ocrForPdf(
  documentType: DocumentTypeId,
  dataUrl: string,
  onProgress?: (percent: number) => void,
): Promise<PdfOcrOutcome> {
  let pages: { dataUrl: string; sizeBytes: number }[]
  try {
    // Loaded on demand so pdf.js stays out of the main bundle for photo uploads.
    const { renderPdfPages } = await import('@/services/ocr/pdfRender')
    pages = await renderPdfPages(dataUrl)
  } catch {
    // Password-protected or corrupted file.
    return { status: 'retake', rejection: rejectionFor('unreadable') }
  }

  const reads: { text: string; confidence: number }[] = []
  let firstRejection: DocumentRejection | undefined
  let serviceProblem = false
  for (const [index, page] of pages.entries()) {
    const result = await ocrForImage({
      documentType,
      sizeBytes: page.sizeBytes,
      dataUrl: page.dataUrl,
      isPhoto: false,
      onProgress: onProgress && ((percent) => onProgress(Math.round(((index + percent / 100) / pages.length) * 100))),
    })
    if (result.status === 'ok') {
      reads.push(result)
      serviceProblem ||= Boolean(result.serviceProblem)
    } else if (result.status === 'retake') firstRejection ??= result.rejection
    else serviceProblem ||= Boolean(result.systemProblem)
  }
  if (reads.length === 0 && serviceProblem) return { status: 'failed', systemProblem: true }
  if (reads.length === 0) return { status: 'retake', rejection: firstRejection ?? rejectionFor('unreadable') }
  return {
    status: 'ok',
    text: reads.map((read) => read.text).join('\n'),
    confidence: Math.min(...reads.map((read) => read.confidence)),
    serviceProblem,
  }
}

function finalizeFromOcr(
  documentType: DocumentTypeId,
  sessionId: string,
  text: string,
  confidence: number,
  read: ReadContext,
): DocumentProcessResult {
  if (import.meta.env.DEV) console.debug(`[ocr:${documentType}] confidence=${confidence}
${text}`)
  const { fields, primaryFieldFound } = extractFieldsForDocument(documentType, text)
  const documentReference = referenceFor(documentType, sessionId, text)

  if (!primaryFieldFound || confidence < MIN_CONFIDENCE_TO_ACCEPT) {
    if (read.serviceProblem) return { outcome: 'failed', systemProblem: true }
    return { outcome: 'retake_required', rejection: rejectionFor(diagnoseFailedRead(read.quality, read.sharpness)) }
  }
  if (documentType === 'aadhaar') {
    // Whatever the route (front + back photos, or a PDF), a complete Aadhaar has the number, a name or date of
    // birth, and the address. A gap means a side was cut off or unreadable.
    const labels = new Set(fields.map((f) => f.labelKey))
    const hasIdentity = labels.has('fields.aadhaarName') || labels.has('fields.dateOfBirth')
    if (!hasIdentity || !labels.has('fields.address')) {
      if (read.serviceProblem) return { outcome: 'failed', systemProblem: true }
      const reason = diagnoseFailedRead(read.quality, read.sharpness)
      return { outcome: 'retake_required', rejection: rejectionFor(reason === 'unreadable' ? 'cropped' : reason) }
    }
  }
  return { outcome: 'accepted', extractedFields: fields, documentReference }
}

export async function processDocumentCapture(params: ProcessDocumentParams): Promise<DocumentProcessResult> {
  const { sessionId, documentType, sizeBytes, dataUrl, mimeType, onProgress } = params

  if (sizeBytes < MIN_ACCEPTABLE_SIZE_BYTES) {
    return { outcome: 'retake_required', rejection: rejectionFor('lowResolution') }
  }

  if (mimeType === 'application/pdf') {
    const pdfText = await ocrForPdf(documentType, dataUrl, onProgress)
    if (pdfText.status === 'retake') return { outcome: 'retake_required', rejection: pdfText.rejection }
    if (pdfText.status === 'failed') return { outcome: 'failed', systemProblem: pdfText.systemProblem }
    return finalizeFromOcr(documentType, sessionId, pdfText.text, pdfText.confidence, pdfText)
  }

  const result = await ocrForImage({ documentType, sizeBytes, dataUrl, onProgress })
  if (result.status === 'retake') return { outcome: 'retake_required', rejection: result.rejection }
  if (result.status === 'failed') return { outcome: 'failed', systemProblem: result.systemProblem }

  return finalizeFromOcr(documentType, sessionId, result.text, result.confidence, result)
}

export interface DocumentFrontSideParams {
  documentType: DocumentTypeId
  sizeBytes: number
  dataUrl: string
  onProgress?: (percent: number) => void
}

export type DocumentFrontSideResult =
  | { outcome: 'ok'; ocrText: string; confidence: number }
  | { outcome: 'retake_required'; rejection: DocumentRejection }
  | { outcome: 'failed'; systemProblem?: boolean }

/**
 * OCR-only pass for the first side of a two-sided document (e.g. the front of an Aadhaar card).
 * Nothing is finalized yet — the document's status is decided once the back side has also been read.
 */
export async function processDocumentFrontSide(params: DocumentFrontSideParams): Promise<DocumentFrontSideResult> {
  const result = await ocrForImage(params)
  if (result.status === 'ok') {
    if (params.documentType === 'aadhaar') {
      // The front must show a checksum-valid number plus the name or date of birth. Without them it is the wrong
      // side, cut off, or too poor to trust, and the patient would otherwise only find out at the back-side step.
      const { fields } = extractFieldsForDocument('aadhaar', result.text)
      const hasIdentity = fields.some((f) => f.labelKey === 'fields.aadhaarName' || f.labelKey === 'fields.dateOfBirth')
      if (!hasVerifiedAadhaarNumber(result.text) || !hasIdentity) {
        if (result.serviceProblem) return { outcome: 'failed', systemProblem: true }
        const reason = looksLikeAadhaarBack(result.text)
          ? 'wrongSide'
          : diagnoseFailedRead(result.quality, result.sharpness)
        return { outcome: 'retake_required', rejection: rejectionFor(reason) }
      }
    }
    return { outcome: 'ok', ocrText: result.text, confidence: result.confidence }
  }
  if (result.status === 'retake') return { outcome: 'retake_required', rejection: result.rejection }
  return { outcome: 'failed', systemProblem: result.systemProblem }
}

export interface DocumentBackSideParams {
  sessionId: string
  documentType: DocumentTypeId
  front: { ocrText: string; confidence: number }
  sizeBytes: number
  dataUrl: string
  mimeType: string
  onProgress?: (percent: number) => void
}

/**
 * Completes a two-sided document: OCRs the back side, merges its text with the already-read front
 * side (so e.g. an Aadhaar's address from the back joins the name/DOB/number from the front), then
 * extracts fields and finalizes the document's status.
 */
export async function processDocumentBackSide(params: DocumentBackSideParams): Promise<DocumentProcessResult> {
  const { sessionId, documentType, front, sizeBytes, dataUrl, mimeType, onProgress } = params

  if (sizeBytes < MIN_ACCEPTABLE_SIZE_BYTES) {
    return { outcome: 'retake_required', rejection: rejectionFor('lowResolution') }
  }

  let backText: string
  let backConfidence: number
  let backRead: ReadContext
  if (mimeType === 'application/pdf') {
    const pdfText = await ocrForPdf(documentType, dataUrl, onProgress)
    if (pdfText.status === 'retake') return { outcome: 'retake_required', rejection: pdfText.rejection }
    if (pdfText.status === 'failed') return { outcome: 'failed', systemProblem: pdfText.systemProblem }
    backText = pdfText.text
    backConfidence = pdfText.confidence
    backRead = pdfText
  } else {
    const result = await ocrForImage({ documentType, sizeBytes, dataUrl, onProgress })
    if (result.status === 'retake') return { outcome: 'retake_required', rejection: result.rejection }
    if (result.status === 'failed') return { outcome: 'failed', systemProblem: result.systemProblem }
    if (documentType === 'aadhaar') {
      // The back carries the address ending in a PIN code; if it is missing the photo is cut off or unreadable.
      const hasAddress = extractFieldsForDocument('aadhaar', result.text).fields.some((f) => f.labelKey === 'fields.address')
      if (!hasAddress || !hasAadhaarBackAuthority(result.text)) {
        if (result.serviceProblem) return { outcome: 'failed', systemProblem: true }
        const reason = diagnoseFailedRead(result.quality, result.sharpness)
        return { outcome: 'retake_required', rejection: rejectionFor(reason === 'unreadable' ? 'cropped' : reason) }
      }
    }
    backText = result.text
    backConfidence = result.confidence
    backRead = result
  }

  const combinedText = `${front.ocrText}\n${backText}`
  const combinedConfidence = Math.min(front.confidence, backConfidence)
  return finalizeFromOcr(documentType, sessionId, combinedText, combinedConfidence, backRead)
}
