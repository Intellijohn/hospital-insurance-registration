/**
 * Outcome of a MEDISEP eligibility lookup. `unavailable` means nobody could be asked (no source connected, or it is
 * down); it must never be shown as a "no".
 */
export type EligibilityStatus = 'eligible' | 'not_eligible' | 'not_found' | 'unavailable'

/** Looks one MEDISEP ID up in an eligibility source (insurer/TPA API, beneficiary table, …). */
export type EligibilityProvider = (medisepId: string) => Promise<Exclude<EligibilityStatus, 'unavailable'>>

// No eligibility source is connected yet. Set the real lookup here; the route and the app already handle every outcome.
const provider: EligibilityProvider | null = null as EligibilityProvider | null

export async function checkEligibility(
  medisepId: string,
  lookup: EligibilityProvider | null = provider,
): Promise<EligibilityStatus> {
  if (!lookup) return 'unavailable'
  try {
    return await lookup(medisepId)
  } catch (error) {
    // The ID is patient data, so only the failure is logged.
    console.error('[eligibility] lookup failed:', error instanceof Error ? error.name : 'unknown error')
    return 'unavailable'
  }
}
