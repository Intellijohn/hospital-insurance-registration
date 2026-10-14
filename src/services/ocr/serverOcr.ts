import { ApiError, apiRequest } from '@/services/api/httpClient'
import { registerSession } from '@/services/api/sessionApi'
import { useSessionStore } from '@/state/sessionStore'
import { loadImage } from '@/services/ocr/imagePreprocess'

const UPLOAD_LONG_SIDE = 2000
const UPLOAD_JPEG_QUALITY = 0.9

/** Extent of the text on the photo, as fractions (0-1) of its width and height. */
export interface TextBounds {
  left: number
  top: number
  right: number
  bottom: number
}

export interface ServerOcrResult {
  text: string
  confidence: number
  textBounds?: TextBounds
}

/** Downscales to a sensible upload size; phone photos can be 10MB+. */
async function compressForUpload(dataUrl: string): Promise<string> {
  const img = await loadImage(dataUrl)
  const scale = Math.min(1, UPLOAD_LONG_SIDE / Math.max(img.naturalWidth, img.naturalHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(img.naturalWidth * scale)
  canvas.height = Math.round(img.naturalHeight * scale)
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', UPLOAD_JPEG_QUALITY)
}

/** Sends the photo to the API, which forwards it to Azure Document Intelligence. Throws on any failure. */
export async function recognizeOnServer(imageDataUrl: string): Promise<ServerOcrResult> {
  const sessionId = useSessionStore.getState().sessionId
  if (!sessionId) throw new Error('No session for server OCR')
  const image = await compressForUpload(imageDataUrl)
  const send = () =>
    apiRequest<ServerOcrResult>('/api/ocr', { method: 'POST', body: JSON.stringify({ sessionId, image }) })
  try {
    return await send()
  } catch (error) {
    // Registration on the welcome page is fire-and-forget, so the API may never have heard of this session
    // (e.g. it was down at that point). Registering is idempotent, so register now and retry once.
    if (error instanceof ApiError && error.status === 404) {
      await registerSession(sessionId)
      return send()
    }
    throw error
  }
}
