import type { DocumentMeta } from '@/utils/documentMeta'
import { cn } from '@/utils/cn'

interface DocumentLogoProps {
  meta: DocumentMeta
  /** Tailwind size classes for the tile, e.g. "size-11". */
  className?: string
}

/** The document's logo (Aadhaar, MEDISEP) on a white tile, or its icon on a tinted tile when it has none. */
export function DocumentLogo({ meta, className }: DocumentLogoProps) {
  const Icon = meta.icon
  if (meta.logo) {
    return (
      <span
        className={cn('flex shrink-0 items-center justify-center rounded-xl border border-ink-150 bg-white p-1', className)}
        aria-hidden="true"
      >
        <img src={meta.logo} alt="" className="max-h-full max-w-full object-contain" />
      </span>
    )
  }
  return (
    <span
      className={cn('flex shrink-0 items-center justify-center rounded-xl bg-primary-50 text-primary-700', className)}
      aria-hidden="true"
    >
      <Icon className="size-5" />
    </span>
  )
}
