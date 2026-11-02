import { Router } from 'express'
import { z } from 'zod'
import { prisma } from '../prismaClient.js'
import { asyncHandler, HttpError } from '../lib/errors.js'
import { serializeSession } from '../lib/serialize.js'
import { SESSION_ID_PATTERN } from '../lib/sessionId.js'

export const sessionsRouter = Router()

const includeRelations = { documents: true, bedPreferences: true } as const

const createSessionSchema = z.object({
  sessionId: z.string().regex(SESSION_ID_PATTERN),
})

sessionsRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const { sessionId } = createSessionSchema.parse(req.body)

    // Registering is idempotent, but two requests for a new session at once (the browser registers it from more than one
    // place) can both try to create it; the loser hits the unique constraint and simply reads what the winner created.
    const register = () =>
      prisma.session.upsert({
        where: { id: sessionId },
        update: {},
        // The app starts in English, and the browser only reports the language when it changes.
        create: { id: sessionId, language: 'en' },
        include: includeRelations,
      })
    const session = await register().catch((error: { code?: string }) => {
      if (error?.code === 'P2002') return register()
      throw error
    })

    res.status(200).json(serializeSession(session))
  }),
)

sessionsRouter.get(
  '/:sessionId',
  asyncHandler(async (req, res) => {
    const sessionId = req.params.sessionId as string
    const session = await prisma.session.findUnique({
      where: { id: sessionId },
      include: includeRelations,
    })
    if (!session) throw new HttpError(404, 'session_not_found')
    res.json(serializeSession(session))
  }),
)

const patchSessionSchema = z.object({
  language: z.enum(['en', 'ml']).optional(),
  contactPhone: z.string().min(1).optional(),
  contactRelation: z.enum(['self', 'spouse', 'parent', 'child', 'sibling', 'relative', 'other']).optional(),
  // PNG data URL from the signature pad; capped well under the 1mb body limit.
  contactSignature: z.string().regex(/^data:image\/png;base64,/).max(300_000).optional(),
})

sessionsRouter.patch(
  '/:sessionId',
  asyncHandler(async (req, res) => {
    const sessionId = req.params.sessionId as string
    const patch = patchSessionSchema.parse(req.body)

    const existing = await prisma.session.findUnique({ where: { id: sessionId }, select: { id: true } })
    if (!existing) throw new HttpError(404, 'session_not_found')

    const session = await prisma.session.update({
      where: { id: sessionId },
      data: patch,
      include: includeRelations,
    })

    res.json(serializeSession(session))
  }),
)
