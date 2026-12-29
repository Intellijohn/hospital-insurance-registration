import { createHash, timingSafeEqual } from 'node:crypto'
import { isIP } from 'node:net'
import type { Request } from 'express'
import { ipKeyGenerator, rateLimit } from 'express-rate-limit'
import { readDraft } from './draftAccess.js'

/*
 * Everyone on the hospital Wi-Fi shares one public IP address, so an address is not a person. The strict limits
 * therefore count each registration (its verified draft cookie), and the per-address limits are only a high ceiling
 * against one source flooding the API or running up OCR and storage costs.
 *
 * Counts are kept in memory: each running copy of the API counts on its own.
 */

const MIN_SECRET_LENGTH = 32
const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest()

/**
 * The visitor's IP address. Our Cloudflare Worker reports it in X-Intake-Client-IP and proves itself with
 * PROXY_SECRET. The API is also reachable directly, so without that proof the header is ignored and the address
 * reported by the nearest proxy (`trust proxy`) is used, which a caller cannot choose.
 */
export function clientIp(req: Request): string {
  const secret = process.env.PROXY_SECRET?.trim()
  const proof = req.get('X-Intake-Proxy-Secret')
  const reported = req.get('X-Intake-Client-IP')
  if (
    secret && secret.length >= MIN_SECRET_LENGTH && proof && reported && isIP(reported) &&
    timingSafeEqual(digest(proof), digest(secret))
  ) {
    return reported
  }
  return req.ip ?? 'unknown'
}

const limiter = (perMinute: number, keyGenerator: (req: Request) => string) =>
  rateLimit({
    windowMs: 60_000,
    limit: perMinute,
    keyGenerator,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'too_many_requests' },
  })

/** Ceiling for one public IP address, shared by everyone behind it. */
export const perAddress = (perMinute: number) => limiter(perMinute, (req) => ipKeyGenerator(clientIp(req)))

/** Limit for one registration. Mount only after the draft cookie is verified, or a made-up cookie gets a fresh count. */
export const perRegistration = (perMinute: number) =>
  limiter(perMinute, (req) => {
    const draft = readDraft(req)
    if (!draft) throw new Error('perRegistration must run after the draft check')
    return draft.where.id
  })
