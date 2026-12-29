import { randomInt } from 'node:crypto'
import { activeDraft, clearCookie, revoked } from '../lib/draftAccess.js'
import { Router } from 'express'
import { prisma } from '../prismaClient.js'
import { asyncHandler, describeError, HttpError } from '../lib/errors.js'
import { REQUIRED_DOCUMENT_TYPE_IDS, SATISFIED_DOCUMENT_STATUSES } from '../lib/constants.js'
import { amalaDataFromSession } from '../lib/amalaFromSession.js'
import { copyPdf, deletePdf, PENDING_PDF_PREFIX } from '../lib/blobStorage.js'
import { normalizeMedisepId } from '../lib/eligibility.js'

const PDF_FILE_LABELS: Record<string, string> = { aadhaar: 'aadhaar', insuranceCard: 'insurance-card' }

/**
 * Blob folder for a patient: <MEDISEP ID>_<first name from Aadhaar>, e.g. "1234567890_Rahul", reduced to
 * characters that are safe in a blob name. Either part falls back when the card didn't give it to us.
 */
export function patientFolder(medisepId: string | null, patientName: string | null): string {
  const id = medisepId?.replace(/[^A-Za-z0-9-]/g, '') || 'no-medisep-id'
  const firstName = patientName?.trim().split(/\s+/)[0]?.replace(/[^A-Za-z]/g, '')
  return firstName ? `${id}_${firstName}` : id
}

export const submissionRouter = Router({ mergeParams: true })

// Submitting copies the patient's PDFs. Repeats sent while that runs would only copy them again, into files no
// record points to, so each registration submits one at a time.
const submitting = new Set<string>()
submissionRouter.post('/', (req, res, next) => {
  const { sessionId } = req.params as { sessionId: string }
  if (submitting.has(sessionId)) throw new HttpError(409, 'submission_in_progress')
  submitting.add(sessionId)
  res.once('close', () => submitting.delete(sessionId))
  next()
})

submissionRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const { sessionId } = req.params as { sessionId: string }

    const session = await prisma.session.findUnique({
      where: { id: sessionId },
      include: { documents: true, bedPreferences: true, eligibility: true },
    })
    if (!session) throw new HttpError(404, 'session_not_found')

    if (session.submissionStatus === 'submitted' && session.submissionReferenceId) {
      res.json({ referenceId: session.submissionReferenceId, submittedAt: session.submittedAt?.toISOString() })
      return
    }

    const satisfiedTypes = new Set(
      session.documents.filter((doc) => SATISFIED_DOCUMENT_STATUSES.has(doc.status)).map((doc) => doc.documentType),
    )
    const missingRequired = REQUIRED_DOCUMENT_TYPE_IDS.filter((type) => !satisfiedTypes.has(type))
    if (missingRequired.length > 0) throw new HttpError(422, `missing_required_documents:${missingRequired.join(',')}`)

    if (!session.bedPreferencesConfirmed) throw new HttpError(422, 'bed_preferences_not_confirmed')

    // Copy the patient's Aadhaar and Insurance details into the amala table in the same transaction as the
    // submission, so a submitted session always has its record.
    const amalaData = amalaDataFromSession(session.documents)

    // Only a MEDISEP ID the eligibility service called eligible, for this session, may be submitted.
    const eligibleId = session.eligibility?.medisepId
    if (!amalaData.medisepId || !eligibleId || normalizeMedisepId(amalaData.medisepId) !== eligibleId) {
      throw new HttpError(422, 'medisep_not_eligible')
    }

    const referenceId = `HSP-${randomInt(100_000, 999_999)}`
    const submittedAt = new Date()

    // Copy the pending PDFs into <MEDISEP ID>_<first name>/<reference>-<document>.pdf before recording the submission, so a
    // submitted session never points at a missing file. The pending copies are removed once it's recorded.
    const folder = patientFolder(amalaData.medisepId, amalaData.patientName)
    const pdfMoves = session.documents.flatMap((doc) =>
      doc.pdfBlobName?.startsWith(PENDING_PDF_PREFIX)
        ? [{ id: doc.id, from: doc.pdfBlobName, to: `${folder}/${referenceId}-${PDF_FILE_LABELS[doc.documentType] ?? doc.documentType}.pdf` }]
        : [],
    )
    for (const move of pdfMoves) await copyPdf(move.from, move.to)

    await prisma.$transaction([
      ...pdfMoves.map((move) => prisma.document.update({ where: { id: move.id }, data: { pdfBlobName: move.to } })),
      prisma.session.update({
        where: activeDraft(req, sessionId),
        // Sessions created before English became the stored default have no language; they used the app's default.
        data: { ...revoked, submissionStatus: 'submitted', submissionReferenceId: referenceId, submittedAt, language: session.language ?? 'en' },
      }),
      prisma.amala.upsert({
        where: { sessionId },
        create: { sessionId, ...amalaData },
        update: amalaData,
      }),
    ])

    for (const move of pdfMoves) {
      await deletePdf(move.from).catch((error) => console.warn(`[submit] couldn't remove pending PDF ${move.from}:`, describeError(error)))
    }

    clearCookie(res)
    res.json({ referenceId, submittedAt: submittedAt.toISOString() })
  }),
)
