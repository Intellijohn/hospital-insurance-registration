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

/**
 * An error as it may be logged: its kind, code, status and where in the code it happened. The message and other
 * properties are left out because they can hold patient data. A storage error, for example, includes the PDF's
 * address, which is made of the patient's MEDISEP ID and first name. Our own HttpError messages are fixed texts.
 */
export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return `${typeof error} thrown`
  const { code, statusCode } = error as { code?: unknown; statusCode?: unknown }
  const parts = [/^\w{1,60}$/.test(error.name) ? error.name : 'Error']
  if (error instanceof HttpError) parts.push(error.message)
  if (typeof code === 'string' && /^[\w.-]{1,60}$/.test(code)) parts.push(`code=${code}`)
  if (typeof statusCode === 'number') parts.push(`status=${statusCode}`)
  // The stack starts with the name and message, which may span lines, so those go before the locations are picked out.
  const stack = (error.stack ?? '').replace(error.name, '').replace(error.message, '')
  const locations = stack.split('\n').filter((line) => /^\s+at .*:\d+:\d+\)?$/.test(line))
  return [parts.join(' '), ...locations.slice(0, 8)].join('\n')
}

export function errorMiddleware(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  // The path holds only our own IDs. Without it, a storage error wouldn't show which step failed.
  const describe = () => `[api] ${req.method} ${req.originalUrl.split('?')[0]}: ${describeError(err)}`
  // Too late for an error answer (e.g. a download that broke halfway): cut it off so it isn't taken as complete.
  if (res.headersSent) {
    console.error(describe())
    res.destroy()
    return
  }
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
  console.error(describe())
  res.status(500).json({ error: 'internal_error' })
}
