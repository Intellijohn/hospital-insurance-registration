import type { ReactNode } from 'react'
import { useEffect } from 'react'
import { useTranslation } from '@/i18n/useTranslation'
import { cn } from '@/utils/cn'
import { AppHeader } from './AppHeader'
import { BottomActionBar } from './BottomActionBar'
import { ProgressIndicator, type ProgressStep } from './ProgressIndicator'

interface AppShellProps {
  /** Used for the browser tab title. */
  title: string
  step?: ProgressStep
  onBack?: () => void
  backDisabled?: boolean
  footer?: ReactNode
  /** Full-bleed brand block shown instead of the header (welcome, success). */
  hero?: ReactNode
  /** Dark camera-style screen. */
  dark?: boolean
  /** Vertically centre short status screens (processing). */
  centered?: boolean
  children: ReactNode
}

export function AppShell({ title, step, onBack, backDisabled, footer, hero, dark = false, centered = false, children }: AppShellProps) {
  const { t } = useTranslation()

  useEffect(() => {
    document.title = `${title} – ${t('app.name')}`
  }, [title, t])

  return (
    <div className={cn('flex min-h-dvh flex-col', dark && 'bg-[#0e1513] text-white')}>
      {hero ?? <AppHeader onBack={onBack} backDisabled={backDisabled} dark={dark} />}
      <div className={cn('flex flex-1 flex-col', centered && 'sm:justify-center sm:pb-[8vh]')}>
        <main
          className={cn(
            'mx-auto flex w-full max-w-xl flex-1 animate-enter flex-col px-4 pb-10 sm:flex-none sm:px-6',
            hero ? 'pt-5 sm:pt-6' : 'pt-5 sm:pt-10',
            centered && 'justify-center',
          )}
        >
          {step && <ProgressIndicator currentStep={step} />}
          {children}
        </main>
        {footer && <BottomActionBar dark={dark}>{footer}</BottomActionBar>}
      </div>
    </div>
  )
}
