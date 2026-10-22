import { largestBlownPatchRatio } from '@/services/ocr/imagePreprocess'

/** What the live viewfinder tells the patient. 'ready' means a capture now should read well. */
export type LiveCardHint = 'ready' | 'alignCard' | 'tooDark' | 'glare' | 'blurry' | 'fingers'

export interface LiveCardAssessment {
  hint: LiveCardHint
}

/** Long side of the frame the viewfinder analyses; small, because this runs several times a second. */
export const LIVE_ANALYSIS_WIDTH = 480

// Mean brightness (0-255) of the guide area.
const MIN_BRIGHTNESS = 80
// Largest blown-out patch as a share of the frame; stricter than the check on the captured photo, because
// the patient can still tilt the card.
const MAX_GLARE_PATCH = 0.05
// Laplacian variance of the analysed frame (480px wide). Out of focus or moving falls well below it.
const MIN_SHARPNESS = 25
// A card edge is a brightness step at least this steep (0-255 over two pixels) ...
const EDGE_STEP = 20
// ... and each side of the guide must show one along this share of its length.
const MIN_EDGE_SHARE = 0.6
// How far either side of the guide line an edge may sit (share of the frame's size) and still count as lined up.
const EDGE_BAND = 0.05

// Fingers over the card: skin-coloured area inside the guide that reaches in from its edge. The portrait on an Aadhaar
// is skin-coloured too, but it sits well inside the card, so it never touches the edge band.
const SKIN_CELL_PX = 8
// A cell is skin when this share of its pixels are.
const SKIN_CELL_SHARE = 0.5
// Cells from the guide's edge that count as the "edge band" a finger enters through.
const EDGE_BAND_CELLS = 3
// A skin patch touching the edge band must cover at least this share of the guide to count as fingers.
const MIN_FINGER_SHARE = 0.02
// A hand holds the card from one or two sides. Skin-coloured area reaching three or four sides, or covering much of
// the guide, is the card's own colour scheme (e.g. an orange card), not fingers, and must not block the scan.
const MAX_FINGER_SIDES = 2
const MAX_SKIN_SHARE_OF_GUIDE = 0.35

/**
 * Skin tone: a red-orange hue with moderate saturation. The Aadhaar's saffron stripe and a wooden table are more
 * orange and more saturated, so the hue and saturation limits are tied together: the more orange a colour, the less
 * saturated it must be to count as skin.
 */
function isSkin(r: number, g: number, b: number): boolean {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  if (max !== r || max < 90 || max === min) return false
  const saturation = (max - min) / max
  let hue = (60 * (g - b)) / (max - min)
  if (hue < 0) hue += 360
  if (saturation < 0.2) return false
  if (hue <= 19) return saturation <= 0.55
  return hue <= 30 && saturation <= 0.42
}

/** Whether skin-coloured patches reach into the guide from its edge, as a hand holding the card would. */
export function fingersOverCard(
  rgba: ArrayLike<number>,
  width: number,
  guide: { x0: number; y0: number; x1: number; y1: number },
): boolean {
  const cols = Math.floor((guide.x1 - guide.x0) / SKIN_CELL_PX)
  const rows = Math.floor((guide.y1 - guide.y0) / SKIN_CELL_PX)
  if (cols < 2 * EDGE_BAND_CELLS || rows < 2 * EDGE_BAND_CELLS) return false
  const skin = new Uint8Array(cols * rows)
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      let count = 0
      for (let y = guide.y0 + row * SKIN_CELL_PX; y < guide.y0 + (row + 1) * SKIN_CELL_PX; y++) {
        for (let x = guide.x0 + col * SKIN_CELL_PX; x < guide.x0 + (col + 1) * SKIN_CELL_PX; x++) {
          const i = (y * width + x) * 4
          if (isSkin(rgba[i], rgba[i + 1], rgba[i + 2])) count++
        }
      }
      skin[row * cols + col] = count >= SKIN_CELL_PX * SKIN_CELL_PX * SKIN_CELL_SHARE ? 1 : 0
    }
  }
  let skinCells = 0
  for (const value of skin) skinCells += value
  if (skinCells > cols * rows * MAX_SKIN_SHARE_OF_GUIDE) return false

  const stack: number[] = []
  for (let start = 0; start < skin.length; start++) {
    if (skin[start] !== 1) continue
    let size = 0
    let touchesLeft = false
    let touchesRight = false
    let touchesTop = false
    let touchesBottom = false
    skin[start] = 2
    stack.push(start)
    while (stack.length > 0) {
      const cell = stack.pop()!
      size++
      const col = cell % cols
      const row = Math.floor(cell / cols)
      if (col < EDGE_BAND_CELLS) touchesLeft = true
      if (col >= cols - EDGE_BAND_CELLS) touchesRight = true
      if (row < EDGE_BAND_CELLS) touchesTop = true
      if (row >= rows - EDGE_BAND_CELLS) touchesBottom = true
      for (const next of [col > 0 ? cell - 1 : -1, col < cols - 1 ? cell + 1 : -1, cell - cols, cell + cols]) {
        if (next >= 0 && next < skin.length && skin[next] === 1) {
          skin[next] = 2
          stack.push(next)
        }
      }
    }
    const sides = [touchesLeft, touchesRight, touchesTop, touchesBottom].filter(Boolean).length
    if (sides >= 1 && sides <= MAX_FINGER_SIDES && size >= cols * rows * MIN_FINGER_SHARE) return true
  }
  return false
}

function laplacianVariance(gray: ArrayLike<number>, width: number, height: number): number {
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

/** Share of the guide edge's length (rows for a vertical edge, columns for a horizontal one) that has a steep step near it. */
function edgeShare(
  gray: ArrayLike<number>,
  width: number,
  height: number,
  side: 'left' | 'right' | 'top' | 'bottom',
  guide: { x0: number; y0: number; x1: number; y1: number },
): number {
  const vertical = side === 'left' || side === 'right'
  const at = vertical ? (side === 'left' ? guide.x0 : guide.x1) : side === 'top' ? guide.y0 : guide.y1
  const band = Math.round((vertical ? width : height) * EDGE_BAND)
  // Skip the rounded corners at each end of the edge.
  const inset = Math.round(((vertical ? guide.y1 - guide.y0 : guide.x1 - guide.x0) * 0.12))
  const from = (vertical ? guide.y0 : guide.x0) + inset
  const to = (vertical ? guide.y1 : guide.x1) - inset
  let strong = 0
  let total = 0
  for (let along = from; along < to; along++) {
    let hit = false
    for (let across = at - band; across <= at + band; across++) {
      const x = vertical ? across : along
      const y = vertical ? along : across
      if (x < 1 || y < 1 || x >= width - 1 || y >= height - 1) continue
      const step = vertical
        ? Math.abs(gray[y * width + x + 1] - gray[y * width + x - 1])
        : Math.abs(gray[(y + 1) * width + x] - gray[(y - 1) * width + x])
      if (step >= EDGE_STEP) {
        hit = true
        break
      }
    }
    if (hit) strong++
    total++
  }
  return total === 0 ? 0 : strong / total
}

/**
 * Judges one viewfinder frame. `gray` is the capture area (guide plus its margin), `guideShare` how much of it
 * the guide box covers on each axis (0-1, centred).
 */
export function assessCardFrame(
  gray: ArrayLike<number>,
  width: number,
  height: number,
  guideShare: { x: number; y: number },
  /** The same frame's RGBA pixels; enables the fingers-over-the-card check. */
  rgba?: ArrayLike<number>,
): LiveCardAssessment {
  const guide = {
    x0: Math.round(((1 - guideShare.x) / 2) * width),
    x1: Math.round(((1 + guideShare.x) / 2) * width),
    y0: Math.round(((1 - guideShare.y) / 2) * height),
    y1: Math.round(((1 + guideShare.y) / 2) * height),
  }

  let sum = 0
  let count = 0
  for (let y = guide.y0; y < guide.y1; y++) {
    for (let x = guide.x0; x < guide.x1; x++) {
      sum += gray[y * width + x]
      count++
    }
  }
  if (count === 0 || sum / count < MIN_BRIGHTNESS) return { hint: 'tooDark' }
  if (largestBlownPatchRatio(gray, width, height) > MAX_GLARE_PATCH) return { hint: 'glare' }

  // Sharpness first: blur also softens the card's edges, and 'hold steady' is the more useful hint then.
  if (laplacianVariance(gray, width, height) < MIN_SHARPNESS) return { hint: 'blurry' }

  const sides = ['left', 'right', 'top', 'bottom'] as const
  if (sides.some((side) => edgeShare(gray, width, height, side, guide) < MIN_EDGE_SHARE)) return { hint: 'alignCard' }
  if (rgba && fingersOverCard(rgba, width, guide)) return { hint: 'fingers' }
  return { hint: 'ready' }
}
