export const DOCUMENT_TYPE_IDS = [
  'aadhaar',
  'insuranceCard',
  'policyDocument',
  'labReport',
] as const

export type DocumentTypeId = (typeof DOCUMENT_TYPE_IDS)[number]

export const REQUIRED_DOCUMENT_TYPE_IDS: readonly DocumentTypeId[] = [
  'aadhaar',
  'insuranceCard',
]

export const SATISFIED_DOCUMENT_STATUSES = new Set(['accepted', 'review_required'])

export const BED_PREFERENCE_IDS = ['sharing', 'single', 'deluxe', 'superDeluxe'] as const

export type BedPreferenceId = (typeof BED_PREFERENCE_IDS)[number]

/** Documents kept as a PDF in Azure Blob Storage once accepted (Aadhaar front + back, insurance card). */
export const PDF_DOCUMENT_TYPE_IDS: readonly DocumentTypeId[] = ['aadhaar', 'insuranceCard']

export const MAX_DOCUMENT_PDF_BYTES = 100 * 1024 * 1024
