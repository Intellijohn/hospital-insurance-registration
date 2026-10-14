import { useTranslation } from '@/i18n/useTranslation'
import { useSessionStore } from '@/state/sessionStore'
import { syncSessionLanguage } from '@/services/api/sessionApi'
import type { LanguageCode } from '@/types'
import { cn } from '@/utils/cn'

const LANGS: { code: LanguageCode; label: string }[] = [
  { code: 'en', label: 'EN' },
  { code: 'ml', label: 'മല' },
]

/** Small EN | മല pill. Saves the choice straight away, so every screen switches language at once. */
export function LanguageSwitch({ className }: { className?: string }) {
  const { t, language } = useTranslation()
  const sessionId = useSessionStore((state) => state.sessionId)
  const setLanguage = useSessionStore((state) => state.setLanguage)

  const change = (code: LanguageCode) => {
    if (code === language) return
    setLanguage(code)
    if (sessionId) syncSessionLanguage(sessionId, code).catch(() => console.warn('Language sync failed'))
  }

  return (
    <div
      role="group"
      aria-label={t('common.changeLanguage')}
      className={cn('flex shrink-0 gap-0.5 rounded-full border border-ink-200 bg-white p-[3px]', className)}
    >
      {LANGS.map(({ code, label }) => {
        const active = code === language
        return (
          <button
            key={code}
            type="button"
            lang={code}
            aria-pressed={active}
            onClick={() => change(code)}
            className={cn(
              'min-h-9 min-w-11 rounded-full px-2.5 text-meta font-bold transition-colors',
              active ? 'bg-primary-700 text-white' : 'text-ink-600 hover:bg-ink-100',
            )}
          >
            {label}
          </button>
        )
      })}
    </div>
  )
}
