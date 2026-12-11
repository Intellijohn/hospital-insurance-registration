import { createWorker, PSM, type Worker } from 'tesseract.js'
import { prepareImage, type ImageQuality, type PreparedImage } from '@/services/ocr/imagePreprocess'
import { recognizeOnServer, type TextBounds } from '@/services/ocr/serverOcr'
import { isServiceProblem } from '@/services/api/httpClient'

export type OcrLayout = 'card' | 'page'

export interface OcrResult {
  text: string
  confidence: number
  /** Laplacian variance of the photo; low values mean it is blurry. Undefined if preprocessing failed. */
  sharpness?: number
  /** Brightness / glare / resolution measurements of the photo. Undefined if preprocessing failed. */
  quality?: ImageQuality
  /** Only available from Azure; the Tesseract fallback doesn't report positions. */
  textBounds?: TextBounds
  /**
   * Azure couldn't be used because of a fault on our side, so this is the much weaker in-browser read. If it isn't
   * good enough, the photo is not to blame.
   */
  serviceProblem?: boolean
}

/** Neither reader worked, and the first failed because of a fault on our side. */
export class ServiceProblemError extends Error {}

/** If the first pass is at least this confident, the second (alternate) pass is skipped. */
const GOOD_ENOUGH_CONFIDENCE = 65

let workerPromise: Promise<Worker> | null = null
let activeProgressListener: ((percent: number) => void) | null = null
let lastPrepared: { key: string; prepared: Promise<PreparedImage> } | null = null

function getWorker(): Promise<Worker> {
  if (!workerPromise) {
    // The default language data is already the "best" LSTM model, so no custom langPath is needed.
    workerPromise = createWorker('eng', 1, {
      logger: (message) => {
        if (message.status === 'recognizing text' && typeof message.progress === 'number') {
          activeProgressListener?.(Math.round(message.progress * 100))
        }
      },
    })
  }
  return workerPromise
}

/** Preprocessing is the same for every pass over one capture, so keep the last result. */
function preparedFor(dataUrl: string, layout: OcrLayout): Promise<PreparedImage> {
  const key = `${layout}|${dataUrl}`
  if (lastPrepared?.key !== key) {
    // Only ID cards are cropped to their edges; full pages are used as photographed.
    lastPrepared = { key, prepared: prepareImage(dataUrl, { cropCard: layout === 'card' }) }
  }
  return lastPrepared.prepared
}

async function recognizeWith(
  worker: Worker,
  image: HTMLCanvasElement | string,
  pageSegMode: PSM,
  whitelist = '',
): Promise<OcrResult> {
  await worker.setParameters({ tessedit_pageseg_mode: pageSegMode, tessedit_char_whitelist: whitelist })
  const {
    data: { text, confidence },
  } = await worker.recognize(image)
  return { text, confidence }
}

/**
 * Reads the photo with Azure Document Intelligence (via the API) and falls back to client-side Tesseract.js if that
 * fails. For the fallback the photo is first cleaned up (grayscale, contrast stretch,
 * local thresholding). Cards/IDs are read as one text block; if confidence is still low a
 * second pass on the plain grayscale image in sparse-text mode is tried and the better result kept.
 * Only one recognition runs at a time in this app, so the module-level progress listener is safe.
 */
export async function recognizeDocumentText(
  imageDataUrl: string,
  onProgress?: (percent: number) => void,
  layout: OcrLayout = 'card',
): Promise<OcrResult> {
  let serviceProblem = false
  try {
    const startedAt = performance.now()
    // Preprocessing (card edges, sharpness, lighting) doesn't depend on Azure, so run it alongside the upload
    // instead of after it. Its result is cached for the Tesseract fallback and the final crop.
    const preparing = preparedFor(imageDataUrl, layout)
      .then((p) => ({ prepared: p, ms: performance.now() - startedAt }))
      .catch(() => ({ prepared: undefined, ms: performance.now() - startedAt }))
    const server = await recognizeOnServer(imageDataUrl)
    const serverMs = performance.now() - startedAt
    const { prepared, ms: prepareMs } = await preparing
    onProgress?.(100)
    console.info(
      `[ocr] engine=azure confidence=${server.confidence.toFixed(1)} chars=${server.text.length} ` +
        `azure=${Math.round(serverMs)}ms prepare=${Math.round(prepareMs)}ms total=${Math.round(performance.now() - startedAt)}ms`,
    )
    return { ...server, sharpness: prepared?.sharpness, quality: prepared?.quality }
  } catch (error) {
    // Azure unreachable or failed: fall through to in-browser Tesseract.
    console.warn('[ocr] Azure failed, falling back to Tesseract:', error)
    serviceProblem = isServiceProblem(error)
  }

  try {
    return { ...(await recognizeInBrowser(imageDataUrl, onProgress, layout)), serviceProblem }
  } catch (error) {
    if (serviceProblem) throw new ServiceProblemError('OCR unavailable', { cause: error })
    throw error
  }
}

async function recognizeInBrowser(
  imageDataUrl: string,
  onProgress: ((percent: number) => void) | undefined,
  layout: OcrLayout,
): Promise<OcrResult> {
  const worker = await getWorker()
  activeProgressListener = onProgress ?? null
  try {
    let prepared: PreparedImage
    try {
      prepared = await preparedFor(imageDataUrl, layout)
    } catch {
      // Preprocessing is an optimisation; fall back to the raw photo if the canvas work fails.
      const raw = await recognizeWith(worker, imageDataUrl, PSM.AUTO)
      console.info(`[ocr] engine=tesseract (raw photo) confidence=${raw.confidence.toFixed(1)}`)
      return raw
    }

    const firstMode = layout === 'card' ? PSM.SINGLE_BLOCK : PSM.AUTO
    const first = await recognizeWith(worker, prepared.binary, firstMode)
    if (first.confidence >= GOOD_ENOUGH_CONFIDENCE) {
      console.info(`[ocr] engine=tesseract confidence=${first.confidence.toFixed(1)}`)
      return { ...first, sharpness: prepared.sharpness, quality: prepared.quality }
    }

    const secondMode = layout === 'card' ? PSM.SPARSE_TEXT : PSM.AUTO
    const second = await recognizeWith(worker, prepared.gray, secondMode)
    const best = second.confidence > first.confidence ? second : first
    console.info(`[ocr] engine=tesseract (2 passes) confidence=${best.confidence.toFixed(1)}`)
    return { ...best, sharpness: prepared.sharpness, quality: prepared.quality }
  } finally {
    activeProgressListener = null
  }
}

const CROPPED_JPEG_QUALITY = 0.92

/**
 * The photo straightened and cropped to the card's edges, as a JPEG data URL. Reuses the preprocessing already
 * done for OCR. Returns the original photo when the card wasn't detected, already fills the photo, or the layout
 * isn't a card.
 */
export async function cropToCard(imageDataUrl: string, layout: OcrLayout): Promise<string> {
  if (layout !== 'card') return imageDataUrl
  try {
    const prepared = await preparedFor(imageDataUrl, layout)
    return prepared.cropped ? prepared.cropped.toDataURL('image/jpeg', CROPPED_JPEG_QUALITY) : imageDataUrl
  } catch {
    return imageDataUrl
  }
}

/**
 * Digits-only pass over the whole image. Used to re-read an Aadhaar number when the general pass
 * misread a digit: restricting the alphabet removes look-alike letters (O/0, I/1, S/5, B/8).
 */
export async function recognizeDigitsOnly(imageDataUrl: string): Promise<string> {
  const worker = await getWorker()
  try {
    const prepared = await preparedFor(imageDataUrl, 'card')
    const { text } = await recognizeWith(worker, prepared.gray, PSM.SPARSE_TEXT, '0123456789 ')
    return text
  } catch {
    return ''
  }
}
