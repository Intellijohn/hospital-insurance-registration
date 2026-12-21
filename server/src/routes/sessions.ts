import { Router } from 'express'
import { z } from 'zod'
import { prisma } from '../prismaClient.js'
import { asyncHandler, HttpError } from '../lib/errors.js'
import { serializeSession } from '../lib/serialize.js'
import { activeDraft, clearCookie, issueCookie, newDraft, readDraft, renewDraft, revoked } from '../lib/draftAccess.js'

export const sessionsRouter = Router()

const includeRelations = { documents: true, bedPreferences: true } as const

export const recoverDraft = asyncHandler(async (req, res) => {
  const draft = readDraft(req)
  if (!draft) {
    res.json(null)
    return
  }
  const { id } = draft.where
  await renewDraft(req, res, id)
  const session = await prisma.session.findFirst({ where: activeDraft(req, id), include: includeRelations })
  res.json(session ? serializeSession(session) : null)
})

sessionsRouter.post('/', asyncHandler(async (req, res) => {
  const { language } = z.object({ language: z.enum(['en', 'ml']) }).strict().parse(req.body)
  const previous = readDraft(req)
  const draft = newDraft()
  const session = await prisma.$transaction(async (tx) => {
    if (previous) await tx.session.updateMany({ where: previous.where, data: revoked })
    return tx.session.create({ data: { ...draft.data, language }, include: includeRelations })
  })
  issueCookie(res, draft.token)
  res.status(201).json(serializeSession(session))
}))

sessionsRouter.post('/:sessionId/activity', asyncHandler(async (req, res) => {
  await renewDraft(req, res, req.params.sessionId as string)
  res.json({ ok: true })
}))

sessionsRouter.delete('/:sessionId', asyncHandler(async (req, res) => {
  await prisma.session.updateMany({ where: activeDraft(req, req.params.sessionId as string), data: revoked })
  clearCookie(res)
  res.json({ ok: true })
}))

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
