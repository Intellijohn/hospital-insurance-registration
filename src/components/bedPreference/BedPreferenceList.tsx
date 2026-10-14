import { useTranslation } from '@/i18n/useTranslation'
import { BED_PREFERENCE_DEFAULT_ORDER } from '@/utils/bedPreferenceMeta'
import type { BedPreferenceId } from '@/types'
import { cn } from '@/utils/cn'

interface BedPreferenceListProps {
  /** Ranked so far, most preferred first. */
  order: BedPreferenceId[]
  onToggle: (id: BedPreferenceId) => void
}

/** Tap rooms in order of preference; tap a ranked room again to un-rank it. */
export function BedPreferenceList({ order, onToggle }: BedPreferenceListProps) {
  const { t } = useTranslation()

  return (
    <ul className="flex flex-col gap-2.5">
      {BED_PREFERENCE_DEFAULT_ORDER.map((meta) => {
        const index = order.indexOf(meta.id)
        const ranked = index >= 0
        const Icon = meta.icon
        const title = t(meta.titleKey)
        return (
          <li key={meta.id}>
            <button
              type="button"
              aria-pressed={ranked}
              aria-label={`${title}, ${ranked ? t('bedPreference.rankLabel', { rank: index + 1 }) : t('bedPreference.notRanked')}`}
              onClick={() => onToggle(meta.id)}
              className={cn(
                'flex min-h-19 w-full items-center gap-3.5 rounded-[1.125rem] border-2 bg-white px-4 py-3 text-left transition-[border-color,transform] duration-150 active:scale-[0.99]',
                ranked ? 'border-primary-700' : 'border-ink-150 hover:border-ink-300',
              )}
            >
              <span
                className={cn(
                  'tabular flex size-9 shrink-0 items-center justify-center rounded-full font-display text-body font-extrabold',
                  ranked ? 'bg-primary-700 text-white' : 'border-2 border-dashed border-ink-300',
                )}
                aria-hidden="true"
              >
                {ranked ? index + 1 : ''}
              </span>
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-ink-100 text-ink-700" aria-hidden="true">
                <Icon className="size-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-body font-bold break-words text-ink-900">{title}</span>
                <span className="block text-small break-words text-ink-600">{t(meta.descriptionKey)}</span>
                {(!ranked || index === 0) && (
                  <span className="mt-0.5 block text-meta font-bold text-primary-700" aria-hidden="true">
                    {ranked ? t('bedPreference.firstChoice') : t('bedPreference.tapToRank')}
                  </span>
                )}
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}
