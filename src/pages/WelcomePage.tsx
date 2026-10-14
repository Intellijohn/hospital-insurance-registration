import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, Check, Circle, Clock, LockKeyhole } from 'lucide-react'
import { useTranslation } from '@/i18n/useTranslation'
import { useSessionStore } from '@/state/sessionStore'
import { getResumeTarget, hasSessionProgress, isDocumentSatisfied } from '@/utils/workflow'
import { DOCUMENT_META_BY_ID, REQUIRED_DOCUMENTS } from '@/utils/documentMeta'
import { registerSession, syncSessionLanguage } from '@/services/api/sessionApi'
import type { LanguageCode } from '@/types'
import { AppShell } from '@/components/layout/AppShell'
import { PrimaryButton } from '@/components/common/PrimaryButton'
import { TermsDialog } from '@/components/common/TermsDialog'
import { SecondaryButton } from '@/components/common/SecondaryButton'
import { DocumentLogo } from '@/components/documents/DocumentLogo'
import { cn } from '@/utils/cn'

const TERMS_SECTION_KEYS = ['consent', 'accuracy', 'use', 'storage', 'sharing', 'rights'] as const

const LANGUAGES: { code: LanguageCode; label: string }[] = [
  { code: 'en', label: 'English' },
  { code: 'ml', label: 'മലയാളം' },
]

export function WelcomePage() {
  const navigate = useNavigate()
  const startOrResumeSession = useSessionStore((state) => state.startOrResumeSession)
  const resetSession = useSessionStore((state) => state.resetSession)
  const sessionId = useSessionStore((state) => state.sessionId)
  const language = useSessionStore((state) => state.language)
  const setLanguage = useSessionStore((state) => state.setLanguage)
  const contactPhone = useSessionStore((state) => state.contactPhone)
  const contactRelation = useSessionStore((state) => state.contactRelation)
  const documents = useSessionStore((state) => state.documents)
  const bedPreferencesConfirmed = useSessionStore((state) => state.bedPreferencesConfirmed)
  const submissionStatus = useSessionStore((state) => state.submissionStatus)

  // Picked here, saved when they continue — so tapping a language alone doesn't count as "progress".
  const [selected, setSelected] = useState<LanguageCode>(language ?? 'en')
  const { t } = useTranslation(selected)
  const [termsAccepted, setTermsAccepted] = useState(false)
  const [termsOpen, setTermsOpen] = useState(false)

  useEffect(() => {
    startOrResumeSession()
  }, [startOrResumeSession])

  useEffect(() => {
    if (!sessionId) return
    registerSession(sessionId).catch(() => console.warn('Session registration failed'))
  }, [sessionId])

  const resuming =
    submissionStatus !== 'submitted' &&
    hasSessionProgress({ language, contactPhone, contactRelation, documents, bedPreferencesConfirmed, submissionStatus })

  const requiredAdded = REQUIRED_DOCUMENTS.filter((doc) => isDocumentSatisfied(documents[doc.id])).length

  const commitLanguage = () => {
    if (selected === language) return
    setLanguage(selected)
    if (sessionId) syncSessionLanguage(sessionId, selected).catch(() => console.warn('Language sync failed'))
  }

  const handleContinue = () => {
    if (!termsAccepted) return
    commitLanguage()
    navigate(
      getResumeTarget({ language: selected, contactPhone, contactRelation, documents, bedPreferencesConfirmed, submissionStatus }),
    )
  }

  const handleStartNew = () => {
    if (!termsAccepted) return
    resetSession()
    startOrResumeSession()
    setLanguage(selected)
    navigate('/contact')
  }

  const keepReady = [
    { meta: DOCUMENT_META_BY_ID.aadhaar, title: t('documents.items.aadhaar.title'), hint: t('welcome.aadhaarHint') },
    { meta: DOCUMENT_META_BY_ID.insuranceCard, title: t('documents.items.insuranceCard.title'), hint: t('welcome.insuranceHint') },
  ]

  const hero = (
    <div className="rounded-b-[1.75rem] bg-primary-700 text-white" lang={selected}>
      <div className="mx-auto flex w-full max-w-xl flex-col gap-6 px-5 pt-5 pb-7 sm:px-6">
        <div className="flex items-center justify-between gap-3">
          <span className="flex items-center rounded-[10px] bg-white px-2 py-1">
            <img src="/medisep-card-logo.png" alt="MEDISEP" className="h-[34px] w-auto" />
          </span>
          <span className="flex items-center rounded-[10px] bg-white px-2 py-1">
            <img src="/amala-logo.png" alt="Amala Institute of Medical Sciences" className="h-[34px] w-auto" />
          </span>
        </div>
        <div>
          <h1
            className={cn(
              'font-display font-extrabold text-balance',
              // Malayalam words are long and its glyphs tall: a smaller size with roomier leading keeps the
              // headline to two or three lines without clipping stacked letters.
              selected === 'ml' ? 'text-[1.5rem] leading-[1.4]' : 'text-[1.875rem] leading-[1.15] tracking-[-0.02em]',
            )}
          >
            {resuming ? t('welcome.resumeTitle') : t('welcome.heroTitle')}
          </h1>
          <p className="mt-2.5 text-body text-pretty text-primary-50">
            {resuming ? t('welcome.resumeBody') : t('welcome.heroBody')}
          </p>
        </div>
        <fieldset>
          <legend className="sr-only">{t('welcome.languageLabel')}</legend>
          <div className="grid grid-cols-2 gap-1 rounded-2xl bg-black/20 p-1">
            {LANGUAGES.map(({ code, label }) => (
              <label
                key={code}
                lang={code}
                className={cn(
                  'flex min-h-11 cursor-pointer items-center justify-center rounded-xl text-small transition-colors has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-white',
                  selected === code ? 'bg-white font-bold text-primary-700' : 'font-semibold text-white hover:bg-white/10',
                )}
              >
                <input
                  type="radio"
                  name="welcome-language"
                  value={code}
                  checked={selected === code}
                  onChange={() => setSelected(code)}
                  className="sr-only"
                />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
      </div>
    </div>
  )

  return (
    <AppShell
      title={resuming ? t('welcome.resumeTitle') : t('welcome.title')}
      hero={hero}
      footer={
        <div lang={selected} className="flex flex-col gap-3">
          <div className="flex items-start gap-3">
            <input
              id="terms-accept"
              type="checkbox"
              checked={termsAccepted}
              onChange={(event) => setTermsAccepted(event.target.checked)}
              className="mt-0.5 size-6 shrink-0 cursor-pointer accent-primary-700"
            />
            {/* The link sits mid-sentence: English puts it last, Malayalam first ("<terms> I have read and accept"). */}
            <label htmlFor="terms-accept" className="text-small text-ink-700">
              {t('welcome.termsAgree') && <>{t('welcome.termsAgree')} </>}
              <button
                type="button"
                onClick={() => setTermsOpen(true)}
                className="font-bold text-primary-700 underline underline-offset-2"
              >
                {t('welcome.termsLink')}
              </button>
              {t('welcome.termsAgreeAfter') && <> {t('welcome.termsAgreeAfter')}</>}
            </label>
          </div>
          <PrimaryButton onClick={handleContinue} disabled={!termsAccepted}>
            {resuming ? t('welcome.continueSubmission') : t('welcome.getStarted')}
            <ArrowRight className="size-5" aria-hidden="true" />
          </PrimaryButton>
          {resuming && (
            <SecondaryButton onClick={handleStartNew} disabled={!termsAccepted}>{t('welcome.startNew')}
            </SecondaryButton>
          )}
        </div>
      }
    >
      <TermsDialog
        open={termsOpen}
        lang={selected}
        title={t('terms.title')}
        intro={t('terms.intro')}
        sections={TERMS_SECTION_KEYS.map((key) => ({
          heading: t(`terms.${key}.heading`),
          body: t(`terms.${key}.body`),
        }))}
        closeLabel={t('terms.close')}
        onClose={() => setTermsOpen(false)}
      />
      <div lang={selected} className="flex flex-col gap-4">
        {resuming ? (
          <section aria-labelledby="resume-heading" className="rounded-[1.25rem] bg-white px-5 pt-4 pb-1 shadow-[0_1px_2px_rgb(20_32_29/0.06)]">
            <h2 id="resume-heading" className="font-display text-title font-bold text-ink-900">
              {t('welcome.progressTitle')}
            </h2>
            <ul className="mt-1 divide-y divide-ink-150">
              {[
                {
                  label: t('progress.contact'),
                  done: Boolean(contactPhone && contactRelation),
                  value: contactPhone && contactRelation ? t('welcome.stepDone') : t('welcome.stepNotYet'),
                },
                {
                  label: t('progress.documents'),
                  done: requiredAdded === REQUIRED_DOCUMENTS.length,
                  value: t('documents.requiredCount', { done: requiredAdded, total: REQUIRED_DOCUMENTS.length }),
                },
                {
                  label: t('progress.preferences'),
                  done: bedPreferencesConfirmed,
                  value: bedPreferencesConfirmed ? t('welcome.stepDone') : t('welcome.stepNotYet'),
                },
              ].map((row) => (
                <li key={row.label} className="flex items-center gap-3 py-3.5">
                  {row.done ? (
                    <Check className="size-5 shrink-0 text-success-600" strokeWidth={2.75} aria-hidden="true" />
                  ) : (
                    <Circle className="size-5 shrink-0 text-ink-300" aria-hidden="true" />
                  )}
                  <span className="min-w-0 flex-1 text-body text-ink-900">{row.label}</span>
                  <span className="shrink-0 text-right text-small whitespace-nowrap text-ink-600">{row.value}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : (
          <section aria-labelledby="needs-heading" className="rounded-[1.25rem] bg-white p-[18px] shadow-[0_1px_2px_rgb(20_32_29/0.06)]">
            <h2 id="needs-heading" className="font-display text-[17px] font-bold text-ink-900">
              {t('welcome.keepReady')}
            </h2>
            <ul className="mt-3.5 flex flex-col gap-3.5">
              {keepReady.map(({ meta, title, hint }) => (
                <li key={meta.id} className="flex items-center gap-3">
                  <DocumentLogo meta={meta} className="size-11" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-body font-semibold text-ink-900">{title}</span>
                    <span className="block text-small text-ink-600">{hint}</span>
                  </span>
                  <span className="shrink-0 rounded-full bg-primary-50 px-2 py-1 text-xs font-bold text-primary-800">
                    {t('welcome.requiredBadge')}
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-3.5 border-t border-ink-150 pt-3 text-small text-ink-600">{t('welcome.needOptional')}</p>
          </section>
        )}

        <div className="grid grid-cols-2 gap-2.5">
          <p className="flex items-center gap-2.5 rounded-2xl bg-white p-3.5 text-small font-semibold text-ink-900">
            <Clock className="size-5 shrink-0 text-primary-700" aria-hidden="true" />
            {t('welcome.durationShort')}
          </p>
          <p className="flex items-center gap-2.5 rounded-2xl bg-white p-3.5 text-small font-semibold text-ink-900">
            <LockKeyhole className="size-5 shrink-0 text-primary-700" aria-hidden="true" />
            {t('welcome.secure')}
          </p>
        </div>
      </div>
    </AppShell>
  )
}
