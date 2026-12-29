import express from 'express'
import { pathToFileURL } from 'node:url'
import cors from 'cors'
import helmet from 'helmet'
import { recoverDraft, sessionsRouter } from './routes/sessions.js'
import { requireCookieDraft, requireDraft, requireIntakeClient } from './lib/draftAccess.js'
import { documentsRouter } from './routes/documents.js'
import { documentPdfsRouter } from './routes/documentPdfs.js'
import { bedPreferencesRouter } from './routes/bedPreferences.js'
import { submissionRouter } from './routes/submission.js'
import { eligibilityRouter } from './routes/eligibility.js'
import { ocrRouter } from './routes/ocr.js'
import { amalaRouter } from './routes/amala.js'
import { errorMiddleware } from './lib/errors.js'
import { assertEncryptionConfigured } from './lib/encryption.js'
import { isStaffAuthConfigured, requireStaff } from './lib/staffAuth.js'
import { requireValidSessionId } from './lib/sessionId.js'
import { perAddress, perRegistration } from './lib/rateLimits.js'
import { detailsBody, photoBody, startBody } from './lib/bodyLimits.js'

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
// Production uses a single origin. Allow explicit development origins only.
const ALLOWED_ORIGIN = (process.env.CORS_ORIGIN ?? 'http://localhost:5173')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean)
if (ALLOWED_ORIGIN.includes('*')) {
  console.warn('Ignoring wildcard CORS_ORIGIN for credentialed requests.')
}

export const app = express()
app.disable('x-powered-by')
// Proxies directly in front of the API that set X-Forwarded-For: Caddy, the Vite proxy or Azure's ingress, so 1.
// Don't count the Cloudflare Worker: it reports the visitor's address separately (see lib/rateLimits.ts).
app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS ?? 1))
app.use(helmet())
app.use(cors({ origin: ALLOWED_ORIGIN.filter((origin) => origin !== '*'), credentials: process.env.NODE_ENV !== 'production' }))

// Patient data must never be kept by a browser cache or a shared proxy.
app.use('/api', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store')
  next()
})

// Requests per minute. See lib/rateLimits.ts for why patients are not limited by address alone.
app.use('/api', perAddress(3000))
app.use('/api/amala', perAddress(30))

app.use(['/api/sessions', '/api/ocr', '/api/draft'], requireIntakeClient)
// Each route reads its body only after its access check, so strangers can't make the API hold large bodies in memory.
// See lib/bodyLimits.ts for the memory ceilings.
app.use('/api/ocr', requireCookieDraft, perRegistration(15), perAddress(300), photoBody, ocrRouter)
app.post('/api/sessions', perAddress(120), startBody)

app.get('/health', (_req, res) => {
  res.json({ status: 'ok' })
})
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok' })
})

app.post('/api/draft', recoverDraft)
app.use('/api/sessions/:sessionId', requireValidSessionId, requireDraft, perRegistration(300), detailsBody)
app.put('/api/sessions/:sessionId/documents/:documentType/pdf', perRegistration(20), perAddress(300))
app.post('/api/sessions/:sessionId/submit', perRegistration(10))
// Each check signs in to the MEDISEP portal, and unlimited checks would let someone guess valid IDs.
app.post('/api/sessions/:sessionId/eligibility', perRegistration(5), perAddress(40))
app.use('/api/sessions', sessionsRouter)
// Mounted before the documents router: its own parser takes PDFs up to 25MB.
app.use('/api/sessions/:sessionId/documents/:documentType/pdf', documentPdfsRouter)
app.use('/api/sessions/:sessionId/documents', documentsRouter)
app.use('/api/sessions/:sessionId/bed-preferences', bedPreferencesRouter)
app.use('/api/sessions/:sessionId/submit', submissionRouter)
app.use('/api/sessions/:sessionId/eligibility', eligibilityRouter)
app.use('/api/amala', requireStaff, detailsBody, amalaRouter)

app.use(errorMiddleware)

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  app.listen(PORT, () => console.log(`API listening on http://localhost:${PORT}`))
}
