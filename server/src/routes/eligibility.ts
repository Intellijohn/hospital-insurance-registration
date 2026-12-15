import { Router } from 'express'
import { z } from 'zod'
import { prisma } from '../prismaClient.js'
import { asyncHandler, HttpError } from '../lib/errors.js'
import { checkEligibility, normalizeMedisepId } from '../lib/eligibility.js'

export const eligibilityRouter = Router({ mergeParams: true })

// Same characters and length as the MEDISEP IDs the app reads off cards.
const eligibilitySchema = z.object({ medisepId: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9\-/ ]{3,25}$/) })

// POST, with the ID in the body, so it never ends up in a URL or an access log.
eligibilityRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const { sessionId } = req.params as { sessionId: string }
    const { medisepId } = eligibilitySchema.parse(req.body)

    const session = await prisma.session.findUnique({ where: { id: sessionId }, select: { id: true } })
    if (!session) throw new HttpError(404, 'session_not_found')

    const status = await checkEligibility(medisepId)
    // Only an "eligible" answer is remembered: submission is refused unless the submitted ID is the one recorded here.
    if (status === 'eligible') {
      const record = { medisepId: normalizeMedisepId(medisepId), checkedAt: new Date() }
      await prisma.sessionEligibility.upsert({ where: { sessionId }, create: { sessionId, ...record }, update: record })
    }
    res.json({ status })
  }),
)
