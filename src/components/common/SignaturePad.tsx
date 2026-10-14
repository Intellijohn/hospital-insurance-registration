import { useCallback, useEffect, useRef, useState } from 'react'
import { Eraser } from 'lucide-react'
import { cn } from '@/utils/cn'

interface SignaturePadProps {
  id: string
  /** Previously saved signature (PNG data URL), drawn back onto the pad. */
  value: string | null
  onChange: (dataUrl: string | null) => void
  clearLabel: string
  ariaLabel: string
  placeholder: string
  invalid?: boolean
  describedBy?: string
}

const PAD_HEIGHT = 176

/** Finger/stylus signature box. Emits a PNG data URL after each stroke, or null once cleared. */
export function SignaturePad({ id, value, onChange, clearLabel, ariaLabel, placeholder, invalid, describedBy }: SignaturePadProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const drawingRef = useRef(false)
  const lastRef = useRef<{ x: number; y: number } | null>(null)
  const [hasInk, setHasInk] = useState(Boolean(value))

  const setupCanvas = useCallback((restore: string | null) => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ratio = window.devicePixelRatio || 1
    const width = canvas.clientWidth
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round(PAD_HEIGHT * ratio)
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.scale(ratio, ratio)
    ctx.lineWidth = 2.5
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = '#14201d'
    if (restore) {
      const img = new Image()
      img.onload = () => ctx.drawImage(img, 0, 0, width, PAD_HEIGHT)
      img.src = restore
    }
  }, [])

  useEffect(() => {
    setupCanvas(value)
    // Only restore the saved signature on first mount; later strokes live on the canvas itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setupCanvas])

  const pointFor = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  const handleDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId)
    drawingRef.current = true
    const point = pointFor(event)
    lastRef.current = point
    // A tap leaves a dot so it counts as ink.
    const ctx = event.currentTarget.getContext('2d')
    if (ctx) {
      ctx.beginPath()
      ctx.arc(point.x, point.y, 1.25, 0, Math.PI * 2)
      ctx.fillStyle = '#14201d'
      ctx.fill()
    }
  }

  const handleMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || !lastRef.current) return
    const ctx = event.currentTarget.getContext('2d')
    if (!ctx) return
    const point = pointFor(event)
    ctx.beginPath()
    ctx.moveTo(lastRef.current.x, lastRef.current.y)
    ctx.lineTo(point.x, point.y)
    ctx.stroke()
    lastRef.current = point
  }

  const handleUp = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return
    drawingRef.current = false
    lastRef.current = null
    setHasInk(true)
    onChange(event.currentTarget.toDataURL('image/png'))
  }

  const handleClear = () => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.restore()
    setHasInk(false)
    onChange(null)
  }

  return (
    <div>
      <div
        className={cn(
          'relative overflow-hidden rounded-2xl border-2 bg-white transition-colors',
          invalid ? 'border-error-500' : 'border-ink-200 focus-within:border-primary-700',
        )}
      >
        <canvas
          id={id}
          ref={canvasRef}
          role="img"
          aria-label={ariaLabel}
          aria-describedby={describedBy}
          style={{ height: PAD_HEIGHT, touchAction: 'none' }}
          className="block w-full cursor-crosshair"
          onPointerDown={handleDown}
          onPointerMove={handleMove}
          onPointerUp={handleUp}
          onPointerCancel={handleUp}
        />
        {!hasInk && (
          <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-body text-ink-400">
            {placeholder}
          </span>
        )}
        <span className="pointer-events-none absolute inset-x-5 bottom-9 border-b border-dashed border-ink-200" aria-hidden="true" />
      </div>
      <button
        type="button"
        onClick={handleClear}
        disabled={!hasInk}
        className="mt-2 inline-flex min-h-11 items-center gap-2 rounded-xl px-2 text-small font-semibold text-primary-700 disabled:cursor-not-allowed disabled:text-ink-400"
      >
        <Eraser className="size-4" aria-hidden="true" />
        {clearLabel}
      </button>
    </div>
  )
}
