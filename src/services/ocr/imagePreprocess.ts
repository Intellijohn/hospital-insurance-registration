import { analyzeCard, type CardEdges } from '@/services/ocr/cardCrop'

const TARGET_LONG_SIDE = 2000
const MAX_UPSCALE = 3
const SHARPNESS_LONG_SIDE = 800

/** Photo-level measurements used to tell the patient *why* a capture was rejected. */
export interface ImageQuality {
  /** Mean brightness 0-255 at 800px; low values mean an under-exposed photo. */
  brightness: number
  /** Share of near-white pixels (0-1). White paper alone sits well below the glare thresholds. */
  glareRatio: number
  /** Share of the photo covered by its largest connected blown-out (pure white, textureless) patch (0-1): glare, not white paper. */
  glarePatchRatio: number
  /** Longest side of the original photo, in pixels. */
  longSide: number
  /** Long side divided by short side of the original photo. */
  aspect: number
  /** Whether the whole card outline is visible. Only set for card layouts. */
  cardEdges?: CardEdges
}

export interface PreparedImage {
  /** The card straightened and cropped to its edges; null when it wasn't detected or already fills the photo. */
  cropped: HTMLCanvasElement | null
  /** Contrast-stretched grayscale at OCR resolution. */
  gray: HTMLCanvasElement
  /** Locally thresholded black-on-white copy; removes shadows and uneven lighting. */
  binary: HTMLCanvasElement
  /** Variance of the Laplacian at a fixed resolution; low values mean a blurry photo. */
  sharpness: number
  quality: ImageQuality
}

export function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Image failed to load'))
    img.src = dataUrl
  })
}

type DrawSource = { image: CanvasImageSource; width: number; height: number }

function drawScaled(source: DrawSource, longSide: number, maxUpscale: number): HTMLCanvasElement {
  const scale = Math.min(longSide / Math.max(source.width, source.height), maxUpscale)
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(source.width * scale))
  canvas.height = Math.max(1, Math.round(source.height * scale))
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source.image, 0, 0, canvas.width, canvas.height)
  return canvas
}

function toGray(imageData: ImageData): Float32Array {
  const { data, width, height } = imageData
  const gray = new Float32Array(width * height)
  for (let i = 0; i < gray.length; i++) {
    gray[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]
  }
  return gray
}

function laplacianVariance(gray: Float32Array, width: number, height: number): number {
  let sum = 0
  let sumSq = 0
  let count = 0
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x
      const lap = gray[i - width] + gray[i + width] + gray[i - 1] + gray[i + 1] - 4 * gray[i]
      sum += lap
      sumSq += lap * lap
      count++
    }
  }
  if (count === 0) return 0
  const mean = sum / count
  return sumSq / count - mean * mean
}

const GLARE_CELL_PX = 16
const BLOWN_PIXEL_VALUE = 250
// A cell counts as blown out when nearly all of it is clipped white; paper, even in bright light, keeps some tone.
const BLOWN_CELL_SHARE = 0.9

/** Largest connected group of blown-out cells, as a share of all cells. A reflection is one big patch; text and white paper are not. */
export function largestBlownPatchRatio(gray: ArrayLike<number>, width: number, height: number): number {
  const cols = Math.floor(width / GLARE_CELL_PX)
  const rows = Math.floor(height / GLARE_CELL_PX)
  if (cols === 0 || rows === 0) return 0
  const blown = new Uint8Array(cols * rows)
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      let clipped = 0
      for (let y = row * GLARE_CELL_PX; y < (row + 1) * GLARE_CELL_PX; y++) {
        for (let x = col * GLARE_CELL_PX; x < (col + 1) * GLARE_CELL_PX; x++) {
          if (gray[y * width + x] >= BLOWN_PIXEL_VALUE) clipped++
        }
      }
      blown[row * cols + col] = clipped >= GLARE_CELL_PX * GLARE_CELL_PX * BLOWN_CELL_SHARE ? 1 : 0
    }
  }
  let largest = 0
  const stack: number[] = []
  for (let start = 0; start < blown.length; start++) {
    if (blown[start] !== 1) continue
    let size = 0
    blown[start] = 2
    stack.push(start)
    while (stack.length > 0) {
      const cell = stack.pop()!
      size++
      const col = cell % cols
      const neighbours = [col > 0 ? cell - 1 : -1, col < cols - 1 ? cell + 1 : -1, cell - cols, cell + cols]
      for (const next of neighbours) {
        if (next >= 0 && next < blown.length && blown[next] === 1) {
          blown[next] = 2
          stack.push(next)
        }
      }
    }
    largest = Math.max(largest, size)
  }
  return largest / (cols * rows)
}

function measureQuality(gray: Float32Array, width: number, height: number): ImageQuality {
  let sum = 0
  let bright = 0
  for (const value of gray) {
    sum += value
    if (value >= 252) bright++
  }
  return {
    brightness: sum / gray.length,
    glareRatio: bright / gray.length,
    glarePatchRatio: largestBlownPatchRatio(gray, width, height),
    longSide: Math.max(width, height),
    aspect: Math.max(width, height) / Math.max(1, Math.min(width, height)),
  }
}

function percentile(histogram: Uint32Array, total: number, fraction: number): number {
  const target = total * fraction
  let running = 0
  for (let v = 0; v < 256; v++) {
    running += histogram[v]
    if (running >= target) return v
  }
  return 255
}

/** Stretches the 2nd–98th percentile of brightness to the full 0–255 range. */
function stretchContrast(gray: Float32Array): void {
  const histogram = new Uint32Array(256)
  for (const value of gray) histogram[Math.max(0, Math.min(255, Math.round(value)))]++
  const low = percentile(histogram, gray.length, 0.02)
  const high = percentile(histogram, gray.length, 0.98)
  const range = Math.max(1, high - low)
  for (let i = 0; i < gray.length; i++) {
    gray[i] = Math.max(0, Math.min(255, ((gray[i] - low) / range) * 255))
  }
}

/** Mean-of-neighbourhood threshold using an integral image, so shadows/glare don't swallow text. */
function adaptiveThreshold(gray: Float32Array, width: number, height: number): Uint8ClampedArray {
  const stride = width + 1
  const integral = new Float64Array(stride * (height + 1))
  for (let y = 1; y <= height; y++) {
    let rowSum = 0
    for (let x = 1; x <= width; x++) {
      rowSum += gray[(y - 1) * width + (x - 1)]
      integral[y * stride + x] = integral[(y - 1) * stride + x] + rowSum
    }
  }
  const half = Math.max(8, Math.round(width / 40))
  const out = new Uint8ClampedArray(width * height)
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - half)
    const y1 = Math.min(height, y + half + 1)
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - half)
      const x1 = Math.min(width, x + half + 1)
      const area = (x1 - x0) * (y1 - y0)
      const sum = integral[y1 * stride + x1] - integral[y0 * stride + x1] - integral[y1 * stride + x0] + integral[y0 * stride + x0]
      out[y * width + x] = gray[y * width + x] < (sum / area) * 0.9 ? 0 : 255
    }
  }
  return out
}

function canvasFromGray(values: ArrayLike<number>, width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  const imageData = ctx.createImageData(width, height)
  for (let i = 0; i < values.length; i++) {
    const v = values[i]
    imageData.data[i * 4] = v
    imageData.data[i * 4 + 1] = v
    imageData.data[i * 4 + 2] = v
    imageData.data[i * 4 + 3] = 255
  }
  ctx.putImageData(imageData, 0, 0)
  return canvas
}

export interface PrepareOptions {
  /** Detect the card's edges, then straighten and crop to it before cleaning up the image. */
  cropCard?: boolean
}

export async function prepareImage(dataUrl: string, options: PrepareOptions = {}): Promise<PreparedImage> {
  const img = await loadImage(dataUrl)
  const { rectified, edges } = options.cropCard ? await analyzeCard(img) : { rectified: null, edges: undefined }
  const source: DrawSource = rectified
    ? { image: rectified, width: rectified.width, height: rectified.height }
    : { image: img, width: img.naturalWidth, height: img.naturalHeight }

  const small = drawScaled(source, SHARPNESS_LONG_SIDE, 1)
  const smallData = small.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, small.width, small.height)
  const smallGray = toGray(smallData)
  const sharpness = laplacianVariance(smallGray, small.width, small.height)
  const quality = { ...measureQuality(smallGray, img.naturalWidth, img.naturalHeight), cardEdges: edges }

  const scaled = drawScaled(source, TARGET_LONG_SIDE, MAX_UPSCALE)
  const { width, height } = scaled
  const gray = toGray(scaled.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, width, height))
  stretchContrast(gray)

  return {
    cropped: rectified,
    gray: canvasFromGray(gray, width, height),
    binary: canvasFromGray(adaptiveThreshold(gray, width, height), width, height),
    sharpness,
    quality,
  }
}
