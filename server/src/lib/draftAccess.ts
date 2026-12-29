import { createHash, randomBytes } from 'node:crypto'
import type { NextFunction, Request, Response } from 'express'
import { prisma } from '../prismaClient.js'
import { HttpError } from './errors.js'

const COOKIE = '__Host-intake'
const IDLE_MS = 15 * 60_000
const cookieOptions = { httpOnly: true, secure: true, sameSite: 'strict', path: '/' } as const
const hash = (secret: string) => createHash('sha256').update(secret).digest('hex')
export const revoked = { draftTokenHash: null, draftExpiresAt: null }

// Require a non-simple request even on browsers without Fetch Metadata.
export function requireIntakeClient(req: Request, res: Response, next: NextFunction) {
  const site = req.get('Sec-Fetch-Site')
  const developmentProxy = site === 'same-site' && process.env.NODE_ENV !== 'production'
  if (req.get('X-Intake-Request') !== '1' || (site && site !== 'same-origin' && !developmentProxy)) {
    res.status(403).json({ error: 'invalid_request_origin' })
    return
  }
  next()
}

export function newDraft() {
  const id = 'session-' + randomBytes(16).toString('hex')
  const secret = randomBytes(32).toString('hex')
  return {
    token: id + '.' + secret,
    data: { id, draftTokenHash: hash(secret), draftExpiresAt: new Date(Date.now() + IDLE_MS) },
  }
}

export function readDraft(req: Request) {
  const prefix = COOKIE + '='
  const token = req.get('cookie')?.split(/;\s*/).find((part) => part.startsWith(prefix))?.slice(prefix.length)
  const match = token?.match(/^(session-[a-f0-9]{32})\.([a-f0-9]{64})$/)
  if (!token || !match?.[1] || !match[2]) return null
  return { token, where: { id: match[1], draftTokenHash: hash(match[2]) } }
}

export function issueCookie(res: Response, token: string) {
  res.cookie(COOKIE, token, { ...cookieOptions, maxAge: IDLE_MS })
}

export function clearCookie(res: Response) {
  res.clearCookie(COOKIE, cookieOptions)
}

export function activeDraft(req: Request, id: string) {
  const draft = readDraft(req)
  if (!draft || draft.where.id !== id) throw new HttpError(401, 'draft_expired')
  return { ...draft.where, draftExpiresAt: { gt: new Date() }, submissionStatus: { not: 'submitted' as const } }
}

export async function checkDraft(req: Request, id: string) {
  const session = await prisma.session.findFirst({ where: activeDraft(req, id), select: { id: true } })
  if (!session) throw new HttpError(401, 'draft_expired')
}

export async function requireDraft(req: Request, _res: Response, next: NextFunction) {
  await checkDraft(req, req.params.sessionId as string)
  next()
}

/** For routes without a session ID in the URL: the cookie itself must belong to an active draft. */
export async function requireCookieDraft(req: Request, _res: Response, next: NextFunction) {
  const draft = readDraft(req)
  if (!draft) throw new HttpError(401, 'draft_expired')
  await checkDraft(req, draft.where.id)
  next()
}

// Only explicit user activity and recovery extend the deadline. An expired token
// cannot be revived by a delayed request or by other writes to the session.
export async function renewDraft(req: Request, res: Response, id: string) {
  const result = await prisma.session.updateMany({
    where: activeDraft(req, id),
    data: { draftExpiresAt: new Date(Date.now() + IDLE_MS) },
  })
  if (!result.count) throw new HttpError(401, 'draft_expired')
  issueCookie(res, readDraft(req)!.token)
}
