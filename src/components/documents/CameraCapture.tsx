import type { Ref } from 'react'
import { useEffect, useImperativeHandle, useRef, useState } from 'react'
import { Check, Loader2 } from 'lucide-react'
import { useTranslation } from '@/i18n/useTranslation'
import type { CapturedFile } from '@/types'
import type { CaptureFrame } from '@/utils/documentMeta'
import { cn } from '@/utils/cn'
import { assessCardFrame, LIVE_ANALYSIS_WIDTH, type LiveCardHint } from '@/services/ocr/liveCardCheck'

export interface CameraCaptureHandle {
  capture: () => CapturedFile | null
}

interface CameraCaptureProps {
  ref?: Ref<CameraCaptureHandle>
  frame: CaptureFrame
  /** Bump to restart the camera after a failure. */
  attempt: number
  onReadyChange: (ready: boolean) => void
  /** Card frames only: true while the live check shows the card is lined up, sharp and well lit (the green frame). */
  onCardReadyChange?: (ready: boolean) => void
  /** Card frames only: called when the frame has stayed green for the whole countdown, to take the photo automatically. */
  onAutoCapture?: () => void
  onError: () => void
}

const LIVE_HINT_KEYS: Record<LiveCardHint, string> = {
  ready: 'capture.live.ready',
  alignCard: 'capture.live.alignCard',
  tooDark: 'capture.live.tooDark',
  glare: 'capture.live.glare',
  blurry: 'capture.live.blurry',
  fingers: 'capture.live.fingers',
}

const CORNER = 'absolute size-7 transition-colors duration-200'

// How often the viewfinder is checked, and how many checks in a row must pass before it says ready, so the
// green frame doesn't flicker while the card is still moving.
const LIVE_CHECK_INTERVAL_MS = 250
const READY_STREAK = 3
// Seconds the frame must stay green before the photo is taken automatically.
const AUTO_CAPTURE_SECONDS = 3

// Keep in sync with the container/overlay classes rendered below.
const CONTAINER_ASPECT: Record<CaptureFrame, number> = { card: 4 / 3, page: 3 / 4 }
const GUIDE_ASPECT: Record<CaptureFrame, number> = { card: 1.586, page: 0.707 }
const GUIDE_FRACTION: Record<CaptureFrame, number> = { card: 0.84, page: 0.86 }
// The photo takes in a margin around the card guide, so a card lined up with the guide still shows all four edges
// against the background. That is what lets the edge check tell a full card from a zoomed-in or cut-off shot.
const CAPTURE_MARGIN: Record<CaptureFrame, number> = { card: 1.18, page: 1 }

/** Source rect (in video pixels) for the guide box, accounting for the video's object-cover crop. */
function getGuideSourceRect(video: HTMLVideoElement, frame: CaptureFrame) {
  const containerAspect = CONTAINER_ASPECT[frame]
  const nativeAspect = video.videoWidth / video.videoHeight

  const visible =
    nativeAspect > containerAspect
      ? { w: video.videoHeight * containerAspect, h: video.videoHeight }
      : { w: video.videoWidth, h: video.videoWidth / containerAspect }
  const offsetX = (video.videoWidth - visible.w) / 2
  const offsetY = (video.videoHeight - visible.h) / 2

  // guide box is centered within the container, sized as a fraction of width (card) or height (page)
  const guideWFrac = frame === 'card' ? GUIDE_FRACTION.card : (GUIDE_FRACTION.page * GUIDE_ASPECT.page) / containerAspect
  const guideHFrac = frame === 'card' ? GUIDE_FRACTION.card / GUIDE_ASPECT.card * containerAspect : GUIDE_FRACTION.page

  const captureW = Math.min(1, guideWFrac * CAPTURE_MARGIN[frame])
  const captureH = Math.min(1, guideHFrac * CAPTURE_MARGIN[frame])
  return {
    sx: offsetX + ((1 - captureW) / 2) * visible.w,
    sy: offsetY + ((1 - captureH) / 2) * visible.h,
    sw: captureW * visible.w,
    sh: captureH * visible.h,
  }
}

export function CameraCapture({ ref, frame, attempt, onReadyChange, onCardReadyChange, onAutoCapture, onError }: CameraCaptureProps) {
  const { t } = useTranslation()
  const [ready, setReady] = useState(false)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const [liveHint, setLiveHint] = useState<LiveCardHint | null>(null)
  const cardReady = liveHint === 'ready'

  useEffect(() => {
    onCardReadyChange?.(cardReady)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cardReady])

  // Counts down while the frame is green and takes the photo at zero. Losing green (the card moved) cancels it.
  const [countdown, setCountdown] = useState<number | null>(null)
  const onAutoCaptureRef = useRef(onAutoCapture)
  useEffect(() => {
    onAutoCaptureRef.current = onAutoCapture
  })
  const autoCapture = Boolean(onAutoCapture)
  useEffect(() => {
    if (!cardReady || !autoCapture) return
    let remaining = AUTO_CAPTURE_SECONDS
    const timer = window.setInterval(() => {
      remaining -= 1
      if (remaining > 0) {
        setCountdown(remaining)
        return
      }
      window.clearInterval(timer)
      onAutoCaptureRef.current?.()
    }, 1000)
    return () => {
      window.clearInterval(timer)
      setCountdown(null)
    }
  }, [cardReady, autoCapture])
  const secondsLeft = cardReady && autoCapture ? (countdown ?? AUTO_CAPTURE_SECONDS) : null

  useEffect(() => {
    let cancelled = false
    setReady(false)
    onReadyChange(false)

    navigator.mediaDevices
      // Without a size hint phones hand back a 640x480 stream (~400px wide after the card crop). The
      // Aadhaar QR is ~150 modules across and needs ~5px per module, so the card must be ~2000px wide. These are only preferences,
      // so a lower-end camera falls back to its best available size.
      .getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 3840 }, height: { ideal: 2160 } },
        audio: false,
      })
      .then(async (stream) => {
        // Effects re-run under StrictMode; release a stream that arrives after this run was torn down.
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop())
          return
        }
        streamRef.current = stream
        if (videoRef.current) {
          videoRef.current.srcObject = stream
          await videoRef.current.play()
        }
        if (!cancelled) {
          setReady(true)
          onReadyChange(true)
        }
      })
      .catch(() => {
        if (!cancelled) onError()
      })

    return () => {
      cancelled = true
      streamRef.current?.getTracks().forEach((track) => track.stop())
      streamRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt])

  // Live guidance (cards only): tells the patient when the card is lined up, sharp and well lit.
  useEffect(() => {
    if (!ready || frame !== 'card') return
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return
    let streak = 0
    const timer = window.setInterval(() => {
      const video = videoRef.current
      if (!video || video.videoWidth === 0) return
      const { sx, sy, sw, sh } = getGuideSourceRect(video, frame)
      canvas.width = LIVE_ANALYSIS_WIDTH
      canvas.height = Math.round((LIVE_ANALYSIS_WIDTH * sh) / sw)
      ctx.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height)
      const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height)
      const gray = new Float32Array(width * height)
      for (let i = 0; i < gray.length; i++) gray[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]
      const { hint } = assessCardFrame(gray, width, height, { x: 1 / CAPTURE_MARGIN[frame], y: 1 / CAPTURE_MARGIN[frame] }, data)
      streak = hint === 'ready' ? streak + 1 : 0
      // Lined up but not yet steady for long enough: ask for a moment of stillness rather than showing green.
      setLiveHint(hint === 'ready' && streak < READY_STREAK ? 'blurry' : hint)
    }, LIVE_CHECK_INTERVAL_MS)
    return () => {
      window.clearInterval(timer)
      setLiveHint(null)
    }
  }, [ready, frame, attempt])

  useImperativeHandle(ref, () => ({
    capture: () => {
      const video = videoRef.current
      const canvas = canvasRef.current
      if (!video || !canvas || !ready) return null
      const { sx, sy, sw, sh } = getGuideSourceRect(video, frame)
      canvas.width = Math.round(sw)
      canvas.height = Math.round(sh)
      const ctx = canvas.getContext('2d')
      if (!ctx) return null
      ctx.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height)
      const dataUrl = canvas.toDataURL('image/jpeg', 0.9)
      streamRef.current?.getTracks().forEach((track) => track.stop())
      streamRef.current = null
      return { dataUrl, sizeBytes: Math.round((dataUrl.length * 3) / 4), mimeType: 'image/jpeg', captureMethod: 'camera' }
    },
  }))

  const corner = cardReady ? 'border-success-500' : 'border-white'
  const liveMessage =
    liveHint && frame === 'card'
      ? secondsLeft !== null
        ? t('capture.live.autoCapture', { seconds: secondsLeft })
        : t(LIVE_HINT_KEYS[liveHint])
      : null

  return (
    <div
      className={cn(
        'relative mx-auto w-full overflow-hidden rounded-2xl bg-ink-900',
        // Height-capped so the instruction and the Take photo bar stay visible on short phones.
        frame === 'card' ? 'aspect-[4/3] max-w-[calc(46dvh*4/3)]' : 'aspect-[3/4] max-w-[calc(46dvh*3/4)]',
      )}
    >
      <video
        ref={videoRef}
        playsInline
        muted
        aria-label={t('capture.viewfinderLabel')}
        className="size-full object-cover"
      />

      <div className="pointer-events-none absolute inset-0 flex items-center justify-center" aria-hidden="true">
        <div
          className={cn(
            'relative rounded-lg shadow-[0_0_0_100vmax_rgb(15_26_40/0.45)] transition-[outline-color] duration-200',
            cardReady && 'outline outline-[3px] outline-offset-0 outline-success-500',
            frame === 'card' ? 'aspect-[1.586] w-[84%]' : 'aspect-[0.707] h-[86%]',
          )}
        >
          <span className={cn(CORNER, corner, '-top-0.5 -left-0.5 rounded-tl-lg border-t-[3px] border-l-[3px]')} />
          <span className={cn(CORNER, corner, '-top-0.5 -right-0.5 rounded-tr-lg border-t-[3px] border-r-[3px]')} />
          <span className={cn(CORNER, corner, '-bottom-0.5 -left-0.5 rounded-bl-lg border-b-[3px] border-l-[3px]')} />
          <span className={cn(CORNER, corner, '-right-0.5 -bottom-0.5 rounded-br-lg border-r-[3px] border-b-[3px]')} />
        </div>
      </div>

      {secondsLeft !== null && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center" aria-hidden="true">
          <span key={secondsLeft} className="animate-pop font-display text-[5rem] leading-none font-bold text-white drop-shadow-[0_2px_8px_rgb(0_0_0/0.6)]">
            {secondsLeft}
          </span>
        </div>
      )}

      {liveMessage && (
        <div className="pointer-events-none absolute inset-x-0 bottom-2 flex justify-center px-3" role="status" aria-live="polite">
          <span
            className={cn(
              'flex items-center gap-1.5 rounded-full px-3 py-1 text-small font-medium text-white transition-colors duration-200',
              cardReady ? 'bg-success-600' : 'bg-ink-900/75',
            )}
          >
            {cardReady && <Check className="size-4" aria-hidden="true" />}
            {liveMessage}
          </span>
        </div>
      )}

      {!ready && (
        <div className="absolute inset-0 flex items-center justify-center gap-2 bg-ink-900 text-small text-white" role="status">
          <Loader2 className="size-5 animate-spin" aria-hidden="true" />
          {t('capture.startingCamera')}
        </div>
      )}
      <canvas ref={canvasRef} className="hidden" />
    </div>
  )
}
