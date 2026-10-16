import { createHash, timingSafeEqual } from 'node:crypto'
import type { NextFunction, Request, Response } from 'express'

// Staff-only routes (/api/amala) need `Authorization: Bearer <STAFF_API_KEY>`. Patient routes don't.
const MIN_KEY_LENGTH = 32

function digest(value: string): Buffer {
  // Hashing both sides first gives equal-length buffers, so the compare leaks neither content nor length.
  return createHash('sha256').update(value, 'utf8').digest()
}

function configuredKeyDigest(): Buffer | null {
  const key = process.env.STAFF_API_KEY?.trim()
  if (!key || key.length < MIN_KEY_LENGTH) return null
  return digest(key)
}

export function isStaffAuthConfigured(): boolean {
  return configuredKeyDigest() !== null
}

function bearerToken(req: Request): string | null {
  const header = req.headers.authorization
  if (!header) return null
  const match = /^Bearer\s+(.+)$/i.exec(header.trim())
  return match?.[1]?.trim() || null
}

export function isStaff(res: Response): boolean {
  return res.locals.staff === true
}

export function requireStaff(req: Request, res: Response, next: NextFunction): void {
  res.setHeader('Cache-Control', 'no-store')
  const expected = configuredKeyDigest()
  if (!expected) {
    // Fails closed: without a usable key nobody gets in.
    res.status(503).json({ error: 'staff_auth_not_configured' })
    return
  }
  const token = bearerToken(req)
  if (!token || !timingSafeEqual(digest(token), expected)) {
    res.setHeader('WWW-Authenticate', 'Bearer')
    res.status(401).json({ error: 'unauthorized' })
    return
  }
  res.locals.staff = true
  next()
}
