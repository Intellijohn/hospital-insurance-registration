import { useTranslation } from '@/i18n/useTranslation'
import { cn } from '@/utils/cn'

export type ProgressStep = 1 | 2 | 3 | 4

const STEP_KEYS = ['progress.contact', 'progress.documents', 'progress.preferences', 'progress.review'] as const

interface ProgressIndicatorProps {
  currentStep: ProgressStep
}

export function ProgressIndicator({ currentStep }: ProgressIndicatorProps) {
  const { t } = useTranslation()
  const total = STEP_KEYS.length
  const nextKey = (STEP_KEYS as readonly string[])[currentStep]

  return (
    <nav aria-label={t('progress.ariaLabel')} className="mb-6 sm:mb-8">
      <div className="flex items-baseline justify-between gap-3 text-meta" aria-hidden="true">
        <span className="font-bold text-primary-700">{t('progress.stepLabel', { current: currentStep, total })}</span>
        <span className="truncate text-ink-600">
          {nextKey ? t('progress.next', { step: t(nextKey) }) : t('progress.lastStep')}
        </span>
      </div>
      <ol className="mt-2 grid grid-cols-4 gap-1.5">
        {STEP_KEYS.map((key, index) => {
          const step = index + 1
          const isComplete = step < currentStep
          const isCurrent = step === currentStep
          return (
            <li key={key} aria-current={isCurrent ? 'step' : undefined} className="min-w-0">
              <span
                className={cn(
                  'block h-1.5 rounded-full transition-colors duration-300',
                  isComplete || isCurrent ? 'bg-primary-700' : 'bg-ink-200',
                )}
                aria-hidden="true"
              />
              <span className="sr-only">
                {t('progress.stepLabel', { current: step, total })}: {t(key)}
                {isComplete ? `, ${t('progress.completed')}` : ''}
                {isCurrent ? `, ${t('progress.current')}` : ''}
              </span>
            </li>
          )
        })}
      </ol>
    </nav>
  )
}
