import { ChevronLeft, X } from 'lucide-react'
import { useTranslation } from '@/i18n/useTranslation'
import { useSessionStore } from '@/state/sessionStore'
import { LanguageSwitch } from '@/components/common/LanguageSwitch'
import { cn } from '@/utils/cn'

interface AppHeaderProps {
  onBack?: () => void
  backLabel?: string
  backDisabled?: boolean
  /** Dark camera screen: a close (X) button instead of a back arrow. */
  dark?: boolean
}

/** Back arrow on the left, language switch on the right — the same on every inner screen. */
export function AppHeader({ onBack, backLabel, backDisabled = false, dark = false }: AppHeaderProps) {
  const { t } = useTranslation()
  const language = useSessionStore((state) => state.language)
  const Icon = dark ? X : ChevronLeft

  return (
    <header className={cn('sticky top-0 z-30', dark ? 'bg-[#0e1513]' : 'border-b border-ink-150 bg-white')}>
      <div className="mx-auto flex h-14 w-full max-w-xl items-center gap-1 px-2 sm:px-4">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            disabled={backDisabled}
            aria-label={backLabel ?? (dark ? t('capture.closeCamera') : t('common.back'))}
            className={cn(
              'flex size-11 shrink-0 items-center justify-center rounded-full transition-colors disabled:text-ink-300 disabled:hover:bg-transparent',
              dark ? 'bg-white/12 text-white hover:bg-white/20' : 'text-ink-800 hover:bg-ink-100 active:bg-ink-150',
            )}
          >
            <Icon className="size-6" aria-hidden="true" />
          </button>
        )}
        {language && <LanguageSwitch className="ml-auto" />}
      </div>
    </header>
  )
}
