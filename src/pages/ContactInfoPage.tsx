import { useDraftSave } from '@/state/useDraftSave'
import { useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { ChevronDown, Users } from 'lucide-react'
import { useTranslation } from '@/i18n/useTranslation'
import { useSessionStore } from '@/state/sessionStore'
import { isValidPhoneNumber } from '@/utils/phone'
import { RELATION_OPTIONS } from '@/utils/relationMeta'
import { cn } from '@/utils/cn'
import type { RelationToPatient } from '@/types'
import { syncContactInfo } from '@/services/api/sessionApi'
import { AppShell } from '@/components/layout/AppShell'
import { PageHeader } from '@/components/layout/PageHeader'
import { PrimaryButton } from '@/components/common/PrimaryButton'
import { SignaturePad } from '@/components/common/SignaturePad'

export function ContactInfoPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { save, saving, saveFailed } = useDraftSave()
  const sessionId = useSessionStore((state) => state.sessionId)
  const language = useSessionStore((state) => state.language)
  const storedPhone = useSessionStore((state) => state.contactPhone)
  const storedRelation = useSessionStore((state) => state.contactRelation)
  const storedSignature = useSessionStore((state) => state.contactSignature)
  const setContactInfo = useSessionStore((state) => state.setContactInfo)

  const [phone, setPhone] = useState(storedPhone ?? '')
  const [relation, setRelation] = useState<RelationToPatient | null>(storedRelation)
  const [signature, setSignature] = useState<string | null>(storedSignature)
  const [touched, setTouched] = useState(false)

  if (!language) {
    return <Navigate to="/language" replace />
  }

  const phoneValid = isValidPhoneNumber(phone)
  const canContinue = phoneValid && relation !== null && signature !== null

  const handleContinue = () => {
    setTouched(true)
    if (!canContinue || !relation || !signature) return
    if (!sessionId) return
    void save(() => syncContactInfo(sessionId, phone.trim(), relation, signature), () => {
      setContactInfo(phone.trim(), relation, signature)
      navigate('/documents')
    })
  }

  return (
    <AppShell
      title={t('contact.title')}
      step={1}
      onBack={() => navigate('/welcome')}
      footer={
        <>
          {saveFailed && <p role="alert" className="text-center text-error-500">{t('common.saveFailed')}</p>}
          <PrimaryButton loading={saving} onClick={handleContinue} disabled={!canContinue}>
            {t('contact.continueButton')}
          </PrimaryButton>
        </>
      }
    >
      <PageHeader title={t('contact.title')} description={t('contact.subtitle')} />

      <div className="flex flex-col gap-6">
        <div>
          <label htmlFor="contact-phone" className="mb-2 block text-small font-semibold text-ink-800">
            {t('contact.phoneLabel')}
          </label>
          <div
            className={cn(
              'flex min-h-14 items-stretch overflow-hidden rounded-2xl border-2 bg-white transition-colors focus-within:border-primary-700',
              touched && !phoneValid ? 'border-error-500' : 'border-ink-200',
            )}
          >
            <span className="flex items-center border-r border-ink-150 px-3.5 text-[1.0625rem] font-semibold text-ink-600" aria-hidden="true">
              +91
            </span>
            <input
              id="contact-phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              onBlur={() => setTouched(true)}
              placeholder={t('contact.phonePlaceholder')}
              aria-invalid={touched && !phoneValid ? true : undefined}
              aria-describedby={touched && !phoneValid ? 'contact-phone-error' : 'contact-phone-hint'}
              className="min-w-0 flex-1 bg-transparent px-3.5 py-3 text-[1.125rem] font-semibold tracking-wide text-ink-900 outline-none placeholder:font-normal placeholder:text-ink-400"
            />
          </div>
          {touched && !phoneValid ? (
            <p id="contact-phone-error" className="mt-2 text-small text-error-600">
              {t('contact.phoneInvalid')}
            </p>
          ) : (
            <p id="contact-phone-hint" className="mt-2 text-small text-ink-600">
              {t('contact.phoneHint')}
            </p>
          )}
        </div>

        <div>
          <label htmlFor="contact-relation" className="mb-2 block text-small font-semibold text-ink-800">
            {t('contact.relationLabel')}
          </label>
          <p id="contact-relation-hint" className="mb-3 text-small text-ink-600">
            {t('contact.relationHint')}
          </p>
          <div className="relative">
            <span
              className="pointer-events-none absolute top-1/2 left-3 flex size-9 -translate-y-1/2 items-center justify-center rounded-lg bg-primary-50 text-primary-700"
              aria-hidden="true"
            >
              <Users className="size-5" />
            </span>
            <select
              id="contact-relation"
              value={relation ?? ''}
              onChange={(event) => setRelation(event.target.value as RelationToPatient)}
              aria-describedby="contact-relation-hint"
              className={cn(
                'min-h-14 w-full cursor-pointer appearance-none rounded-2xl border border-ink-200 bg-white py-3 pr-11 pl-16 text-body outline-none transition-colors duration-150 hover:border-ink-300 focus:border-primary-700 focus:ring-2 focus:ring-primary-200',
                relation ? 'font-semibold text-ink-900' : 'text-ink-500',
              )}
            >
              <option value="" disabled>
                {t('contact.relationPlaceholder')}
              </option>
              {RELATION_OPTIONS.map((option) => (
                <option key={option.id} value={option.id} className="text-ink-900">
                  {t(option.titleKey)}
                </option>
              ))}
            </select>
            <ChevronDown
              className="pointer-events-none absolute top-1/2 right-4 size-5 -translate-y-1/2 text-ink-500"
              aria-hidden="true"
            />
          </div>
        </div>

        <div>
          <label htmlFor="contact-signature" className="mb-2 block text-small font-semibold text-ink-800">
            {t('contact.signatureLabel')}
          </label>
          <p id="contact-signature-hint" className="mb-3 text-small text-ink-600">
            {t('contact.signatureHint')}
          </p>
          <SignaturePad
            id="contact-signature"
            value={storedSignature}
            onChange={setSignature}
            clearLabel={t('contact.signatureClear')}
            ariaLabel={t('contact.signatureAria')}
            placeholder={t('contact.signaturePlaceholder')}
            invalid={touched && signature === null}
            describedBy={touched && signature === null ? 'contact-signature-error' : 'contact-signature-hint'}
          />
          {touched && signature === null && (
            <p id="contact-signature-error" className="mt-1 text-small text-error-600">
              {t('contact.signatureRequired')}
            </p>
          )}
        </div>
      </div>
    </AppShell>
  )
}
