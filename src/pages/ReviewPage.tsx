import { useMemo, useRef, useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { LockKeyhole } from 'lucide-react'
import { useTranslation } from '@/i18n/useTranslation'
import { cn } from '@/utils/cn'
import { useSessionStore } from '@/state/sessionStore'
import { contactInfoComplete, isDocumentSatisfied, requiredDocumentsSatisfied } from '@/utils/workflow'
import { DOCUMENT_CHECKLIST } from '@/utils/documentMeta'
import { BED_PREFERENCE_META_BY_ID } from '@/utils/bedPreferenceMeta'
import { RELATION_OPTIONS } from '@/utils/relationMeta'
import { submitIntake } from '@/services/api/submissionApi'
import {
  registerSession,
  syncBedPreferences,
  syncContactInfo,
  syncDocumentResult,
  syncSessionLanguage,
} from '@/services/api/sessionApi'
import { ApiError } from '@/services/api/httpClient'
import type { DocumentTypeId, ExtractedField } from '@/types'
import { AppShell } from '@/components/layout/AppShell'
import { PageHeader } from '@/components/layout/PageHeader'
import { PrimaryButton } from '@/components/common/PrimaryButton'
import { SecondaryButton } from '@/components/common/SecondaryButton'
import { TextButton } from '@/components/common/TextButton'
import { Notice } from '@/components/common/Notice'
import { ReviewSection } from '@/components/review/ReviewSection'
import { ReviewDocumentCard } from '@/components/review/ReviewDocumentCard'
import { EligibilityCheck } from '@/components/review/EligibilityCheck'
import { normalizeMedisepId, type EligibilityStatus } from '@/services/api/eligibilityApi'

type SubmitError = 'incomplete' | 'notEligible' | 'network'

export function ReviewPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()

  const sessionId = useSessionStore((state) => state.sessionId)
  const language = useSessionStore((state) => state.language)
  const contactPhone = useSessionStore((state) => state.contactPhone)
  const contactRelation = useSessionStore((state) => state.contactRelation)
  const contactSignature = useSessionStore((state) => state.contactSignature)
  const documents = useSessionStore((state) => state.documents)
  const bedPreferences = useSessionStore((state) => state.bedPreferences)
  const bedPreferencesConfirmed = useSessionStore((state) => state.bedPreferencesConfirmed)
  const submissionStatus = useSessionStore((state) => state.submissionStatus)
  const setSubmissionStatus = useSessionStore((state) => state.setSubmissionStatus)
  const setSubmissionResult = useSessionStore((state) => state.setSubmissionResult)
  const setDocumentResult = useSessionStore((state) => state.setDocumentResult)

  const [submitError, setSubmitError] = useState<SubmitError | null>(null)
  // Local, not persisted: a 'submitting' status restored after a reload has no request behind it and
  // must not lock the button. The server returns the existing reference for a repeat submit.
  const [isSubmitting, setIsSubmitting] = useState(false)
  const inFlightRef = useRef(false)

  const [confirmed, setConfirmed] = useState(false)
  // MEDISEP IDs (normalised) the eligibility service called eligible on this visit. Only one of these can be submitted;
  // the server checks the same thing against its own record.
  const [eligibleIds, setEligibleIds] = useState<string[]>([])
  // Every detail is a text box. Edits wait here, keyed by document and field, until they are saved or discarded.
  const [draftValues, setDraftValues] = useState<Record<string, string>>({})

  // Only the identity documents (aadhaar, insuranceCard) get a fixed field list so the
  // section stays visible — with blanks the patient can fill in — even when OCR found nothing.
  const detailDocuments = useMemo(
    () => DOCUMENT_CHECKLIST.filter((meta) => meta.reviewFieldKeys || (documents[meta.id]?.extractedFields?.length ?? 0) > 0),
    [documents],
  )

  const fieldKeysFor = (docId: DocumentTypeId): string[] => {
    const meta = DOCUMENT_CHECKLIST.find((item) => item.id === docId)
    return meta?.reviewFieldKeys ?? (documents[docId]?.extractedFields ?? []).map((field) => field.labelKey)
  }

  const valueFor = (docId: DocumentTypeId, labelKey: string): string =>
    documents[docId]?.extractedFields?.find((field) => field.labelKey === labelKey)?.value ?? ''

  const draftKey = (docId: DocumentTypeId, labelKey: string) => `${docId}:${labelKey}`

  const shownValue = (docId: DocumentTypeId, labelKey: string): string =>
    draftValues[draftKey(docId, labelKey)] ?? valueFor(docId, labelKey)

  const changedDocuments = detailDocuments.filter((meta) =>
    fieldKeysFor(meta.id).some((labelKey) => shownValue(meta.id, labelKey).trim() !== valueFor(meta.id, labelKey)),
  )
  const detailsDirty = changedDocuments.length > 0

  // The ID that gets submitted: the insurance card's, else the policy document's (same order as the server).
  const submittedMedisepId =
    shownValue('insuranceCard', 'fields.medisepId').trim() || shownValue('policyDocument', 'fields.medisepId').trim()
  const medisepEligible = submittedMedisepId !== '' && eligibleIds.includes(normalizeMedisepId(submittedMedisepId))
  const handleEligibilityResult = (medisepId: string, status: EligibilityStatus) => {
    const id = normalizeMedisepId(medisepId)
    setEligibleIds((prev) => (status === 'eligible' ? [...new Set([...prev, id])] : prev.filter((item) => item !== id)))
    if (status === 'eligible' && submitError === 'notEligible') setSubmitError(null)
  }

  const discardDetailEdits = () => setDraftValues({})

  /** Saves the edited details to the browser and the server. */
  const saveDetailEdits = async () => {
    const syncs = changedDocuments.map((meta) => {
      const updatedFields: ExtractedField[] = fieldKeysFor(meta.id)
        .map((labelKey) => ({ labelKey, value: shownValue(meta.id, labelKey).trim() }))
        .filter((field) => field.value.length > 0)
      setDocumentResult(meta.id, { extractedFields: updatedFields })
      if (!sessionId) return Promise.resolve()
      const record = documents[meta.id]
      return syncDocumentResult(sessionId, meta.id, {
        status: record.status,
        captureMethod: record.captureMethod,
        capturedAt: record.capturedAt,
        rejection: record.rejection,
        extractedFields: updatedFields,
        documentReference: record.documentReference,
      }).catch(() => console.warn('Document fields sync failed'))
    })
    setDraftValues({})
    await Promise.all(syncs)
  }

  const orderedBedPreferences = useMemo(
    () => [...bedPreferences].sort((a, b) => a.rank - b.rank),
    [bedPreferences],
  )

  // Checked first: after a submission the contact details are wiped from this device, so the other checks would fail.
  if (submissionStatus === 'submitted') return <Navigate to="/success" replace />
  if (!language) return <Navigate to="/language" replace />
  if (!contactInfoComplete({ contactPhone, contactRelation })) return <Navigate to="/contact" replace />
  if (!requiredDocumentsSatisfied(documents)) return <Navigate to="/documents" replace />
  if (!bedPreferencesConfirmed) return <Navigate to="/preferences" replace />

  /**
   * Every earlier step saves to the server in the background and carries on if that fails, so the server may have
   * missed some of it. Sends it all again (each call is idempotent) and throws if anything can't be saved: a
   * registration must never reach the hospital without, say, the patient's phone number.
   */
  const resendEverything = async (id: string) => {
    await registerSession(id)
    if (language) await syncSessionLanguage(id, language)
    if (contactPhone && contactRelation) await syncContactInfo(id, contactPhone, contactRelation, contactSignature)
    await syncBedPreferences(id, orderedBedPreferences, true)
    // Read from the store, not this render's copy: edits may have been saved to it just before.
    const saved = Object.values(useSessionStore.getState().documents).filter(isDocumentSatisfied)
    await Promise.all(
      saved.map(({ documentType, status, captureMethod, capturedAt, rejection, extractedFields, documentReference }) =>
        syncDocumentResult(id, documentType, {
          status,
          captureMethod,
          capturedAt,
          rejection,
          extractedFields,
          documentReference,
        }),
      ),
    )
  }

  const handleSubmit = async () => {
    if (!sessionId || !confirmed || !medisepEligible || inFlightRef.current) return
    inFlightRef.current = true
    setIsSubmitting(true)
    setSubmitError(null)
    setSubmissionStatus('submitting')
    try {
      // Anything typed but not saved yet goes with the submission.
      if (detailsDirty) await saveDetailEdits()
      await resendEverything(sessionId)
      const result = await submitIntake(sessionId)
      setSubmissionResult(result)
      navigate('/success')
    } catch (error) {
      setSubmissionStatus('failed')
      setSubmitError(
        error instanceof ApiError && error.status === 422
          ? error.message === 'medisep_not_eligible'
            ? 'notEligible'
            : 'incomplete'
          : 'network',
      )
    } finally {
      inFlightRef.current = false
      setIsSubmitting(false)
    }
  }

  return (
    <AppShell
      title={t('review.title')}
      step={4}
      onBack={() => navigate('/preferences')}
      backDisabled={isSubmitting}
      footer={
        <>
          {submitError && (
            <Notice tone="error" role="alert" title={t('review.errorTitle')}>
              {t(
                submitError === 'incomplete'
                  ? 'review.incompleteBody'
                  : submitError === 'notEligible'
                    ? 'review.notEligibleBody'
                    : 'review.networkBody',
              )}
            </Notice>
          )}
          {!medisepEligible && !submitError && (
            <Notice tone="info" role="status">
              {t('review.eligibilityRequired')}
            </Notice>
          )}
          <PrimaryButton onClick={handleSubmit} loading={isSubmitting} disabled={!confirmed || !medisepEligible}>
            {isSubmitting ? t('review.submittingButton') : submitError ? t('review.retryButton') : t('review.submitButton')}
          </PrimaryButton>
          <p className="flex items-center justify-center gap-1.5 text-meta text-ink-600">
            <LockKeyhole className="size-3.5 shrink-0" aria-hidden="true" />
            {t('review.secureNote')}
          </p>
        </>
      }
    >
      <PageHeader title={t('review.title')} description={t('review.subtitle')} />

      <div className="flex flex-col gap-4">
        <ReviewSection id="review-documents" title={t('review.documentsSection')}>
          <ul className="divide-y divide-ink-150">
            {DOCUMENT_CHECKLIST.map((meta) => (
              <ReviewDocumentCard
                key={meta.id}
                meta={meta}
                record={documents[meta.id]}
                disabled={isSubmitting}
                onReplace={() => navigate(`/documents/${meta.id}`)}
                onAdd={() => navigate(`/documents/${meta.id}`)}
              />
            ))}
          </ul>
        </ReviewSection>

        <ReviewSection
          id="review-details"
          title={t('review.detailsSection')}
          description={detailDocuments.length > 0 ? t('review.detailsHint') : undefined}
        >
          {detailDocuments.length === 0 ? (
            <p className="text-small text-ink-600">{t('review.noDetails')}</p>
          ) : (
            <div className="flex flex-col gap-6">
              {detailDocuments.map((meta) => (
                <div key={meta.id}>
                  <p className="mb-3 text-small font-bold tracking-wider text-ink-600 uppercase">{t(meta.titleKey)}</p>
                  <div className="grid grid-cols-1 gap-x-4 gap-y-4 sm:grid-cols-2">
                    {fieldKeysFor(meta.id).map((labelKey) => {
                      const value = shownValue(meta.id, labelKey)
                      const isAddress = labelKey === 'fields.address'
                      const isMedisepId = labelKey === 'fields.medisepId'
                      const inputId = `detail-${meta.id}-${labelKey}`
                      const boxClass = cn(
                        !isMedisepId && 'mt-1.5',
                        'w-full rounded-xl border-[1.5px] px-3.5 py-2.5 text-body font-medium text-ink-900 outline-none transition-colors placeholder:font-normal placeholder:text-ink-500 focus:border-primary-700 focus:ring-2 focus:ring-primary-200 disabled:opacity-60',
                        value.trim() === '' ? 'border-[#c99a2e] bg-[#fdf3dd]' : 'border-ink-300 bg-white',
                      )
                      const onChange = (next: string) =>
                        setDraftValues((prev) => ({ ...prev, [draftKey(meta.id, labelKey)]: next }))
                      const textInput = (
                        <input
                          id={inputId}
                          type="text"
                          value={value}
                          disabled={isSubmitting}
                          placeholder={t('review.notDetectedPlaceholder')}
                          onChange={(event) => onChange(event.target.value)}
                          className={cn(boxClass, 'min-h-12')}
                        />
                      )
                      return (
                        <div key={labelKey} className={cn('min-w-0', (isAddress || isMedisepId) && 'sm:col-span-2')}>
                          <label htmlFor={inputId} className="text-small font-semibold text-ink-700">
                            {t(labelKey)}
                          </label>
                          {isAddress ? (
                            <textarea
                              id={inputId}
                              rows={4}
                              value={value}
                              disabled={isSubmitting}
                              placeholder={t('review.notDetectedPlaceholder')}
                              onChange={(event) => onChange(event.target.value)}
                              className={cn(boxClass, 'min-h-28 resize-y leading-relaxed')}
                            />
                          ) : isMedisepId ? (
                            <EligibilityCheck
                              sessionId={sessionId}
                              medisepId={value}
                              disabled={isSubmitting}
                              onResult={handleEligibilityResult}
                            >
                              {textInput}
                            </EligibilityCheck>
                          ) : (
                            textInput
                          )}
                        </div>
                      )
                    })}
                  </div>
                </div>
              ))}
              {detailsDirty && (
                <div className="flex flex-col gap-2.5">
                  <PrimaryButton onClick={saveDetailEdits} disabled={isSubmitting}>
                    {t('review.save')}
                  </PrimaryButton>
                  <SecondaryButton onClick={discardDetailEdits} disabled={isSubmitting}>
                    {t('review.cancel')}
                  </SecondaryButton>
                </div>
              )}
            </div>
          )}
        </ReviewSection>

        <ReviewSection
          id="review-contact"
          title={t('review.contactSection')}
          action={
            <TextButton
              onClick={() => navigate('/contact')}
              disabled={isSubmitting}
              aria-label={`${t('review.edit')}: ${t('review.contactSection')}`}
            >
              {t('review.edit')}
            </TextButton>
          }
        >
          <dl className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
            <div className="min-w-0">
              <dt className="text-small text-ink-600">{t('contact.phoneLabel')}</dt>
              <dd className="tabular text-body font-semibold break-words text-ink-900">{contactPhone}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-small text-ink-600">{t('contact.relationLabel')}</dt>
              <dd className="text-body font-semibold break-words text-ink-900">
                {contactRelation ? t(RELATION_OPTIONS.find((option) => option.id === contactRelation)!.titleKey) : ''}
              </dd>
            </div>
          </dl>
        </ReviewSection>

        <ReviewSection
          id="review-preferences"
          title={t('review.preferencesSection')}
          action={
            <TextButton
              onClick={() => navigate('/preferences')}
              disabled={isSubmitting}
              aria-label={`${t('review.edit')}: ${t('review.preferencesSection')}`}
            >
              {t('review.edit')}
            </TextButton>
          }
        >
          <ol className="flex flex-col gap-2.5">
            {orderedBedPreferences.map((pref) => (
              <li key={pref.id} className="flex items-baseline gap-3">
                <span className="tabular w-5 shrink-0 text-title font-bold text-primary-700" aria-hidden="true">
                  {pref.rank}
                </span>
                <span className="text-body text-ink-900">
                  <span className="sr-only">{t('bedPreference.rankLabel', { rank: pref.rank })}: </span>
                  {t(BED_PREFERENCE_META_BY_ID[pref.id].titleKey)}
                </span>
              </li>
            ))}
          </ol>
          <p className="mt-3 text-small text-ink-600">{t('review.preferencesNote')}</p>
        </ReviewSection>


        <label className="mt-1 flex cursor-pointer items-start gap-3 px-0.5 text-body">
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(event) => setConfirmed(event.target.checked)}
            disabled={isSubmitting}
            className="mt-0.5 size-[22px] shrink-0 accent-primary-700"
          />
          <span>{t('review.confirmCheckbox')}</span>
        </label>
      </div>
    </AppShell>
  )
}
