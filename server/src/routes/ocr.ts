import { Router } from 'express'
import { z } from 'zod'
import { prisma } from '../prismaClient.js'
import { asyncHandler, HttpError } from '../lib/errors.js'
import { SESSION_ID_PATTERN } from '../lib/sessionId.js'

export const ocrRouter = Router()

const API_VERSION = '2024-11-30'
const POLL_INTERVAL_MS = 1000
const OVERALL_TIMEOUT_MS = 60_000

const bodySchema = z.object({
  sessionId: z.string().regex(SESSION_ID_PATTERN),
  image: z.string().min(100),
})

type ReadPage = {
  width?: number
  height?: number
  lines?: { content: string; polygon?: number[] }[]
  words?: { confidence: number }[]
}
type ReadResult = { pages: ReadPage[] }

/** Where the text sits on the photo, as fractions of its width/height. Lets the app spot a cut-off document. */
type TextBounds = { left: number; top: number; right: number; bottom: number }

function textBoundsOf(page: ReadPage | undefined): TextBounds | undefined {
  if (!page?.width || !page.height) return undefined
  const bounds = { left: 1, top: 1, right: 0, bottom: 0 }
  let found = false
  for (const line of page.lines ?? []) {
    const polygon = line.polygon
    if (!line.content.trim() || !polygon || polygon.length < 2) continue
    for (let i = 0; i + 1 < polygon.length; i += 2) {
      // The loop bound guarantees both indices exist.
      const x = polygon[i]! / page.width
      const y = polygon[i + 1]! / page.height
      bounds.left = Math.min(bounds.left, x)
      bounds.right = Math.max(bounds.right, x)
      bounds.top = Math.min(bounds.top, y)
      bounds.bottom = Math.max(bounds.bottom, y)
    }
    found = true
  }
  return found ? bounds : undefined
}

function azureConfig() {
  const endpoint = process.env.AZURE_DI_ENDPOINT?.replace(/\/+$/, '')
  const key = process.env.AZURE_DI_KEY
  if (!endpoint || !key) throw new HttpError(503, 'ocr_not_configured')
  return { endpoint, key }
}

// Only the English/Latin text is used downstream. Azure Read cannot read the Malayalam half of bilingual cards and
// returns junk for it, so lines with letters but no Latin letters or digits are dropped.
const hasLatinOrDigit = /[A-Za-z0-9]/
const hasOtherLetters = /\p{L}/u
const keepLine = (line: string) => hasLatinOrDigit.test(line) || !hasOtherLetters.test(line)

async function analyze(base64Source: string): Promise<ReadResult> {
  const { endpoint, key } = azureConfig()
  const deadline = Date.now() + OVERALL_TIMEOUT_MS
  const headers = { 'Ocp-Apim-Subscription-Key': key }

  let submit: Response
  try {
    submit = await fetch(
      `${endpoint}/documentintelligence/documentModels/prebuilt-read:analyze?api-version=${API_VERSION}`,
      {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ base64Source }),
        signal: AbortSignal.timeout(OVERALL_TIMEOUT_MS),
      },
    )
  } catch {
    throw new HttpError(502, 'ocr_service_unavailable')
  }
  if (submit.status === 429) throw new HttpError(503, 'ocr_rate_limited')
  const operation = submit.headers.get('operation-location')
  if (submit.status !== 202 || !operation) throw new HttpError(502, 'ocr_service_error')

  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS))
    let poll: Response
    try {
      poll = await fetch(operation, { headers, signal: AbortSignal.timeout(15_000) })
    } catch {
      throw new HttpError(502, 'ocr_service_unavailable')
    }
    if (!poll.ok) throw new HttpError(502, 'ocr_service_error')
    const body = (await poll.json()) as { status: string; analyzeResult?: ReadResult }
    if (body.status === 'succeeded' && body.analyzeResult) return body.analyzeResult
    if (body.status === 'failed') throw new HttpError(502, 'ocr_service_error')
  }
  throw new HttpError(504, 'ocr_timeout')
}

// Sends a card photo to Azure Document Intelligence (prebuilt-read). Requires an existing session so the endpoint
// can't be used as an anonymous OCR service. The image is processed in memory and never stored.
ocrRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const { sessionId, image } = bodySchema.parse(req.body)
    const session = await prisma.session.findUnique({ where: { id: sessionId }, select: { id: true } })
    if (!session) {
      console.warn(`[ocr] unknown session ${sessionId}; rejecting`)
      throw new HttpError(404, 'session_not_found')
    }

    const startedAt = Date.now()
    let result: ReadResult
    try {
      result = await analyze(image.replace(/^data:[^,]*,/, ''))
    } catch (error) {
      console.error(`[ocr] Azure request failed after ${Date.now() - startedAt}ms:`, error)
      throw error
    }

    const lines = result.pages.flatMap((p) => p.lines ?? []).map((l) => l.content.trim()).filter(keepLine).filter(Boolean)
    const words = result.pages.flatMap((p) => p.words ?? [])
    // Mean word confidence (0-100), the same scale the frontend's retake / needs-review gates expect.
    const confidence = words.length ? (words.reduce((sum, w) => sum + w.confidence, 0) / words.length) * 100 : 0
    const text = lines.join('\n')
    const textBounds = textBoundsOf(result.pages[0])

    const boundsLog = textBounds
      ? ` text-bounds l=${textBounds.left.toFixed(3)} t=${textBounds.top.toFixed(3)} r=${textBounds.right.toFixed(3)} b=${textBounds.bottom.toFixed(3)}`
      : ''
    console.info(`[ocr] Azure ok in ${Date.now() - startedAt}ms: ${lines.length} lines, confidence ${confidence.toFixed(1)}${boundsLog}`)
    res.json({ text, confidence, textBounds })
  }),
)
