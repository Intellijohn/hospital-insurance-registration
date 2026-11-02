import type { NextFunction, Request, Response } from 'express'

/**
 * A session ID is the only thing that protects a patient's data on the patient routes, so it must be long enough
 * not to be guessed. The app makes 128-bit random IDs; this accepts anything of at least 16 URL-safe characters and
 * refuses short or odd ones before they reach the database or a blob name.
 */
export const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{16,100}$/

export function requireValidSessionId(req: Request, res: Response, next: NextFunction): void {
  const sessionId = req.params.sessionId
  if (typeof sessionId !== 'string' || !SESSION_ID_PATTERN.test(sessionId)) {
    res.status(400).json({ error: 'invalid_session_id' })
    return
  }
  next()
}
