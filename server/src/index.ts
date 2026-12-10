import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import rateLimit from 'express-rate-limit'
import { sessionsRouter } from './routes/sessions.js'
import { documentsRouter } from './routes/documents.js'
import { documentPdfsRouter } from './routes/documentPdfs.js'
import { bedPreferencesRouter } from './routes/bedPreferences.js'
import { submissionRouter } from './routes/submission.js'
import { eligibilityRouter } from './routes/eligibility.js'
import { ocrRouter } from './routes/ocr.js'
import { amalaRouter } from './routes/amala.js'
import { errorMiddleware } from './lib/errors.js'
import { assertEncryptionConfigured } from './lib/encryption.js'
import { isStaffAuthConfigured } from './lib/staffAuth.js'
import { requireValidSessionId } from './lib/sessionId.js'

try {
  assertEncryptionConfigured()
} catch (error) {
  console.error(`${(error as Error).message}; refusing to start (see server/.env.example).`)
  process.exit(1)
}
if (!isStaffAuthConfigured()) {
  console.warn('STAFF_API_KEY is missing or shorter than 32 characters; /api/amala will answer 503 (see server/.env.example).')
}

const PORT = Number(process.env.PORT ?? 4000)
// The web app and the API share one origin (Caddy in production, the Vite proxy in development), so cross-origin
// access is off unless CORS_ORIGIN lists the origins that may call the API. A '*' must be asked for explicitly.
const ALLOWED_ORIGIN = (process.env.CORS_ORIGIN ?? 'http://localhost:5173')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean)
if (ALLOWED_ORIGIN.includes('*')) {
  console.warn('CORS_ORIGIN contains "*": any website can call this API from a browser. List the real origins instead.')
}

const app = express()
app.disable('x-powered-by')
// Number of proxies in front of the API (Caddy in production, the Vite proxy in development); needed so rate limits
// count each visitor and not the proxy.
app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS ?? 1))
app.use(helmet())
app.use(cors({ origin: ALLOWED_ORIGIN.includes('*') ? true : ALLOWED_ORIGIN }))

// Patient data must never be kept by a browser cache or a shared proxy.
app.use('/api', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store')
  next()
})

/** Per-visitor request cap, to slow down abuse, guessing and runaway cloud costs (OCR and storage are paid per call). */
const limit = (perMinute: number) =>
  rateLimit({
    windowMs: 60_000,
    limit: perMinute,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'too_many_requests' },
  })
app.use('/api', limit(300))
app.use('/api/ocr', limit(30))
app.use('/api/amala', limit(30))
app.post('/api/sessions', limit(20))
app.put('/api/sessions/:sessionId/documents/:documentType/pdf', limit(20))
app.post('/api/sessions/:sessionId/submit', limit(10))
app.post('/api/sessions/:sessionId/eligibility', limit(10))

// Card photos are far bigger than the 1mb default, so the OCR route gets its own parser, mounted first.
app.use('/api/ocr', express.json({ limit: '12mb' }), ocrRouter)
app.use(express.json({ limit: '1mb' }))

app.get('/health', (_req, res) => {
  res.json({ status: 'ok' })
})
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok' })
})

app.use('/api/sessions/:sessionId', requireValidSessionId)
app.use('/api/sessions', sessionsRouter)
// Mounted before the documents router: its own raw parser takes PDFs up to 100MB.
app.use('/api/sessions/:sessionId/documents/:documentType/pdf', documentPdfsRouter)
app.use('/api/sessions/:sessionId/documents', documentsRouter)
app.use('/api/sessions/:sessionId/bed-preferences', bedPreferencesRouter)
app.use('/api/sessions/:sessionId/submit', submissionRouter)
app.use('/api/sessions/:sessionId/eligibility', eligibilityRouter)
app.use('/api/amala', amalaRouter)

app.use(errorMiddleware)

app.listen(PORT, () => {
  console.log(`API listening on http://localhost:${PORT}`)
})
