import type { ReactNode } from 'react'

interface ReviewSectionProps {
  id: string
  title: string
  description?: string
  action?: ReactNode
  children: ReactNode
}

export function ReviewSection({ id, title, description, action, children }: ReviewSectionProps) {
  return (
    <section aria-labelledby={id} className="rounded-[1.125rem] bg-white px-4 py-4 shadow-[0_1px_2px_rgb(20_32_29/0.06)] sm:px-5 sm:py-5">
      <div className="mb-2 flex min-h-11 flex-wrap items-center justify-between gap-x-3">
        <h2 id={id} className="min-w-0 font-display text-title font-bold text-ink-900">
          {title}
        </h2>
        {action && <div className="-mr-3 ml-auto shrink-0">{action}</div>}
      </div>
      {description && <p className="-mt-1 mb-3 text-small text-ink-600">{description}</p>}
      {children}
    </section>
  )
}
