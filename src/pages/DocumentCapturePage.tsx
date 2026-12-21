import { useRef, useState } from 'react'
import { Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Camera, CameraOff, FileUp } from 'lucide-react'
import { useTranslation } from '@/i18n/useTranslation'
import { useSessionStore } from '@/state/sessionStore'
import { DOCUMENT_META_BY_ID } from '@/utils/documentMeta'
import type { CaptureMethod, CapturedFile, DocumentTypeId } from '@/types'
import { AppShell } from '@/components/layout/AppShell'
import { PageHeader } from '@/components/layout/PageHeader'
import { PrimaryButton } from '@/components/common/PrimaryButton'
import { SecondaryButton } from '@/components/common/SecondaryButton'
import { TextButton } from '@/components/common/TextButton'
import { Notice } from '@/components/common/Notice'
import { ErrorState } from '@/components/common/ErrorState'
import { CaptureMethodChooser } from '@/components/documents/CaptureMethodChooser'
import { CameraCapture, type CameraCaptureHandle } from '@/components/documents/CameraCapture'
import { UploadDropzone } from '@/components/documents/UploadDropzone'
import { CapturePreview } from '@/components/documents/CapturePreview'

type Mode = 'choose' | CaptureMethod

function parseMode(value: string | null): Mode {
  return value === 'camera' || value === 'upload' ? value : 'choose'
}

export function DocumentCapturePage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { state } = useLocation()
  const stageCapture = useSessionStore((store) => store.stageCapture)
  const [capture] = useState(() => useSessionStore.getState().capture)
  const { documentType } = useParams<{ documentType: string }>()
  const [searchParams] = useSearchParams()
  const language = useSessionStore((state) => state.language)
  const record = useSessionStore((state) =>
    documentType && documentType in DOCUMENT_META_BY_ID ? state.documents[documentType as DocumentTypeId] : undefined,
  )

  const [mode, setMode] = useState<Mode>(() => parseMode(searchParams.get('mode')))
  const [captured, setCaptured] = useState<CapturedFile | null>(null)
  const [cameraReady, setCameraReady] = useState(false)
  const [cardGreen, setCardGreen] = useState(false)
  const [cameraFailed, setCameraFailed] = useState(false)
  const [cameraAttempt, setCameraAttempt] = useState(0)
  const cameraRef = useRef<CameraCaptureHandle | null>(null)

  if (!language) return <Navigate to="/language" replace />
  if (!documentType || !(documentType in DOCUMENT_META_BY_ID)) return <Navigate to="/documents" replace />

  const meta = DOCUMENT_META_BY_ID[documentType as DocumentTypeId]
  const isBackSide = Boolean(meta.requiresBackSide) && searchParams.get('side') === 'back'
  const frontSideResult = capture?.id === state?.captureId ? capture?.front : undefined

  // Lost the front side's OCR text (e.g. a refresh mid-flow) — start the two-side capture over.
  if (isBackSide && !frontSideResult) return <Navigate to={`/documents/${documentType}`} replace />

  const title = t(meta.titleKey)
  const pageTitle = meta.requiresBackSide ? `${title} — ${t(isBackSide ? 'capture.backSideLabel' : 'capture.frontSideLabel')}` : title
  const isOptional = meta.requirement === 'optional'
  const canSkip = isOptional && (!record || record.status === 'not_uploaded')

  const switchMode = (next: Mode) => {
    setCameraFailed(false)
    setMode(next)
  }

  // Cards are guided by the live check: the capture button only shows once the frame turns green.
  const canCapture = cameraReady && (meta.captureFrame !== 'card' || cardGreen)

  const handleTakePhoto = () => {
    if (!canCapture) return
    const file = cameraRef.current?.capture()
    if (file) setCaptured(file)
  }

  const handleRetake = () => setCaptured(null)

  const handleConfirm = () => {
    if (!captured) return
    if (meta.requiresBackSide) {
      navigate(`/documents/${documentType}/processing`, {
        state: stageCapture({ file: captured, side: isBackSide ? 'back' : 'front', front: frontSideResult }),
      })
    } else {
      navigate(`/documents/${documentType}/processing`, { state: stageCapture({ file: captured }) })
    }
  }

  const skipButton = canSkip ? (
    <SecondaryButton onClick={() => navigate('/documents')}>{t('capture.skipForNow')}</SecondaryButton>
  ) : null

  let footer = null
  if (captured) {
    footer = (
      <>
        <PrimaryButton onClick={handleConfirm}>{t('capture.useThis')}</PrimaryButton>
        <SecondaryButton onClick={handleRetake}>
          {t(captured.captureMethod === 'camera' ? 'capture.retake' : 'capture.chooseDifferent')}
        </SecondaryButton>
      </>
    )
  } else if (mode === 'camera' && !cameraFailed) {
    footer = (
      canCapture && (
        <PrimaryButton onClick={handleTakePhoto}>
          <Camera className="size-5" aria-hidden="true" />
          {t('capture.takePhoto')}
        </PrimaryButton>
      )
    )
  } else if (skipButton) {
    footer = skipButton
  }

  // Live camera: a dark, full-screen viewfinder with a big shutter button.
  if (mode === 'camera' && !captured && !cameraFailed) {
    return (
      <AppShell
        title={pageTitle}
        dark
        onBack={() => navigate('/documents')}
        footer={
          <div className="flex items-center justify-between px-5 pt-1 pb-4">
            <button
              type="button"
              onClick={() => switchMode('upload')}
              aria-label={t('capture.useFileInstead')}
              className="flex size-14 items-center justify-center rounded-2xl bg-white/12 text-white transition-colors hover:bg-white/20"
            >
              <FileUp className="size-6" aria-hidden="true" />
            </button>
            {canCapture ? (
              <button
                type="button"
                onClick={handleTakePhoto}
                aria-label={t('capture.takePhoto')}
                className="flex size-21 animate-pop items-center justify-center rounded-full border-4 border-white p-1.5 transition-transform active:scale-95"
              >
                <span className="size-full rounded-full bg-success-500" />
              </button>
            ) : (
              <span className="size-21" aria-hidden="true" />
            )}
            <span className="size-14" aria-hidden="true" />
          </div>
        }
      >
        <PageHeader
          title={title}
          description={meta.requiresBackSide ? t(isBackSide ? 'capture.backSideLabel' : 'capture.frontSideLabel') : undefined}
          align="center"
          inverted
          className="mb-4"
        />
        {meta.requiresBackSide && (
          <div className="mb-5 flex justify-center gap-1.5" aria-hidden="true">
            <span className={isBackSide ? 'rounded-full bg-white/12 px-3.5 py-1.5 text-meta font-semibold text-[#d5dfdc]' : 'rounded-full bg-white px-3.5 py-1.5 text-meta font-bold text-ink-900'}>
              1 · {t('capture.frontSideLabel')}
            </span>
            <span className={isBackSide ? 'rounded-full bg-white px-3.5 py-1.5 text-meta font-bold text-ink-900' : 'rounded-full bg-white/12 px-3.5 py-1.5 text-meta font-semibold text-[#d5dfdc]'}>
              2 · {t('capture.backSideLabel')}
            </span>
          </div>
        )}
        <CameraCapture
          ref={cameraRef}
          frame={meta.captureFrame}
          attempt={cameraAttempt}
          onReadyChange={setCameraReady}
          onCardReadyChange={setCardGreen}
          onAutoCapture={handleTakePhoto}
          onError={() => setCameraFailed(true)}
        />
        <div className="mt-5 text-center">
          <p className="text-body font-bold text-white">{t('capture.frameInstruction')}</p>
          <p className="mt-1 text-small text-[#b8c6c1]">{t('capture.qualityInstruction')}</p>
        </div>
      </AppShell>
    )
  }

  return (
    <AppShell title={pageTitle} onBack={() => navigate('/documents')} footer={footer}>
      <PageHeader title={pageTitle} description={t(meta.descriptionKey)} className="mb-5" />

      {meta.requiresBackSide && !captured && mode !== 'camera' && (
        <Notice className="mb-6">{t(isBackSide ? 'capture.backSideNotice' : 'capture.frontSideNotice')}</Notice>
      )}

      {isOptional && !captured && mode !== 'camera' && (
        <Notice className="mb-6">{t('capture.optionalNotice')}</Notice>
      )}

      {captured ? (
        <CapturePreview file={captured} documentLabel={title} />
      ) : mode === 'choose' ? (
        <CaptureMethodChooser onChoose={switchMode} />
      ) : mode === 'camera' ? (
        cameraFailed ? (
          <ErrorState
            icon={CameraOff}
            title={t('capture.cameraUnavailable.title')}
            body={t('capture.cameraUnavailable.body')}
            actions={
              <>
                <PrimaryButton onClick={() => switchMode('upload')}>
                  {t('capture.useFileInstead')}
                </PrimaryButton>
                <SecondaryButton
                  onClick={() => {
                    setCameraFailed(false)
                    setCameraAttempt((attempt) => attempt + 1)
                  }}
                >
                  {t('capture.cameraUnavailable.retry')}
                </SecondaryButton>
              </>
            }
          />
        ) : (
          <>
            <p className="mb-3 text-center text-body font-medium text-ink-900">{t('capture.frameInstruction')}</p>
            <CameraCapture
              ref={cameraRef}
              frame={meta.captureFrame}
              attempt={cameraAttempt}
              onReadyChange={setCameraReady}
              onCardReadyChange={setCardGreen}
              onAutoCapture={handleTakePhoto}
              onError={() => setCameraFailed(true)}
            />
            <div className="mt-3 text-center">
              <p className="text-small text-ink-600">{t('capture.qualityInstruction')}</p>
              <TextButton onClick={() => switchMode('upload')} className="mt-3">
                <FileUp className="size-4" aria-hidden="true" />
                {t('capture.useFileInstead')}
              </TextButton>
            </div>
          </>
        )
      ) : (
        <>
          <UploadDropzone onFile={setCaptured} />
          <div className="mt-3 text-center">
            <TextButton onClick={() => switchMode('camera')}>
              <Camera className="size-4" aria-hidden="true" />
              {t('capture.useCameraInstead')}
            </TextButton>
          </div>
        </>
      )}
    </AppShell>
  )
}
