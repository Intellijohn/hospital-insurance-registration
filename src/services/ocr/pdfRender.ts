import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

/** An e-Aadhaar PDF has the front and back on pages 1 and 2; nothing we read needs more than a few pages. */
const MAX_PAGES = 3
const RENDER_LONG_SIDE = 2000
const JPEG_QUALITY = 0.92

export interface RenderedPdfPage {
  dataUrl: string
  sizeBytes: number
}

function dataUrlToBytes(dataUrl: string): Uint8Array {
  const binary = atob(dataUrl.slice(dataUrl.indexOf(',') + 1))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

// A pixel darker than this (0-255) counts as content when trimming a page's white margins.
const CONTENT_THRESHOLD = 235
const TRIM_PADDING = 0.03

/**
 * Crops the white margins off a rendered page (a card saved on an A4 sheet is a small area in the middle), so it
 * can be looked at full size. Returns the page unchanged if nothing but white is found.
 */
export async function trimPageMargins(dataUrl: string): Promise<string> {
  const img = new Image()
  img.src = dataUrl
  await img.decode()
  const canvas = document.createElement('canvas')
  canvas.width = img.naturalWidth
  canvas.height = img.naturalHeight
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return dataUrl
  ctx.drawImage(img, 0, 0)
  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height)
  let left = width
  let right = -1
  let top = height
  let bottom = -1
  // Every 2nd pixel is plenty to find the edges of a card.
  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      const i = (y * width + x) * 4
      if (data[i] < CONTENT_THRESHOLD || data[i + 1] < CONTENT_THRESHOLD || data[i + 2] < CONTENT_THRESHOLD) {
        if (x < left) left = x
        if (x > right) right = x
        if (y < top) top = y
        if (y > bottom) bottom = y
      }
    }
  }
  if (right < 0 || bottom < 0) return dataUrl
  const padX = Math.round(width * TRIM_PADDING)
  const padY = Math.round(width * TRIM_PADDING)
  const sx = Math.max(0, left - padX)
  const sy = Math.max(0, top - padY)
  const sw = Math.min(width, right + padX) - sx
  const sh = Math.min(height, bottom + padY) - sy
  const out = document.createElement('canvas')
  out.width = sw
  out.height = sh
  const outCtx = out.getContext('2d')
  if (!outCtx) return dataUrl
  outCtx.fillStyle = '#fff'
  outCtx.fillRect(0, 0, sw, sh)
  outCtx.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh)
  return out.toDataURL('image/jpeg', JPEG_QUALITY)
}

/**
 * Draws the first pages of a PDF onto canvases and returns them as JPEG data URLs, so they can go
 * through the same OCR path as a photo. Throws if the PDF can't be opened (e.g. it is password-protected).
 */
export async function renderPdfPages(pdfDataUrl: string): Promise<RenderedPdfPage[]> {
  const loadingTask = pdfjs.getDocument({ data: dataUrlToBytes(pdfDataUrl) })
  const pdf = await loadingTask.promise
  try {
    const pages: RenderedPdfPage[] = []
    for (let pageNumber = 1; pageNumber <= Math.min(pdf.numPages, MAX_PAGES); pageNumber++) {
      const page = await pdf.getPage(pageNumber)
      const base = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: RENDER_LONG_SIDE / Math.max(base.width, base.height) })
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(viewport.width)
      canvas.height = Math.round(viewport.height)
      const canvasContext = canvas.getContext('2d')
      if (!canvasContext) throw new Error('Canvas unavailable')
      // PDFs are transparent by default; OCR needs dark text on a white page.
      canvasContext.fillStyle = '#fff'
      canvasContext.fillRect(0, 0, canvas.width, canvas.height)
      await page.render({ canvas, canvasContext, viewport }).promise
      const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY)
      pages.push({ dataUrl, sizeBytes: Math.round(((dataUrl.length - dataUrl.indexOf(',') - 1) * 3) / 4) })
    }
    return pages
  } finally {
    void loadingTask.destroy()
  }
}
