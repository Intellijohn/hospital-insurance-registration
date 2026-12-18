import type { BedPreferenceRecord, DocumentRecord, DocumentTypeId, LanguageCode, RelationToPatient } from '@/types'
import { apiRequest } from './httpClient'

let registration: { id: string; ready: Promise<void> } | undefined

export function registerSession(sessionId: string): Promise<void> {
  if (registration?.id === sessionId) return registration.ready
  const ready = apiRequest<void>('/api/sessions', {
    method: 'POST',
    body: JSON.stringify({ sessionId }),
  }).finally(() => {
    if (registration?.ready === ready) registration = undefined
  })
  registration = { id: sessionId, ready }
  return ready
}

export async function syncSessionLanguage(sessionId: string, language: LanguageCode): Promise<void> {
  if (registration?.id === sessionId) await registration.ready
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
  if (registration?.id === sessionId) await registration.ready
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
