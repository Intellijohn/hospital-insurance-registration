import type { ReactNode } from 'react'
import { useEffect, useRef } from 'react'
import { cn } from '@/utils/cn'

interface PageHeaderProps {
  title: string
  description?: ReactNode
  align?: 'start' | 'center'
  /** Move focus to the heading on mount so screen readers announce the new screen. */
  focusOnMount?: boolean
  /** Light text for dark screens. */
  inverted?: boolean
  className?: string
}

export function PageHeader({ title, description, align = 'start', focusOnMount = true, inverted = false, className }: PageHeaderProps) {
  const headingRef = useRef<HTMLHeadingElement | null>(null)

  useEffect(() => {
    if (focusOnMount) headingRef.current?.focus({ preventScroll: true })
  }, [focusOnMount, title])

  return (
    <div className={cn('mb-6', align === 'center' && 'text-center', className)}>
      <h1
        ref={headingRef}
        tabIndex={-1}
        className={cn('font-display text-display font-extrabold text-balance', inverted ? 'text-white' : 'text-ink-900')}
      >
        {title}
      </h1>
      {description && (
        <p
          className={cn(
            'mt-2 text-body text-pretty',
            inverted ? 'text-[#b8c6c1]' : 'text-ink-600',
            align === 'center' && 'mx-auto max-w-sm',
          )}
        >
          {description}
        </p>
      )}
    </div>
  )
}
