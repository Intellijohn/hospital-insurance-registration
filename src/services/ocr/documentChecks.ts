import type { DocumentTypeId } from '@/types'
import type { ImageQuality } from '@/services/ocr/imagePreprocess'
import type { TextBounds } from '@/services/ocr/serverOcr'
import { hasVerifiedAadhaarNumber } from '@/services/ocr/fieldExtraction'

export type RejectionReason =
  | 'blurry'
  | 'lowResolution'
  | 'cropped'
  | 'tooDark'
  | 'glare'
  | 'wrongDocument'
  | 'wrongSide'
  | 'unreadable'

// Photo-quality thresholds. "Hard" limits reject straight away; "soft" limits are only used to explain a
// failed read, because white paper under bright light legitimately has many near-white pixels.
export const MIN_LONG_SIDE_PX = 640
const HARD_MIN_BRIGHTNESS = 45
const SOFT_MIN_BRIGHTNESS = 85
// Glare is only ever diagnosed after a failed read: a clean scan or white A4 page is mostly near-white by design,
// so the share of bright pixels can't reject a photo on its own.
const SOFT_MAX_GLARE_RATIO = 0.3
// A single connected patch of clipped white covering this share of the photo is a reflection that wipes out the print
// beneath it. Deliberately high so only obvious glare is rejected before reading; milder glare is still caught by a failed read.
const HARD_MAX_GLARE_PATCH = 0.08
// Laplacian variance of the photo at 800px. Below HARD is out of focus; below SOFT is a likely cause of a failed read.
export const HARD_MIN_SHARPNESS = 12
const SOFT_MIN_SHARPNESS = 30

/** Quality problems that make any read untrustworthy, checked before looking at the text. Photos only. */
export function hardQualityProblem(quality: ImageQuality | undefined): RejectionReason | undefined {
  if (!quality) return undefined
  if (quality.longSide < MIN_LONG_SIDE_PX) return 'lowResolution'
  if (quality.brightness < HARD_MIN_BRIGHTNESS) return 'tooDark'
  if (quality.glarePatchRatio > HARD_MAX_GLARE_PATCH) return 'glare'
  return undefined
}

// Text within this share of the photo's width/height from an edge was cut by the edge: real cut-offs sit at ~0,
// while a full card's text keeps a printed margin (uploads of tight scans can come within ~3%).
const TEXT_EDGE_MARGIN = 0.01

/**
 * A card photo must show the whole card. The detected outline alone isn't trusted to reject: on real photos it is
 * often missed (card held in a hand, rounded corners, light or busy background). Text running into the photo's edge
 * is the reliable sign that part of the card is cut off, as in a zoomed-in shot of one area.
 */
export function cardEdgesProblem(
  quality: ImageQuality | undefined,
  textBounds: TextBounds | undefined,
): RejectionReason | undefined {
  // cardEdges is only measured for card layouts.
  if (!quality?.cardEdges || !textBounds) return undefined
  const m = TEXT_EDGE_MARGIN
  const touchesEdge = textBounds.left < m || textBounds.top < m || textBounds.right > 1 - m || textBounds.bottom > 1 - m
  return touchesEdge ? 'cropped' : undefined
}

// The back of every Aadhaar carries the issuing authority's name, website or helpline; a close-up of one part
// (e.g. just the address) does not.
const AADHAAR_BACK_AUTHORITY = /uidai|unique\s+identification|identification\s+authority|authority\s+of\s+india|help@|\b1947\b/i

export function hasAadhaarBackAuthority(text: string): boolean {
  return AADHAAR_BACK_AUTHORITY.test(text)
}

/** Best guess at why a document couldn't be confirmed, from photo measurements; generic if nothing stands out. */
export function diagnoseFailedRead(quality: ImageQuality | undefined, sharpness: number | undefined): RejectionReason {
  if (quality) {
    if (quality.brightness < SOFT_MIN_BRIGHTNESS) return 'tooDark'
    if (quality.glareRatio > SOFT_MAX_GLARE_RATIO) return 'glare'
  }
  if (sharpness !== undefined && sharpness < SOFT_MIN_SHARPNESS) return 'blurry'
  return 'unreadable'
}

// Deliberately broad: this only needs to catch an obviously different document (e.g. a MEDISEP card in the
// Aadhaar slot), not to prove the document is genuine. Either side of a two-sided Aadhaar must pass on its own,
// and Azure drops the Malayalam/Hindi lines, so these are Latin-script words.
const DOCUMENT_KEYWORDS: Record<DocumentTypeId, RegExp> = {
  aadhaar:
    /aadhaar|aadhar|uidai|unique\s+identification|government\s+of\s+india|year\s+of\s+birth|\bdob\b|\b(?:fe)?male\b|\baddress\b|\bvid\b|help@|uidai\.gov/i,
  insuranceCard: /medisep|insurance|insured|member|beneficiary|policy|card\s*no|uhid|health\s*card|cashless|\btpa\b/i,
  policyDocument: /policy|insur|premium|sum\s+insured|coverage|policy\s*holder|\bclaim/i,
  labReport:
    /report|laborator|pathology|diagnostic|specimen|sample|\btest\b|result|reference\s+range|h(?:a)?emoglobin|blood|urine|serum|\bpatient\b/i,
}

export function looksLikeDocument(documentType: DocumentTypeId, text: string): boolean {
  if (documentType === 'aadhaar' && hasVerifiedAadhaarNumber(text)) return true
  return DOCUMENT_KEYWORDS[documentType].test(text)
}

// Printed on the back of an Aadhaar (address block); the front never carries these.
const AADHAAR_BACK_MARKERS = /\baddress\b|\b[CSDW]\s?\/\s?[O0]\b/i

export function looksLikeAadhaarBack(text: string): boolean {
  return AADHAAR_BACK_MARKERS.test(text)
}

export function rejectionKeys(reason: RejectionReason) {
  return {
    reasonKey: `processing.reasons.${reason}.title`,
    detailKey: `processing.reasons.${reason}.body`,
  }
}
