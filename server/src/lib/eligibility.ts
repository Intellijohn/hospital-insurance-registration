/**
 * Outcome of a MEDISEP eligibility lookup. `unavailable` means nobody could be asked (no source connected, or it is
 * down); it must never be shown as a "no".
 */
export type EligibilityStatus = 'eligible' | 'not_eligible' | 'not_found' | 'unavailable'

/**
 * The form an ID is stored and compared in, so "1234 5678" checked and "12345678" submitted count as the same ID.
 * The app uses the same rule (src/services/api/eligibilityApi.ts).
 */
export const normalizeMedisepId = (medisepId: string) => medisepId.replace(/\s+/g, '').toUpperCase()

/** Looks one MEDISEP ID up in an eligibility source (insurer/TPA API, beneficiary table, …). */
export type EligibilityProvider = (medisepId: string) => Promise<Exclude<EligibilityStatus, 'unavailable'>>

// The Azure automation drives the MEDISEP portal and took about 65 s in testing, plus up to ~20 s to wake from idle.
const ELIGIBILITY_TIMEOUT_MS = 90_000
const ANSWERS = new Set<string>(['eligible', 'not_eligible', 'not_found'])

/**
 * A failure talking to the eligibility service. Its message is a fixed, safe description (HTTP status, "bad
 * response"), never the ID or anything the portal sent back, so it can be logged as is.
 */
class EligibilityServiceError extends Error {
  override name = 'EligibilityServiceError'
}

/**
 * Asks the MEDISEP eligibility service: POST `${baseUrl}/verify` with `{ medisepId }` and a bearer token. Only a 2xx
 * answer of `{ "status": "eligible" | "not_eligible" | "not_found" }` counts; anything else (other status codes,
 * other values, non-JSON, a timeout, a network error) throws, and `checkEligibility` turns that into `unavailable`.
 */
export function createHttpEligibilityProvider(
  baseUrl: string,
  token: string,
  timeoutMs = ELIGIBILITY_TIMEOUT_MS,
): EligibilityProvider {
  const url = `${baseUrl.replace(/\/+$/, '')}/verify`
  return async (medisepId) => {
    const response = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ medisepId }),
      // Never re-send the token and the ID somewhere the service points us to.
      redirect: 'error',
      // Covers reading the body too, not just the headers.
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!response.ok) {
      // Drain the body so the connection is released; its content is not used or logged.
      await response.body?.cancel().catch(() => {})
      throw new EligibilityServiceError(`HTTP ${response.status}`)
    }

    let body: unknown
    try {
      body = await response.json()
    } catch (error) {
      if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) throw error
      throw new EligibilityServiceError('response is not JSON')
    }
    const status = typeof body === 'object' && body !== null ? (body as { status?: unknown }).status : undefined
    if (typeof status !== 'string' || !ANSWERS.has(status)) {
      throw new EligibilityServiceError('unexpected response')
    }
    return status as Exclude<EligibilityStatus, 'unavailable'>
  }
}

/** The configured service, or null (every check answers `unavailable`) while its URL or token is not set. */
function configuredProvider(): EligibilityProvider | null {
  const baseUrl = process.env.MEDISEP_ELIGIBILITY_SERVICE_URL?.trim()
  const token = process.env.MEDISEP_ELIGIBILITY_SERVICE_TOKEN?.trim()
  return baseUrl && token ? createHttpEligibilityProvider(baseUrl, token) : null
}

const provider = configuredProvider()

export async function checkEligibility(
  medisepId: string,
  lookup: EligibilityProvider | null = provider,
): Promise<EligibilityStatus> {
  if (!lookup) return 'unavailable'
  try {
    return await lookup(medisepId)
  } catch (error) {
    // The ID is patient data and the portal's reply may echo it, so only what kind of failure it was is logged.
    const reason =
      error instanceof EligibilityServiceError
        ? error.message
        : error instanceof Error
          ? error.name // TimeoutError, TypeError (network), …
          : 'unknown error'
    console.error('[eligibility] lookup failed:', reason)
    return 'unavailable'
  }
}
