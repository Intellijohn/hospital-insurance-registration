import { useEffect, useState } from 'react'
import { OPTIONAL_DOCUMENTS, REQUIRED_DOCUMENTS, type DocumentMeta } from '@/utils/documentMeta'
import { isDocumentSatisfied } from '@/utils/workflow'
import { useSessionStore } from '@/state/sessionStore'
import { useTranslation } from '@/i18n/useTranslation'
import type { CaptureMethod, DocumentTypeId } from '@/types'
import { fetchDocumentPdf, PDF_DOCUMENT_TYPES } from '@/services/api/documentPdfApi'
import { DocumentCard } from './DocumentCard'
import { DocumentViewer, type ViewerPage } from './DocumentViewer'

interface DocumentChecklistProps {
  /** `method` undefined lets the capture screen ask how the person wants to add it. */
  onOpenDocument: (documentType: DocumentTypeId, method?: CaptureMethod) => void
}

export function DocumentChecklist({ onOpenDocument }: DocumentChecklistProps) {
  const { t } = useTranslation()
  const documents = useSessionStore((state) => state.documents)
  const sessionId = useSessionStore((state) => state.sessionId)
  const [viewing, setViewing] = useState<DocumentMeta | null>(null)
  const [viewerPages, setViewerPages] = useState<ViewerPage[]>([])
  const [viewerLoading, setViewerLoading] = useState(false)
  const [viewerFailed, setViewerFailed] = useState(false)

  // Opening a document loads the PDF stored for it (Aadhaar front and back, insurance card). Other documents are
  // not stored as PDFs, so they show the thumbnail kept in the browser.
  useEffect(() => {
    if (!viewing) return
    let cancelled = false
    setViewerPages([])
    setViewerFailed(false)
    const thumbnail = documents[viewing.id].previewDataUrl
    if (!sessionId || !PDF_DOCUMENT_TYPES.includes(viewing.id)) {
      if (thumbnail) setViewerPages([{ src: thumbnail }])
      else setViewerFailed(true)
      return
    }
    setViewerLoading(true)
    fetchDocumentPdf(sessionId, viewing.id)
      .then(async (pdf) => {
        // Loaded on demand so pdf.js stays out of the main bundle.
        const { renderPdfPages, trimPageMargins } = await import('@/services/ocr/pdfRender')
        const rendered = await renderPdfPages(pdf)
        const pages = await Promise.all(rendered.map(async (page) => ({ dataUrl: await trimPageMargins(page.dataUrl) })))
        if (cancelled) return
        const sideLabels =
          viewing.id === 'aadhaar' && pages.length === 2 ? [t('capture.frontSideLabel'), t('capture.backSideLabel')] : []
        setViewerPages(pages.map((page, index) => ({ src: page.dataUrl, label: sideLabels[index] })))
      })
      .catch(() => {
        if (!cancelled) setViewerFailed(true)
      })
      .finally(() => {
        if (!cancelled) setViewerLoading(false)
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewing, sessionId])

  const requiredDone = REQUIRED_DOCUMENTS.filter((doc) => isDocumentSatisfied(documents[doc.id])).length

  const renderCard = (meta: DocumentMeta) => {
    const record = documents[meta.id]
    return (
      <DocumentCard
        key={meta.id}
        meta={meta}
        record={record}
        onAdd={(method) => onOpenDocument(meta.id, method)}
        onRetake={() => onOpenDocument(meta.id, record.captureMethod ?? 'camera')}
        onReplace={() => onOpenDocument(meta.id)}
        onView={() => setViewing(meta)}
      />
    )
  }

  return (
    <div className="flex flex-col gap-7">
      <DocumentViewer
        open={viewing !== null}
        title={viewing ? t(viewing.titleKey) : ''}
        pages={viewerPages}
        loading={viewerLoading}
        errorMessage={viewerFailed ? t('documents.viewerError') : undefined}
        loadingLabel={t('documents.viewerLoading')}
        closeLabel={t('documents.viewerClose')}
        zoomInLabel={t('documents.viewerZoomIn')}
        zoomOutLabel={t('documents.viewerZoomOut')}
        onClose={() => setViewing(null)}
      />
      <section aria-labelledby="required-heading">
        <div className="mb-3 flex items-baseline justify-between gap-3">
          <h2 id="required-heading" className="text-meta font-bold tracking-wider text-ink-600 uppercase">
            {t('documents.requiredGroup')}
          </h2>
          <p className="tabular shrink-0 text-small font-bold text-primary-700" aria-live="polite">
            {t('documents.requiredCount', { done: requiredDone, total: REQUIRED_DOCUMENTS.length })}
          </p>
        </div>
        <ul className="flex flex-col gap-3">{REQUIRED_DOCUMENTS.map(renderCard)}</ul>
      </section>

      <section aria-labelledby="optional-heading">
        <div className="mb-3 flex items-baseline justify-between gap-3">
          <h2 id="optional-heading" className="text-meta font-bold tracking-wider text-ink-600 uppercase">
            {t('documents.optionalGroup')}
          </h2>
          <p className="text-meta text-ink-600">{t('documents.optionalHint')}</p>
        </div>
        <ul className="flex flex-col gap-2">{OPTIONAL_DOCUMENTS.map(renderCard)}</ul>
      </section>
    </div>
  )
}
