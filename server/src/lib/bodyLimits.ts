import express, { type RequestHandler } from 'express'
import { ipKeyGenerator } from 'express-rate-limit'
import { MAX_DOCUMENT_PDF_BYTES } from './constants.js'
import { clientIp } from './rateLimits.js'

/*
 * A request body sits in memory until its request is finished, and a sender can leave an upload hanging. Without a
 * ceiling, a few visitors holding large uploads open could use up the API's memory and stop it for everyone.
 *
 * Every body is therefore read through a pool. A pool caps the memory in use at once, in total and for one public
 * address (kept below the total, so one source can't take it all). Over the cap the API answers 503, which the app
 * shows as "try again". Uploads that stall or take too long are dropped. Like the rate limits, each running copy of
 * the API counts on its own.
 */

const MB = 1024 * 1024
/** How long a sender whose upload was refused gets to notice the answer before the connection is cut. */
const REFUSED_GRACE_MS = 2000

export class BodyPool {
  private used = 0
  private readonly usedByAddress = new Map<string, number>()
  constructor(private readonly total: number, private readonly perAddress: number) {}

  take(address: string, bytes: number): boolean {
    const mine = this.usedByAddress.get(address) ?? 0
    if (this.used + bytes > this.total || mine + bytes > this.perAddress) return false
    this.used += bytes
    this.usedByAddress.set(address, mine + bytes)
    return true
  }

  release(address: string, bytes: number): void {
    if (!bytes) return
    this.used -= bytes
    const mine = (this.usedByAddress.get(address) ?? 0) - bytes
    if (mine > 0) this.usedByAddress.set(address, mine)
    else this.usedByAddress.delete(address)
  }
}

interface BodyOptions {
  type: string
  parser: RequestHandler
  pool: BodyPool
  /** How many times over the body is held at its peak (received pieces, joined copy, parsed text). */
  copies: number
  /** Longest pause between two pieces of the body, and longest time for the whole body. */
  idleMs: number
  maxMs: number
}

/** Runs a body parser while counting what it holds. Requests of another type, or without a body, pass straight on. */
export function limitedBody({ type, parser, pool, copies, idleMs, maxMs }: BodyOptions): RequestHandler {
  return (req, res, next) => {
    if (!req.is(type) || req.readableEnded) {
      next()
      return
    }
    const address = ipKeyGenerator(clientIp(req))
    let held = 0
    let stopped = false

    const stop = (status: number, error: string) => {
      if (stopped || res.headersSent) return
      stopped = true
      res.status(status).json({ error })
    }
    const idle = setTimeout(() => stop(408, 'upload_stalled'), idleMs)
    const deadline = setTimeout(() => stop(408, 'upload_too_slow'), maxMs)
    const clearTimers = () => {
      clearTimeout(idle)
      clearTimeout(deadline)
    }

    // The parser starts reading in this same tick, so counting here doesn't make it miss anything.
    req.on('data', (chunk: Buffer) => {
      if (stopped) return
      idle.refresh()
      const cost = chunk.length * copies
      if (pool.take(address, cost)) held += cost
      else stop(503, 'server_busy')
    })
    req.once('end', clearTimers)
    // The body stays in memory until it has been answered and has stopped arriving, so it counts until both are done.
    let open = 2
    const closed = () => {
      if (--open === 0) pool.release(address, held)
    }
    req.once('close', closed)
    res.once('close', () => {
      clearTimers()
      closed()
      if (req.complete) return
      // Answered before the whole body came in. Cutting the connection now could lose the answer on its way, so the
      // rest is thrown away for a moment first.
      req.removeAllListeners('data')
      req.resume()
      setTimeout(() => req.destroy(), REFUSED_GRACE_MS).unref()
    })

    parser(req, res, (error?: unknown) => {
      if (!stopped) next(error)
    })
  }
}

const uploads = new BodyPool(200 * MB, 150 * MB)
const details = new BodyPool(50 * MB, 40 * MB)

// Compressed bodies are refused (inflate: false): they would take more memory than was counted. The app sends none.
const json = (limit: string, pool: BodyPool, idleMs: number, maxMs: number) =>
  limitedBody({
    type: 'application/json',
    parser: express.json({ limit, inflate: false }),
    pool,
    copies: 3,
    idleMs,
    maxMs,
  })

/** Only a language choice, and sent before there is a registration to check. */
export const startBody = json('10kb', details, 10_000, 20_000)
export const detailsBody = json('1mb', details, 10_000, 30_000)
export const photoBody = json('12mb', uploads, 15_000, 120_000)
export const pdfBody = limitedBody({
  type: 'application/pdf',
  parser: express.raw({ type: 'application/pdf', limit: MAX_DOCUMENT_PDF_BYTES, inflate: false }),
  pool: uploads,
  copies: 2,
  idleMs: 15_000,
  maxMs: 180_000,
})
