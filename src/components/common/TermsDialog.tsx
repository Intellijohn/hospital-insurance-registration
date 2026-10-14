import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { PrimaryButton } from './PrimaryButton'

interface TermsSection {
  heading: string
  body: string
}

interface TermsDialogProps {
  open: boolean
  title: string
  intro: string
  sections: TermsSection[]
  closeLabel: string
  lang?: string
  onClose: () => void
}

/** Scrollable terms sheet with a single close action. */
export function TermsDialog({ open, title, intro, sections, closeLabel, lang, onClose }: TermsDialogProps) {
  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  if (!open) return null

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="terms-dialog-title"
      lang={lang}
      className="fixed inset-0 z-50 flex items-end justify-center bg-ink-900/50 px-4 pb-4 backdrop-blur-[1px] sm:items-center"
      onClick={onClose}
    >
      <div
        className="flex max-h-[85dvh] w-full max-w-md flex-col rounded-2xl bg-white shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="terms-dialog-title" className="px-6 pt-6 text-lg font-bold text-ink-900">
          {title}
        </h2>
        <div className="mt-3 flex-1 overflow-y-auto px-6 text-[15px] leading-relaxed text-ink-700">
          <p>{intro}</p>
          <ol className="mt-4 flex flex-col gap-4">
            {sections.map((section, index) => (
              <li key={section.heading}>
                <h3 className="font-bold text-ink-900">
                  {index + 1}. {section.heading}
                </h3>
                <p className="mt-1">{section.body}</p>
              </li>
            ))}
          </ol>
        </div>
        <div className="p-6 pt-4">
          <PrimaryButton onClick={onClose}>{closeLabel}</PrimaryButton>
        </div>
      </div>
    </div>,
    document.body,
  )
}
