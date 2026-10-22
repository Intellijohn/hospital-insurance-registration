import type { DocumentTypeId } from '@/types'
import { ApiError } from './httpClient'

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? ''

/** Documents kept as a PDF in Azure Blob Storage once accepted. Matches the server's PDF_DOCUMENT_TYPE_IDS. */
export const PDF_DOCUMENT_TYPES: readonly DocumentTypeId[] = ['aadhaar', 'insuranceCard']

export const MAX_DOCUMENT_PDF_BYTES = 100 * 1024 * 1024

// A4 portrait in PDF points, with a margin so the card isn't printed edge to edge.
const PAGE_WIDTH = 595.28
const PAGE_HEIGHT = 841.89
const PAGE_MARGIN = 36

async function bytesOf(dataUrl: string): Promise<Uint8Array> {
  const response = await fetch(dataUrl)
  return new Uint8Array(await response.arrayBuffer())
}

/** pdf-lib embeds only JPEG and PNG, so anything else (e.g. an uploaded WebP) is redrawn as a JPEG. */
async function asJpegOrPng(dataUrl: string): Promise<{ bytes: Uint8Array; kind: 'jpeg' | 'png' }> {
  if (dataUrl.startsWith('data:image/jpeg')) return { bytes: await bytesOf(dataUrl), kind: 'jpeg' }
  if (dataUrl.startsWith('data:image/png')) return { bytes: await bytesOf(dataUrl), kind: 'png' }
  const img = new Image()
  img.src = dataUrl
  await img.decode()
  const canvas = document.createElement('canvas')
  canvas.width = img.naturalWidth
  canvas.height = img.naturalHeight
  canvas.getContext('2d')?.drawImage(img, 0, 0)
  return { bytes: await bytesOf(canvas.toDataURL('image/jpeg', 0.9)), kind: 'jpeg' }
}

/**
 * One PDF for a document: each photo (e.g. Aadhaar front, then back) on its own A4 page, scaled to fit.
 * An uploaded PDF is kept as it is, or its pages are appended when combined with a photo.
 */
export async function buildDocumentPdf(sources: string[]): Promise<Uint8Array> {
  const [only] = sources
  if (sources.length === 1 && only?.startsWith('data:application/pdf')) return bytesOf(only)

  // Loaded only here: most of the app never needs the PDF library.
  const { PDFDocument } = await import('pdf-lib')
  const pdf = await PDFDocument.create()

  for (const source of sources) {
    if (source.startsWith('data:application/pdf')) {
      const uploaded = await PDFDocument.load(await bytesOf(source))
      const pages = await pdf.copyPages(uploaded, uploaded.getPageIndices())
      pages.forEach((page) => pdf.addPage(page))
      continue
    }
    const { bytes, kind } = await asJpegOrPng(source)
    const image = kind === 'jpeg' ? await pdf.embedJpg(bytes) : await pdf.embedPng(bytes)
    const scale = Math.min((PAGE_WIDTH - 2 * PAGE_MARGIN) / image.width, (PAGE_HEIGHT - 2 * PAGE_MARGIN) / image.height)
    const width = image.width * scale
    const height = image.height * scale
    pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT]).drawImage(image, {
      x: (PAGE_WIDTH - width) / 2,
      y: PAGE_HEIGHT - PAGE_MARGIN - height,
      width,
      height,
    })
  }

  return pdf.save()
}

/** Fetches a document's stored PDF as a data URL, ready for the PDF renderer. */
export async function fetchDocumentPdf(sessionId: string, documentType: DocumentTypeId): Promise<string> {
  const response = await fetch(`${API_BASE_URL}/api/sessions/${sessionId}/documents/${documentType}/pdf`)
  if (!response.ok) throw new ApiError(response.status, 'pdf_fetch_failed')
  const blob = await response.blob()
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

export async function uploadDocumentPdf(sessionId: string, documentType: DocumentTypeId, pdf: Uint8Array): Promise<void> {
  if (pdf.byteLength > MAX_DOCUMENT_PDF_BYTES) throw new ApiError(413, 'pdf_too_large')
  const response = await fetch(`${API_BASE_URL}/api/sessions/${sessionId}/documents/${documentType}/pdf`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/pdf' },
    body: new Blob([pdf as BlobPart], { type: 'application/pdf' }),
  })
  if (!response.ok) {
    const body = await response.json().catch(() => ({ error: response.statusText }))
    throw new ApiError(response.status, body.error ?? 'pdf_upload_failed')
  }
}
