import type { NextFunction, Request, RequestHandler, Response } from 'express'
import { ZodError } from 'zod'

export class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export function asyncHandler(handler: (req: Request, res: Response) => Promise<void>): RequestHandler {
  return (req, res, next) => {
    handler(req, res).catch(next)
  }
}

export function errorMiddleware(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message })
    return
  }
  // A request that fails its schema is the caller's mistake: a plain 400, without echoing the details back.
  if (err instanceof ZodError) {
    res.status(400).json({ error: 'invalid_request' })
    return
  }
  // Body-parser errors (e.g. 413 for a PDF over the size limit) carry a safe-to-show status and type.
  const parserError = err as { expose?: boolean; status?: number; type?: string }
  if (parserError.expose && typeof parserError.status === 'number' && parserError.status < 500) {
    res.status(parserError.status).json({ error: parserError.type ?? 'bad_request' })
    return
  }
  console.error(err)
  res.status(500).json({ error: 'internal_error' })
}
