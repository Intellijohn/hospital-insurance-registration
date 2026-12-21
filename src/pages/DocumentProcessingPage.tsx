import { useEffect, useRef, useState } from 'react'
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom'
import { TriangleAlert } from 'lucide-react'
import { useTranslation } from '@/i18n/useTranslation'
import { useSessionStore } from '@/state/sessionStore'
import { DOCUMENT_META_BY_ID } from '@/utils/documentMeta'
import { makeThumbnail } from '@/utils/thumbnail'
import { cropToCard } from '@/services/ocr/ocrEngine'
import {
  processDocumentBackSide,
  processDocumentCapture,
  processDocumentFrontSide,
  type DocumentProcessResult,
} from '@/services/api/documentApi'
import { syncDocumentResult } from '@/services/api/sessionApi'
import { isServiceProblem } from '@/services/api/httpClient'
import { buildDocumentPdf, PDF_DOCUMENT_TYPES, uploadDocumentPdf } from '@/services/api/documentPdfApi'
import type { CaptureMethod, CapturedSideResult, DocumentTypeId } from '@/types'
import { AppShell } from '@/components/layout/AppShell'
import { PrimaryButton } from '@/components/common/PrimaryButton'
import { SecondaryButton } from '@/components/common/SecondaryButton'
import { ResultState } from '@/components/common/ResultState'
import { ProcessingState } from '@/components/documents/ProcessingState'

interface AcceptedImageItem {
  src: string
  /** Side label for two-sided documents. */
  label?: string
}

function AcceptedImages({ images }: { images: AcceptedImageItem[] }) {
  if (images.length === 0) return null
  const single = images.length === 1
  return (
    <div className="mt-6 flex w-full items-start justify-center gap-3">
      {images.map((image) => (
        <figure key={image.src.slice(-32)} className={single ? 'flex flex-col items-center' : 'flex min-w-0 flex-1 flex-col items-center'}>
          <img
            src={image.src}
            alt=""
            className={
              single
                ? 'block h-auto max-h-56 w-auto max-w-[min(20rem,85vw)] rounded-xl border border-ink-150 shadow-[0_1px_2px_rgb(22_34_47/0.06)]'
                : 'block h-auto max-h-40 w-full max-w-full rounded-xl border border-ink-150 object-contain shadow-[0_1px_2px_rgb(22_34_47/0.06)]'
            }
          />
          {image.label && <figcaption className="mt-2 text-small font-semibold text-ink-600">{image.label}</figcaption>}
        </figure>
      ))}
    </div>
  )
}

export function DocumentProcessingPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { state } = useLocation()
  const stageCapture = useSessionStore((store) => store.stageCapture)
  // Staging the next side must not invalidate this page before navigation commits.
  const [capture] = useState(() => {
    const pending = useSessionStore.getState().capture
    return pending?.id === state?.captureId ? pending : null
  })
  const { documentType } = useParams<{ documentType: string }>()

  const sessionId = useSessionStore((state) => state.sessionId)
  const language = useSessionStore((state) => state.language)
  const setDocumentProcessing = useSessionStore((state) => state.setDocumentProcessing)
  const setDocumentResult = useSessionStore((state) => state.setDocumentResult)

  const file = capture?.file
  const side = capture?.side
  const frontState = capture?.front

  const [attempt, setAttempt] = useState(1)
  const [result, setResult] = useState<DocumentProcessResult | null>(null)
  const [frontResult, setFrontResult] = useState<CapturedSideResult | null>(null)
  const [progress, setProgress] = useState(0)
  /** The accepted image(s), cropped to the card edges for card photos; both sides for two-sided documents. */
  const [acceptedImages, setAcceptedImages] = useState<AcceptedImageItem[]>([])
  const runningRef = useRef(false)

  const validDocumentType = documentType && documentType in DOCUMENT_META_BY_ID

  useEffect(() => {
    if (!file || !sessionId || !validDocumentType || runningRef.current) return
    const meta = DOCUMENT_META_BY_ID[documentType as DocumentTypeId]
    const isFrontStep = Boolean(meta.requiresBackSide) && side === 'front' && file.mimeType !== 'application/pdf'
    const isBackStep = Boolean(meta.requiresBackSide) && side === 'back' && Boolean(frontState)

    // Back side was requested but the front side's OCR text is gone (e.g. a refresh mid-flow);
    // the render guard below sends the user back to capture the front side again.
    if (Boolean(meta.requiresBackSide) && side === 'back' && !frontState) return

    runningRef.current = true
    setResult(null)
    setFrontResult(null)
    setAcceptedImages([])
    setProgress(0)

    if (isFrontStep) {
      processDocumentFrontSide({
        documentType: documentType as DocumentTypeId,
        sizeBytes: file.sizeBytes,
        dataUrl: file.dataUrl,
        onProgress: setProgress,
      }).then(
        async (outcome) => {
          if (outcome.outcome === 'ok') {
            // Keep the card cropped to its edges, not the full photo with its surrounding margin.
            const dataUrl = await cropToCard(file.dataUrl, meta.captureFrame)
            setFrontResult({
              dataUrl,
              captureMethod: file.captureMethod,
              ocrText: outcome.ocrText,
              confidence: outcome.confidence,
            })
          } else if (outcome.outcome === 'retake_required') {
            setResult({ outcome: 'retake_required', rejection: outcome.rejection })
          } else {
            setResult({ outcome: 'failed', systemProblem: outcome.systemProblem })
          }
          runningRef.current = false
        },
      )
      return
    }

    setDocumentProcessing(documentType as DocumentTypeId)

    const run =
      isBackStep && frontState
        ? processDocumentBackSide({
            sessionId,
            documentType: documentType as DocumentTypeId,
            front: { ocrText: frontState.ocrText, confidence: frontState.confidence },
            sizeBytes: file.sizeBytes,
            dataUrl: file.dataUrl,
            mimeType: file.mimeType,
            onProgress: setProgress,
          })
        : processDocumentCapture({
            sessionId,
            documentType: documentType as DocumentTypeId,
            sizeBytes: file.sizeBytes,
            dataUrl: file.dataUrl,
            mimeType: file.mimeType,
            onProgress: setProgress,
          })

    run.then(async (processed) => {
      if (useSessionStore.getState().sessionId !== sessionId) return
      let outcome = processed
      const capturedAt = new Date().toISOString()
      const isImage = file.mimeType !== 'application/pdf'
      // Photos are cropped to the card edges (the front side was already cropped at its own step).
      const croppedSource =
        outcome.outcome === 'accepted' && isImage ? await cropToCard(file.dataUrl, meta.captureFrame) : file.dataUrl
      // Aadhaar (front + back) and the insurance card are kept as a PDF in Blob Storage; the document only
      // counts as accepted once that PDF is stored, otherwise the patient is asked to try again.
      if (outcome.outcome === 'accepted' && PDF_DOCUMENT_TYPES.includes(documentType as DocumentTypeId)) {
        try {
          const pdf = await buildDocumentPdf(isBackStep && frontState ? [frontState.dataUrl, croppedSource] : [croppedSource])
          if (useSessionStore.getState().sessionId !== sessionId) return
          await uploadDocumentPdf(sessionId, documentType as DocumentTypeId, pdf)
        } catch (error) {
          console.warn('Document PDF upload failed', error)
          outcome = { outcome: 'failed', systemProblem: isServiceProblem(error) }
        }
      }
      // The document's thumbnail is the front side for two-sided documents.
      const previewSource =
        outcome.outcome === 'accepted' ? (isBackStep && frontState ? frontState.dataUrl : croppedSource) : undefined
      const previewDataUrl = previewSource ? (await makeThumbnail(previewSource)) || undefined : undefined
      if (outcome.outcome === 'accepted') {
        const images: AcceptedImageItem[] =
          isBackStep && frontState
            ? [
                { src: frontState.dataUrl, label: t('capture.frontSideLabel') },
                { src: croppedSource, label: t('capture.backSideLabel') },
              ]
            : [{ src: croppedSource }]
        setAcceptedImages(images.filter((image) => image.src.startsWith('data:image/')))
      }
      if (useSessionStore.getState().sessionId !== sessionId) return
      const record = {
        status: outcome.outcome,
        captureMethod: file.captureMethod,
        capturedAt,
        rejection: outcome.rejection,
        extractedFields: outcome.extractedFields,
        documentReference: outcome.documentReference,
      }
      try {
        await syncDocumentResult(sessionId, documentType as DocumentTypeId, record)
        if (useSessionStore.getState().sessionId !== sessionId) return
        setDocumentResult(documentType as DocumentTypeId, { ...record, previewDataUrl })
      } catch {
        if (useSessionStore.getState().sessionId !== sessionId) return
        setDocumentResult(documentType as DocumentTypeId, { status: 'failed' })
        outcome = { outcome: 'failed', systemProblem: true }
      }
      setResult(outcome)
      runningRef.current = false
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt, file, sessionId, validDocumentType, side])

  if (!language) return <Navigate to="/language" replace />
  if (!validDocumentType) return <Navigate to="/documents" replace />
  if (!file) return <Navigate to="/documents" replace />

  const meta = DOCUMENT_META_BY_ID[documentType as DocumentTypeId]
  if (meta.requiresBackSide && side === 'back' && !frontState) {
    return <Navigate to={`/documents/${documentType}`} replace />
  }

  const documentLabel = t(meta.titleKey)
  const sameMethod = file.captureMethod
  const otherMethod: CaptureMethod = sameMethod === 'camera' ? 'upload' : 'camera'
  const isBackStep = Boolean(meta.requiresBackSide) && side === 'back'

  const goToCapture = (method: CaptureMethod) =>
    isBackStep
      ? navigate(`/documents/${documentType}?mode=${method}&side=back`, { replace: true, state: stageCapture({ front: frontState }) })
      : navigate(`/documents/${documentType}?mode=${method}`, { replace: true })
  const goToBackSide = () =>
    frontResult && navigate(`/documents/${documentType}?side=back`, { state: stageCapture({ front: frontResult }) })
  const handleTryAgain = () => setAttempt((a) => a + 1)
  const handleContinue = () => navigate('/documents')

  const retakeLabel = (method: CaptureMethod) =>
    method === 'camera' ? t('processing.retakePhoto') : t('processing.chooseAnotherFile')

  let footer = null
  let content = <ProcessingState file={file} progress={progress} />

  if (frontResult && !result) {
    content = (
      <ResultState tone="success" title={t('capture.frontCapturedTitle')} body={t('capture.frontCapturedBody')}>
        <AcceptedImages images={[{ src: frontResult.dataUrl }]} />
      </ResultState>
    )
    footer = (
      <>
        <PrimaryButton onClick={goToBackSide}>{t('capture.continueToBack')}</PrimaryButton>
        <SecondaryButton onClick={() => goToCapture(sameMethod)}>{t('capture.retake')}</SecondaryButton>
      </>
    )
  } else if (result?.outcome === 'accepted') {
    content = (
      <ResultState
        tone="success"
        title={t('processing.acceptedTitle')}
        body={t('processing.acceptedBody', { document: documentLabel })}
      >
        <AcceptedImages images={acceptedImages} />
      </ResultState>
    )
    footer = <PrimaryButton onClick={handleContinue}>{t('processing.continue')}</PrimaryButton>
  } else if (result?.outcome === 'retake_required') {
    content = (
      <ResultState
        tone="error"
        title={result.rejection ? t(result.rejection.reasonKey) : t('processing.failedTitle')}
        body={result.rejection?.detailKey ? t(result.rejection.detailKey) : t('processing.failedBody')}
      />
    )
    footer = (
      <>
        <PrimaryButton onClick={() => goToCapture(sameMethod)}>
          {retakeLabel(sameMethod)}
        </PrimaryButton>
        <SecondaryButton onClick={() => goToCapture(otherMethod)}>
          {otherMethod === 'camera' ? t('processing.takePhotoInstead') : t('processing.chooseAnotherFile')}
        </SecondaryButton>
      </>
    )
  } else if (result?.outcome === 'failed' && result.systemProblem) {
    // Nothing is wrong with the photo, so the same one is sent again; asking for a retake would only waste effort.
    content = (
      <ResultState
        tone="warning"
        icon={TriangleAlert}
        title={t('processing.systemProblemTitle')}
        body={t('processing.systemProblemBody')}
      />
    )
    footer = <PrimaryButton onClick={handleTryAgain}>{t('processing.tryAgain')}</PrimaryButton>
  } else if (result?.outcome === 'failed') {
    content = <ResultState tone="error" title={t('processing.failedTitle')} body={t('processing.failedBody')} />
    footer = (
      <>
        <PrimaryButton onClick={handleTryAgain}>{t('processing.tryAgain')}</PrimaryButton>
        <SecondaryButton onClick={() => goToCapture(sameMethod)}>
          {retakeLabel(sameMethod)}
        </SecondaryButton>
      </>
    )
  }

  const title = result ? documentLabel : frontResult ? t('capture.frontCapturedTitle') : t('processing.title')

  return (
    <AppShell title={title} onBack={handleContinue} footer={footer} centered>
      {content}
    </AppShell>
  )
}
