import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Loader2, ZoomIn, ZoomOut, X } from 'lucide-react'
import { cn } from '@/utils/cn'
import { PrimaryButton } from '@/components/common/PrimaryButton'

export interface ViewerPage {
  src: string
  label?: string
}

interface DocumentViewerProps {
  open: boolean
  title: string
  pages: ViewerPage[]
  loading: boolean
  /** Shown instead of the pages when they couldn't be loaded. */
  errorMessage?: string
  loadingLabel: string
  closeLabel: string
  zoomInLabel: string
  zoomOutLabel: string
  onClose: () => void
}

/** Full-size look at an uploaded document: one page at a time (tabs when there are several), with a zoom toggle. */
export function DocumentViewer({
  open,
  title,
  pages,
  loading,
  errorMessage,
  loadingLabel,
  closeLabel,
  zoomInLabel,
  zoomOutLabel,
  onClose,
}: DocumentViewerProps) {
  const [current, setCurrent] = useState(0)
  const [zoomed, setZoomed] = useState(false)

  // Each opening starts on the first page, fitted to the window.
  const close = useCallback(() => {
    setCurrent(0)
    setZoomed(false)
    onClose()
  }, [onClose])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open, close])

  if (!open) return null

  const page = pages[current]
  const showTabs = pages.length > 1 && pages.every((p) => p.label)

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="document-viewer-title"
      className="fixed inset-0 z-50 flex items-end justify-center bg-ink-900/60 px-3 pb-3 backdrop-blur-[2px] sm:items-center sm:px-4 sm:pb-4"
      onClick={close}
    >
      <div
        className="flex max-h-[92dvh] w-full max-w-lg animate-pop flex-col overflow-hidden rounded-[1.25rem] bg-white shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-5 pt-4 pb-3">
          <h2 id="document-viewer-title" className="min-w-0 flex-1 truncate font-display text-title font-bold text-ink-900">
            {title}
          </h2>
          <button
            type="button"
            onClick={close}
            aria-label={closeLabel}
            className="flex size-9 shrink-0 items-center justify-center rounded-full text-ink-600 transition-colors hover:bg-ink-100 hover:text-ink-900"
          >
            <X className="size-5" aria-hidden="true" />
          </button>
        </div>

        {showTabs && !loading && !errorMessage && (
          <div role="tablist" aria-label={title} className="mx-5 mb-3 flex gap-1 rounded-xl bg-ink-100 p-1">
            {pages.map((p, index) => (
              <button
                key={index}
                type="button"
                role="tab"
                aria-selected={index === current}
                onClick={() => {
                  setCurrent(index)
                  setZoomed(false)
                }}
                className={cn(
                  'min-h-10 flex-1 rounded-lg px-3 text-small font-bold transition-colors',
                  index === current ? 'bg-white text-primary-700 shadow-sm' : 'text-ink-600 hover:text-ink-900',
                )}
              >
                {p.label}
              </button>
            ))}
          </div>
        )}

        <div className="min-h-40 flex-1 overflow-auto bg-ink-100 p-3">
          {loading && (
            <p className="flex h-40 items-center justify-center gap-2 text-small text-ink-600" role="status">
              <Loader2 className="size-5 animate-spin" aria-hidden="true" />
              {loadingLabel}
            </p>
          )}
          {!loading && errorMessage && <p className="flex h-40 items-center justify-center px-4 text-center text-small text-error-700">{errorMessage}</p>}
          {!loading && !errorMessage && page && (
            <img
              src={page.src}
              alt={page.label ? `${title} - ${page.label}` : title}
              className={cn('mx-auto rounded-lg bg-white shadow-sm', zoomed ? 'max-w-none' : 'w-full')}
              style={zoomed ? { width: '220%' } : undefined}
            />
          )}
        </div>

        <div className="flex items-center gap-3 p-4">
          {!loading && !errorMessage && page && (
            <button
              type="button"
              onClick={() => setZoomed((value) => !value)}
              aria-pressed={zoomed}
              aria-label={zoomed ? zoomOutLabel : zoomInLabel}
              className="flex size-12 shrink-0 items-center justify-center rounded-2xl border border-ink-200 bg-white text-ink-900 transition-colors hover:bg-ink-50"
            >
              {zoomed ? <ZoomOut className="size-5" aria-hidden="true" /> : <ZoomIn className="size-5" aria-hidden="true" />}
            </button>
          )}
          <PrimaryButton onClick={close}>{closeLabel}</PrimaryButton>
        </div>
      </div>
    </div>,
    document.body,
  )
}
