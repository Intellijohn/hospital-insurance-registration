import { useState, type ReactNode } from 'react'
import { useTranslation } from '@/i18n/useTranslation'
import { checkEligibility, isCheckableMedisepId, type EligibilityStatus } from '@/services/api/eligibilityApi'
import { Notice } from '@/components/common/Notice'
import { PrimaryButton } from '@/components/common/PrimaryButton'

type CheckState = 'checking' | 'error' | EligibilityStatus

const RESULT: Record<Exclude<CheckState, 'checking'>, { tone: 'success' | 'warning' | 'error' | 'info'; key: string }> = {
  eligible: { tone: 'success', key: 'review.eligibility.eligible' },
  not_eligible: { tone: 'warning', key: 'review.eligibility.notEligible' },
  not_found: { tone: 'warning', key: 'review.eligibility.notFound' },
  unavailable: { tone: 'info', key: 'review.eligibility.unavailable' },
  error: { tone: 'error', key: 'review.eligibility.error' },
}

interface EligibilityCheckProps {
  sessionId: string | null
  /** The MEDISEP ID as currently shown in the box, saved or not. */
  medisepId: string
  disabled?: boolean
  /** Told every answer from the service, with the ID it was for. */
  onResult?: (medisepId: string, status: EligibilityStatus) => void
  /** The MEDISEP ID box the button sits next to. */
  children: ReactNode
}

export function EligibilityCheck({ sessionId, medisepId, disabled, onResult, children }: EligibilityCheckProps) {
  const { t } = useTranslation()
  const id = medisepId.trim()
  // Kept with the ID it was made for: once the patient edits the ID, an old (or late) answer no longer shows.
  const [check, setCheck] = useState<{ id: string; state: CheckState } | null>(null)
  const state = check?.id === id ? check.state : null
  const checking = state === 'checking'

  const handleCheck = async () => {
    if (!sessionId || checking) return
    setCheck({ id, state: 'checking' })
    const outcome = await checkEligibility(sessionId, id).catch(() => 'error' as const)
    if (outcome !== 'error') onResult?.(id, outcome)
    setCheck((current) => (current?.id === id ? { id, state: outcome } : current))
  }

  return (
    <>
      <div className="mt-1.5 flex items-stretch gap-2">
        <div className="min-w-0 flex-1 [&>input]:h-full">{children}</div>
        <PrimaryButton
          fullWidth={false}
          onClick={handleCheck}
          loading={checking}
          disabled={disabled || !sessionId || !isCheckableMedisepId(id)}
          className="min-h-12! max-w-[52%] shrink-0 rounded-xl! px-3.5! py-2! text-small!"
        >
          {t(checking ? 'review.eligibility.checking' : 'review.eligibility.button')}
        </PrimaryButton>
      </div>
      <div role="status">
        {state && state !== 'checking' && (
          <Notice tone={RESULT[state].tone} className="mt-2.5">
            {t(RESULT[state].key)}
          </Notice>
        )}
      </div>
    </>
  )
}
