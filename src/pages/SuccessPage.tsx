import { useEffect, useRef, useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { Check, Copy } from 'lucide-react'
import { useTranslation } from '@/i18n/useTranslation'
import { useSessionStore } from '@/state/sessionStore'
import { AppShell } from '@/components/layout/AppShell'
import { LanguageSwitch } from '@/components/common/LanguageSwitch'

export function SuccessPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const submissionStatus = useSessionStore((state) => state.submissionStatus)
  const submissionResult = useSessionStore((state) => state.submissionResult)
  const resetSession = useSessionStore((state) => state.resetSession)
  const startOrResumeSession = useSessionStore((state) => state.startOrResumeSession)
  const [copied, setCopied] = useState(false)
  const headingRef = useRef<HTMLHeadingElement | null>(null)

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true })
  }, [])

  if (submissionStatus !== 'submitted' || !submissionResult) {
    return <Navigate to="/welcome" replace />
  }

  const handleBackToStart = () => {
    resetSession()
    startOrResumeSession()
    navigate('/welcome')
  }

  const handleCopy = () => {
    if (!submissionResult.referenceId) return
    navigator.clipboard
      ?.writeText(submissionResult.referenceId)
      .then(() => {
        setCopied(true)
        window.setTimeout(() => setCopied(false), 2000)
      })
      .catch(() => console.warn('Copy failed'))
  }

  const hero = (
    <div className="relative rounded-b-[1.75rem] bg-primary-700 text-white">
      <LanguageSwitch className="absolute top-4 right-4" />
      <div className="mx-auto flex w-full max-w-xl flex-col items-center gap-4 px-6 pt-[72px] pb-10 text-center">
        <span className="flex size-[76px] animate-pop items-center justify-center rounded-full bg-white text-primary-700">
          <Check className="size-10" strokeWidth={3} aria-hidden="true" />
        </span>
        <h1 ref={headingRef} tabIndex={-1} className="font-display text-[1.75rem] leading-tight font-extrabold">
          {t('success.title')}
        </h1>
        <p className="text-body text-primary-50">{t('success.subtitle')}</p>
      </div>
    </div>
  )

  return (
    <AppShell
      title={t('success.title')}
      hero={hero}
      footer={
        <button
          type="button"
          onClick={handleBackToStart}
          className="min-h-13 w-full rounded-2xl text-body font-bold text-primary-700 hover:bg-primary-50"
        >
          {t('success.backToStart')}
        </button>
      }
    >
      <div className="flex flex-col gap-4">
        {submissionResult.referenceId && (
          <section className="flex flex-col items-center gap-2 rounded-[1.25rem] bg-white p-5 text-center">
            <p className="text-small font-semibold text-ink-600">{t('success.referenceLabel')}</p>
            <p className="tabular font-display text-[1.875rem] leading-tight font-extrabold tracking-[0.08em] break-all text-primary-700 select-all">
              {submissionResult.referenceId}
            </p>
            <p className="text-small text-ink-600">{t('success.referenceHint')}</p>
            <button
              type="button"
              onClick={handleCopy}
              className="mt-2 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-ink-200 bg-white text-body font-bold text-ink-900 hover:bg-ink-50"
            >
              {copied ? <Check className="size-5" aria-hidden="true" /> : <Copy className="size-5" aria-hidden="true" />}
              <span aria-live="polite">{copied ? t('success.copied') : t('success.copy')}</span>
            </button>
          </section>
        )}

        <section className="flex flex-col gap-3.5 rounded-[1.25rem] bg-white px-5 py-[18px]">
          <h2 className="font-display text-[17px] font-bold text-ink-900">{t('success.nextStepsTitle')}</h2>
          <ol className="flex flex-col gap-3.5">
            {(['success.step1', 'success.step2', 'success.step3'] as const).map((key, index) => (
              <li key={key} className="flex items-start gap-3">
                <span className="flex size-[26px] shrink-0 items-center justify-center rounded-full bg-primary-50 text-small font-extrabold text-primary-700">
                  {index + 1}
                </span>
                <span className="text-small leading-relaxed text-ink-900">{t(key)}</span>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </AppShell>
  )
}
