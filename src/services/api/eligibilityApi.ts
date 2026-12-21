import { apiRequest } from './httpClient'

export type EligibilityStatus = 'eligible' | 'not_eligible' | 'not_found' | 'unavailable'

/** Same rule as the server: the characters and length of the MEDISEP IDs read off cards. */
export const isCheckableMedisepId = (value: string) => /^[A-Za-z0-9][A-Za-z0-9\-/ ]{3,25}$/.test(value.trim())

/** Same rule as the server: "1234 5678" and "12345678" are the same ID. */
export const normalizeMedisepId = (value: string) => value.replace(/\s+/g, '').toUpperCase()

export async function checkEligibility(sessionId: string, medisepId: string): Promise<EligibilityStatus> {
  const { status } = await apiRequest<{ status: EligibilityStatus }>(`/api/sessions/${sessionId}/eligibility`, {
    method: 'POST',
    body: JSON.stringify({ medisepId: medisepId.trim() }),
  })
  return status
}
