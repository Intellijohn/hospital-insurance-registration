import type { Draft } from '@/services/api/sessionApi'
import { create } from 'zustand'
import { DOCUMENT_CHECKLIST } from '@/utils/documentMeta'
import { BED_PREFERENCE_DEFAULT_ORDER } from '@/utils/bedPreferenceMeta'
import type {
  CapturedFile,
  CapturedSideResult,
  DocumentSide,
  BedPreferenceId,
  BedPreferenceRecord,
  DocumentRecord,
  DocumentTypeId,
  LanguageCode,
  RelationToPatient,
  SubmissionResult,
  SubmissionStatus,
} from '@/types'

function createDefaultDocuments(): Record<DocumentTypeId, DocumentRecord> {
  return Object.fromEntries(
    DOCUMENT_CHECKLIST.map((doc) => [
      doc.id,
      { documentType: doc.id, status: 'not_uploaded', version: 0 } satisfies DocumentRecord,
    ]),
  ) as Record<DocumentTypeId, DocumentRecord>
}

function createDefaultBedPreferences(): BedPreferenceRecord[] {
  return BED_PREFERENCE_DEFAULT_ORDER.map((item, index) => ({ id: item.id, rank: index + 1 }))
}

function generateId(prefix: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  const random = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${prefix}-${random}`
}

// History entries carry only an opaque ID. Keep the latest capture in memory.
interface Capture {
  file?: CapturedFile
  side?: DocumentSide
  front?: CapturedSideResult
}

interface SessionStore {
  capture: (Capture & { id: string }) | null
  stageCapture: (capture: Capture) => { captureId: string }
  sessionId: string | null
  createdAt: string | null
  language: LanguageCode | null
  contactPhone: string | null
  contactRelation: RelationToPatient | null
  contactSignature: string | null
  documents: Record<DocumentTypeId, DocumentRecord>
  bedPreferences: BedPreferenceRecord[]
  bedPreferencesConfirmed: boolean
  submissionStatus: SubmissionStatus
  submissionResult: SubmissionResult | null

  restoreDraft: (draft: Draft) => void
  setLanguage: (language: LanguageCode) => void
  setContactInfo: (phone: string, relation: RelationToPatient, signature: string) => void
  setDocumentProcessing: (documentType: DocumentTypeId) => void
  setDocumentResult: (documentType: DocumentTypeId, patch: Partial<DocumentRecord>) => void
  clearDocument: (documentType: DocumentTypeId) => void
  setBedPreferenceRank: (rank: number, id: BedPreferenceId) => void
  /** Replace the whole ranking; `ids` is most preferred first. */
  setBedPreferenceOrder: (ids: BedPreferenceId[]) => void
  confirmBedPreferences: () => void
  setSubmissionStatus: (status: SubmissionStatus) => void
  setSubmissionResult: (result: SubmissionResult) => void
  resetSession: () => void
}

const initialState = {
  capture: null,
  sessionId: null as string | null,
  createdAt: null as string | null,
  language: null as LanguageCode | null,
  contactPhone: null as string | null,
  contactRelation: null as RelationToPatient | null,
  contactSignature: null as string | null,
  documents: createDefaultDocuments(),
  bedPreferences: createDefaultBedPreferences(),
  bedPreferencesConfirmed: false,
  submissionStatus: 'idle' as SubmissionStatus,
  submissionResult: null as SubmissionResult | null,
}

export const useSessionStore = create<SessionStore>()((set) => ({
  ...initialState,

  restoreDraft: (draft) => set({ ...initialState, ...draft }),

  stageCapture: (capture) => {
    const id = generateId('capture')
    set({ capture: { ...capture, id } })
    return { captureId: id }
  },

  setLanguage: (language) => set({ language }),

  setContactInfo: (phone, relation, signature) =>
    set({ contactPhone: phone, contactRelation: relation, contactSignature: signature }),

  setDocumentProcessing: (documentType) =>
    set((state) => ({
      documents: {
        ...state.documents,
        [documentType]: {
          ...state.documents[documentType],
          status: 'processing',
          rejection: undefined,
        },
      },
    })),

  setDocumentResult: (documentType, patch) =>
    set((state) => {
      const current = state.documents[documentType]
      return {
        documents: {
          ...state.documents,
          [documentType]: {
            ...current,
            ...patch,
            version: current.version + 1,
          },
        },
      }
    }),

  clearDocument: (documentType) =>
    set((state) => ({
      documents: {
        ...state.documents,
        [documentType]: { documentType, status: 'not_uploaded', version: state.documents[documentType].version },
      },
    })),

  setBedPreferenceRank: (rank, id) =>
    set((state) => {
      const current = state.bedPreferences
      const previousRankOfId = current.find((item) => item.id === id)?.rank
      if (previousRankOfId === rank) return state
      return {
        bedPreferences: current.map((item) => {
          if (item.id === id) return { ...item, rank }
          if (previousRankOfId !== undefined && item.rank === rank) return { ...item, rank: previousRankOfId }
          return item
        }),
      }
    }),

  setBedPreferenceOrder: (ids) => set({ bedPreferences: ids.map((id, index) => ({ id, rank: index + 1 })) }),

  confirmBedPreferences: () => set({ bedPreferencesConfirmed: true }),

  setSubmissionStatus: (submissionStatus) => set({ submissionStatus }),

  // Once the hospital has the registration, the details it was made of are wiped from this device: the success
  // page only needs the reference number, and the phone may be shared.
  setSubmissionResult: (submissionResult) =>
    set((state) => ({
      ...initialState,
      language: state.language,
      submissionResult,
      submissionStatus: 'submitted',
    })),

  resetSession: () => set({ ...initialState, documents: createDefaultDocuments(), bedPreferences: createDefaultBedPreferences() }),
}))
