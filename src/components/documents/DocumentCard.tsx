import { Camera, Check, Eye, FileUp, Plus, RotateCcw } from 'lucide-react'
import { useTranslation } from '@/i18n/useTranslation'
import type { DocumentMeta } from '@/utils/documentMeta'
import { DOCUMENT_STATUS_DISPLAY } from '@/utils/documentStatus'
import type { CaptureMethod, DocumentRecord } from '@/types'
import { cn } from '@/utils/cn'
import { StatusBadge } from '@/components/common/StatusBadge'
import { TextButton } from '@/components/common/TextButton'
import { DocumentLogo } from './DocumentLogo'

interface DocumentCardProps {
  meta: DocumentMeta
  record: DocumentRecord
  /** `method` skips the "how would you like to add it?" step. */
  onAdd: (method?: CaptureMethod) => void
  onRetake: () => void
  onReplace: () => void
  onView: () => void
}

export function DocumentCard({ meta, record, onAdd, onRetake, onReplace, onView }: DocumentCardProps) {
  const { t } = useTranslation()
  const Icon = meta.icon
  const title = t(meta.titleKey)
  const status = DOCUMENT_STATUS_DISPLAY[record.status]
  const isEmpty = record.status === 'not_uploaded'
  const isSettled = record.status === 'accepted' || record.status === 'review_required'
  const needsRetry = record.status === 'retake_required' || record.status === 'failed'
  const isOptional = meta.requirement === 'optional'
  const titleId = `doc-${meta.id}-title`

  // Optional and not yet added: a slim row so the required items stay the focus.
  if (isEmpty && isOptional) {
    return (
      <li aria-labelledby={titleId} className="flex items-center gap-3 rounded-[1.125rem] bg-white py-2.5 pr-2 pl-4">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-ink-100 text-ink-700" aria-hidden="true">
          <Icon className="size-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span id={titleId} className="block text-small font-semibold text-ink-900">
            {title}
          </span>
          <span className="block text-meta text-ink-600">{t(meta.descriptionKey)}</span>
        </span>
        <TextButton onClick={() => onAdd()} aria-label={`${t('documents.addAction')}: ${title}`}>
          <Plus className="size-4" aria-hidden="true" />
          {t('review.add')}
        </TextButton>
      </li>
    )
  }

  return (
    <li
      aria-labelledby={titleId}
      className={cn(
        'rounded-[1.125rem] bg-white p-4 transition-colors sm:p-5',
        isEmpty && 'border-2 border-dashed border-primary-200',
        needsRetry && 'border-2 border-error-100',
      )}
    >
      <div className="flex items-center gap-3.5">
        <span className="relative shrink-0" aria-hidden="true">
          <DocumentLogo meta={meta} className="size-12" />
          {record.status === 'accepted' && (
            <span className="absolute -right-1.5 -bottom-1.5 flex size-6 animate-pop items-center justify-center rounded-full border-2 border-white bg-success-600 text-white">
              <Check className="size-3" strokeWidth={3.5} />
            </span>
          )}
        </span>

        <div className="min-w-0 flex-1">
          <h3 id={titleId} className="text-body font-bold text-ink-900">
            {title}
          </h3>
          {isEmpty ? (
            <p className="text-small text-ink-600">{t(meta.descriptionKey)}</p>
          ) : (
            <StatusBadge tone={status.tone} icon={status.icon} label={t(status.labelKey)} spin={status.spin} />
          )}
        </div>

        {isSettled && (
          <TextButton onClick={onView} aria-label={`${t('documents.viewAction')}: ${title}`}>
            <Eye className="size-4" aria-hidden="true" />
            {t('documents.viewAction')}
          </TextButton>
        )}
        {(isSettled || record.status === 'processing') && (
          <TextButton
            onClick={isSettled ? onReplace : onRetake}
            aria-label={`${t(isSettled ? 'documents.replaceAction' : 'documents.retakeAction')}: ${title}`}
            className="-mr-2"
          >
            {t(isSettled ? 'documents.replaceAction' : 'documents.retakeAction')}
          </TextButton>
        )}
      </div>

      {isEmpty && (
        <div className="mt-4 grid grid-cols-2 gap-2.5 [&:lang(ml)]:grid-cols-1">
          {meta.allowCamera && (
            <button
              type="button"
              onClick={() => onAdd('camera')}
              aria-label={`${t('capture.cameraOption')}: ${title}`}
              className="inline-flex min-h-12 min-w-0 items-center justify-center gap-2 rounded-2xl bg-primary-700 px-3 py-2 text-small font-bold text-white transition-[background-color,transform] duration-150 hover:bg-primary-800 active:scale-[0.985]"
            >
              <Camera className="size-5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 text-center">{t('capture.cameraOption')}</span>
            </button>
          )}
          {meta.allowUpload && (
            <button
              type="button"
              onClick={() => onAdd('upload')}
              aria-label={`${t('capture.fileOption')}: ${title}`}
              className={cn(
                'inline-flex min-h-12 min-w-0 items-center justify-center gap-2 rounded-2xl border border-ink-200 bg-white px-3 py-2 text-small font-bold text-ink-900 transition-[background-color,transform] duration-150 hover:bg-ink-50 active:scale-[0.985]',
                !meta.allowCamera && 'col-span-2',
              )}
            >
              <FileUp className="size-5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 text-center">{t('capture.fileOption')}</span>
            </button>
          )}
        </div>
      )}

      {needsRetry && (
        <button
          type="button"
          onClick={onRetake}
          aria-label={`${t('documents.retakeAction')}: ${title}`}
          className="mt-4 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-primary-700 px-4 text-body font-bold text-white transition-[background-color,transform] duration-150 hover:bg-primary-800 active:scale-[0.985]"
        >
          <RotateCcw className="size-5" aria-hidden="true" />
          {t('documents.retakeAction')}
        </button>
      )}
    </li>
  )
}
