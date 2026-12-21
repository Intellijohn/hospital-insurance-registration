import type { NextFunction, Request, Response } from 'express'

// Public resource identifier only. The draft cookie separately authorizes access.
export const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{16,100}$/

export function requireValidSessionId(req: Request, res: Response, next: NextFunction): void {
  const sessionId = req.params.sessionId
  if (typeof sessionId !== 'string' || !SESSION_ID_PATTERN.test(sessionId)) {
    res.status(400).json({ error: 'invalid_session_id' })
    return
  }
  next()
}
