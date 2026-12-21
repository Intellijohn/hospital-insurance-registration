import { useDraftSave } from '@/state/useDraftSave'
import { useState } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { useTranslation } from '@/i18n/useTranslation'
import { useSessionStore } from '@/state/sessionStore'
import { contactInfoComplete, requiredDocumentsSatisfied } from '@/utils/workflow'
import { BED_PREFERENCE_DEFAULT_ORDER } from '@/utils/bedPreferenceMeta'
import { syncBedPreferences } from '@/services/api/sessionApi'
import type { BedPreferenceId } from '@/types'
import { AppShell } from '@/components/layout/AppShell'
import { PageHeader } from '@/components/layout/PageHeader'
import { PrimaryButton } from '@/components/common/PrimaryButton'
import { TextButton } from '@/components/common/TextButton'
import { Notice } from '@/components/common/Notice'
import { BedPreferenceList } from '@/components/bedPreference/BedPreferenceList'

const TOTAL = BED_PREFERENCE_DEFAULT_ORDER.length

export function BedPreferencePage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { save, saving, saveFailed } = useDraftSave()
  const sessionId = useSessionStore((state) => state.sessionId)
  const language = useSessionStore((state) => state.language)
  const contactPhone = useSessionStore((state) => state.contactPhone)
  const contactRelation = useSessionStore((state) => state.contactRelation)
  const documents = useSessionStore((state) => state.documents)
  const bedPreferences = useSessionStore((state) => state.bedPreferences)
  const bedPreferencesConfirmed = useSessionStore((state) => state.bedPreferencesConfirmed)
  const setBedPreferenceOrder = useSessionStore((state) => state.setBedPreferenceOrder)
  const confirmBedPreferences = useSessionStore((state) => state.confirmBedPreferences)
  const [searchParams] = useSearchParams()

  // Coming back to edit: start from the saved ranking. First visit: start empty so the person ranks on purpose.
  const [order, setOrder] = useState<BedPreferenceId[]>(() =>
    bedPreferencesConfirmed ? [...bedPreferences].sort((a, b) => a.rank - b.rank).map((item) => item.id) : [],
  )

  // Dev-only preview bypass — stripped from production builds since import.meta.env.DEV is false there.
  // Lets you open this screen directly via /preferences?dev=1 without completing prior steps.
  const devBypass = import.meta.env.DEV && searchParams.get('dev') === '1'

  if (!devBypass) {
    if (!language) return <Navigate to="/language" replace />
    if (!contactInfoComplete({ contactPhone, contactRelation })) return <Navigate to="/contact" replace />
    if (!requiredDocumentsSatisfied(documents)) return <Navigate to="/documents" replace />
  }

  const handleToggle = (id: BedPreferenceId) => {
    setOrder((current) => {
      if (current.includes(id)) return current.filter((item) => item !== id)
      const next = [...current, id]
      // Only one room left — it can only be last, so rank it for them.
      if (next.length === TOTAL - 1) {
        const last = BED_PREFERENCE_DEFAULT_ORDER.find((meta) => !next.includes(meta.id))
        if (last) next.push(last.id)
      }
      return next
    })
  }

  const isComplete = order.length === TOTAL

  const handleContinue = () => {
    if (!isComplete) return
    if (!sessionId) return
    const records = order.map((id, index) => ({ id, rank: index + 1 }))
    void save(() => syncBedPreferences(sessionId, records, true), () => {
      setBedPreferenceOrder(order)
      confirmBedPreferences()
      navigate('/review')
    })
  }

  return (
    <AppShell
      title={t('bedPreference.title')}
      step={3}
      onBack={() => navigate('/documents')}
      footer={
        <>
          {!isComplete && (
            <p id="rank-hint" className="text-center text-small text-ink-600">
              {t('bedPreference.rankAllHint')}
            </p>
          )}
          {saveFailed && <p role="alert" className="text-center text-error-500">{t('common.saveFailed')}</p>}
          <PrimaryButton
            loading={saving}
            onClick={handleContinue}
            disabled={!isComplete}
            aria-describedby={isComplete ? undefined : 'rank-hint'}
          >
            {t('bedPreference.continueButton')}
          </PrimaryButton>
        </>
      }
    >
      <PageHeader title={t('bedPreference.title')} description={t('bedPreference.tapHint')} />
      <BedPreferenceList order={order} onToggle={handleToggle} />
      {order.length > 0 && (
        <TextButton onClick={() => setOrder([])} className="-ml-3 mt-2 self-start">
          {t('bedPreference.startOver')}
        </TextButton>
      )}
      <Notice tone="warning" className="mt-5" title={t('bedPreference.disclaimerTitle')}>
        {t('bedPreference.disclaimer')}
      </Notice>
    </AppShell>
  )
}
