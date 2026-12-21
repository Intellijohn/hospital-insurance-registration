import type { BedPreferenceRecord, DocumentRecord, DocumentTypeId, LanguageCode, RelationToPatient, SessionState } from '@/types'
import { ApiError, apiRequest } from './httpClient'

export type Draft = SessionState & { sessionId: string; bedPreferencesConfirmed: boolean }

export async function recoverDraft(signal: AbortSignal) {
  try {
    return await apiRequest<Draft | null>('/api/draft', { method: 'POST', signal })
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null
    throw error
  }
}

export function createDraft(language: LanguageCode) {
  return apiRequest<Draft>('/api/sessions', { method: 'POST', body: JSON.stringify({ language }) })
}

export function reportActivity(id: string) {
  return apiRequest('/api/sessions/' + id + '/activity', { method: 'POST' })
}

export function revokeDraft(id: string) {
  return apiRequest('/api/sessions/' + id, { method: 'DELETE' })
}

export async function syncSessionLanguage(sessionId: string, language: LanguageCode): Promise<void> {
  await apiRequest(`/api/sessions/${sessionId}`, {
    method: 'PATCH',
    body: JSON.stringify({ language }),
  })
}

export async function syncContactInfo(
  sessionId: string,
  contactPhone: string,
  contactRelation: RelationToPatient,
  contactSignature: string | null,
): Promise<void> {
  await apiRequest(`/api/sessions/${sessionId}`, {
    method: 'PATCH',
    body: JSON.stringify({ contactPhone, contactRelation, contactSignature: contactSignature ?? undefined }),
  })
}

export async function syncDocumentResult(
  sessionId: string,
  documentType: DocumentTypeId,
  record: Pick<DocumentRecord, 'status' | 'captureMethod' | 'capturedAt' | 'rejection' | 'extractedFields' | 'documentReference'>,
): Promise<void> {
  await apiRequest(`/api/sessions/${sessionId}/documents/${documentType}`, {
    method: 'PUT',
    body: JSON.stringify(record),
  })
}

export async function syncBedPreferences(
  sessionId: string,
  preferences: BedPreferenceRecord[],
  confirmed: boolean,
): Promise<void> {
  await apiRequest(`/api/sessions/${sessionId}/bed-preferences`, {
    method: 'PUT',
    body: JSON.stringify({ preferences, confirmed }),
  })
}
