// OpenCV.js is ~10MB, so it is loaded from a CDN only when a card is scanned and cached by the browser.
// Any failure (offline, no card edges found) just means the photo is OCR'd uncropped.
// Pinned npm build on jsDelivr: versioned npm files are immutable. (docs.opencv.org/4.10.0/opencv.js is a 404,
// which silently disabled cropping and the edge check.)
const OPENCV_URL = 'https://cdn.jsdelivr.net/npm/@techstark/opencv-js@4.10.0-release.1/dist/opencv.js'
// The browser refuses the file if its content ever differs. Update together with the URL and public/_headers.
const OPENCV_INTEGRITY = 'sha384-XsTfGA62I8LzqS3D7IcgiSOCrJuECWLcg4s1M0AnrkDCcJ8lXX+j+qdg+o6t7KZa'
const OPENCV_LOAD_TIMEOUT_MS = 25_000
const DETECT_LONG_SIDE = 800
const OUTPUT_LONG_SIDE = 2000
/** The detected card must cover at least this share of the photo, or it is probably something else. */
const MIN_CARD_AREA_SHARE = 0.2
/** If the card already fills the photo this much there is nothing worth cropping. */
const MAX_CARD_AREA_SHARE = 0.96
const CARD_ASPECT_RANGE = [1.2, 2.1] as const
/** A corner closer than this (share of the photo's long side) to the photo edge means the card is cut off. */
const EDGE_MARGIN_FRACTION = 0.012

/**
 * complete: the card's outline was found with all four corners inside the photo.
 * incomplete: no card outline, or it runs off the photo, so part of the card is probably missing.
 * unknown: OpenCV could not be used (e.g. offline), so nothing can be said either way.
 */
export type CardEdges = 'complete' | 'incomplete' | 'unknown'

export interface CardAnalysis {
  rectified: HTMLCanvasElement | null
  edges: CardEdges
}

// OpenCV.js has no bundled types; the surface used here is small.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type OpenCv = any

declare global {
  interface Window {
    cv?: OpenCv
  }
}

let openCvPromise: Promise<OpenCv> | null = null

function loadOpenCv(): Promise<OpenCv> {
  if (!openCvPromise) {
    openCvPromise = new Promise<OpenCv>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('OpenCV load timed out')), OPENCV_LOAD_TIMEOUT_MS)
      const done = (cv: OpenCv) => {
        window.clearTimeout(timer)
        resolve(cv)
      }
      const onScriptLoaded = () => {
        const cv = window.cv
        if (!cv) return reject(new Error('OpenCV missing after load'))
        if (typeof cv.then === 'function') {
          // Some builds expose a thenable; it must drop its own `then` or resolving would loop forever.
          cv.then((ready: OpenCv) => {
            delete ready.then
            done(ready)
          })
        } else if (cv.Mat) {
          done(cv)
        } else {
          cv.onRuntimeInitialized = () => done(cv)
        }
      }
      const script = document.createElement('script')
      script.src = OPENCV_URL
      script.integrity = OPENCV_INTEGRITY
      script.crossOrigin = 'anonymous'
      script.async = true
      script.onload = onScriptLoaded
      script.onerror = () => reject(new Error('OpenCV failed to load'))
      document.head.appendChild(script)
    }).catch((error) => {
      openCvPromise = null // allow a retry on the next scan
      throw error
    })
  }
  return openCvPromise
}

type Point = { x: number; y: number }

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

/** Orders four corners as top-left, top-right, bottom-right, bottom-left. */
function orderCorners(points: Point[]): [Point, Point, Point, Point] {
  const bySum = [...points].sort((a, b) => a.x + a.y - (b.x + b.y))
  const byDiff = [...points].sort((a, b) => a.y - a.x - (b.y - b.x))
  return [bySum[0], byDiff[0], bySum[3], byDiff[3]]
}

// Polygon-fit tolerances (share of the outline's perimeter), tried from tight to loose.
const APPROX_EPSILONS = [0.02, 0.035, 0.05, 0.08]
/** A hull must fill this share of its tightest rotated rectangle to count as a card with rounded or covered corners. */
const MIN_RECT_FILL = 0.88
/** An outline covering more than this share of the photo is the photo's own frame, not a card. */
const FRAME_AREA_SHARE = 0.985

function polygonArea(points: Point[]): number {
  let sum = 0
  for (let i = 0; i < points.length; i++) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    sum += a.x * b.y - b.x * a.y
  }
  return Math.abs(sum) / 2
}

function quadAspect(corners: Point[]): number {
  const [tl, tr, br, bl] = orderCorners(corners)
  const width = Math.max(distance(tl, tr), distance(bl, br))
  const height = Math.max(distance(tl, bl), distance(tr, br))
  return Math.max(width, height) / Math.max(1, Math.min(width, height))
}

/**
 * Four corners for a contour, from its convex hull (which bridges a finger or a notch in the outline): a polygon
 * fit if one has four corners, otherwise the tightest rotated rectangle if the hull nearly fills it (rounded corners).
 */
function quadFromContour(cv: OpenCv, contour: OpenCv, minArea: number): Point[] | null {
  const box = cv.boundingRect(contour)
  if (box.width * box.height < minArea) return null
  const hull = new cv.Mat()
  const approx = new cv.Mat()
  try {
    cv.convexHull(contour, hull, false, true)
    const hullArea = cv.contourArea(hull)
    if (hullArea < minArea) return null
    const perimeter = cv.arcLength(hull, true)
    for (const epsilon of APPROX_EPSILONS) {
      cv.approxPolyDP(hull, approx, epsilon * perimeter, true)
      if (approx.rows === 4) {
        return Array.from({ length: 4 }, (_, i) => ({ x: approx.data32S[i * 2], y: approx.data32S[i * 2 + 1] }))
      }
      if (approx.rows < 4) break
    }
    const rect = cv.minAreaRect(hull)
    if (hullArea / Math.max(1, rect.size.width * rect.size.height) < MIN_RECT_FILL) return null
    return cv.RotatedRect.points(rect).map((point: Point) => ({ x: point.x, y: point.y }))
  } finally {
    hull.delete()
    approx.delete()
  }
}

/**
 * Finds the card outline in detection-resolution coordinates. Real photos defeat any single method, so several
 * edge maps are tried: normal and low-contrast edges (a white card on a light table) and a brightness split. An
 * outline fully inside the photo beats one running off it (e.g. card plus the fingers holding it), then the
 * larger one wins. `touchesBorder` reports whether even the best outline runs off the photo.
 */
function findCardQuad(
  cv: OpenCv,
  canvas: HTMLCanvasElement,
): { corners: Point[]; areaShare: number; touchesBorder: boolean } | null {
  const src = cv.imread(canvas)
  const gray = new cv.Mat()
  const kernel = cv.Mat.ones(3, 3, cv.CV_8U)
  const maps: OpenCv[] = []
  try {
    cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY)
    cv.GaussianBlur(gray, gray, new cv.Size(5, 5), 0)
    for (const [low, high] of [
      [50, 150],
      [15, 45],
    ]) {
      const edges = new cv.Mat()
      cv.Canny(gray, edges, low, high)
      cv.dilate(edges, edges, kernel)
      maps.push(edges)
    }
    const split = new cv.Mat()
    cv.threshold(gray, split, 0, 255, cv.THRESH_BINARY + cv.THRESH_OTSU)
    maps.push(split)

    const { width, height } = canvas
    const imageArea = width * height
    const minArea = MIN_CARD_AREA_SHARE * imageArea
    const margin = EDGE_MARGIN_FRACTION * Math.max(width, height)
    let best: { corners: Point[]; area: number; touchesBorder: boolean } | null = null

    for (const map of maps) {
      const contours = new cv.MatVector()
      const hierarchy = new cv.Mat()
      try {
        cv.findContours(map, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE)
        for (let i = 0; i < contours.size(); i++) {
          const contour = contours.get(i)
          try {
            const corners = quadFromContour(cv, contour, minArea)
            if (!corners) continue
            const area = polygonArea(corners)
            if (area / imageArea > FRAME_AREA_SHARE) continue
            const aspect = quadAspect(corners)
            if (aspect < CARD_ASPECT_RANGE[0] || aspect > CARD_ASPECT_RANGE[1]) continue
            const touchesBorder = corners.some(
              (p) => p.x < margin || p.y < margin || p.x > width - margin || p.y > height - margin,
            )
            const better =
              !best ||
              (best.touchesBorder && !touchesBorder) ||
              (best.touchesBorder === touchesBorder && area > best.area)
            if (better) best = { corners, area, touchesBorder }
          } finally {
            contour.delete()
          }
        }
      } finally {
        contours.delete()
        hierarchy.delete()
      }
    }
    return best ? { corners: best.corners, areaShare: best.area / imageArea, touchesBorder: best.touchesBorder } : null
  } finally {
    src.delete()
    gray.delete()
    kernel.delete()
    maps.forEach((map) => map.delete())
  }
}

/**
 * Detects the card's four edges, then straightens and crops it (perspective warp, which also removes
 * tilt). `rectified` is null when no plausible card outline is found, so callers fall back to the original;
 * `edges` says whether the whole card outline was visible.
 */
export async function analyzeCard(img: HTMLImageElement): Promise<CardAnalysis> {
  try {
    const cv = await loadOpenCv()

    const detectScale = Math.min(1, DETECT_LONG_SIDE / Math.max(img.naturalWidth, img.naturalHeight))
    const detect = document.createElement('canvas')
    detect.width = Math.round(img.naturalWidth * detectScale)
    detect.height = Math.round(img.naturalHeight * detectScale)
    detect.getContext('2d')!.drawImage(img, 0, 0, detect.width, detect.height)

    const found = findCardQuad(cv, detect)
    if (!found) return { rectified: null, edges: 'incomplete' }

    if (found.touchesBorder) return { rectified: null, edges: 'incomplete' }

    const [tl, tr, br, bl] = orderCorners(found.corners).map((p) => ({ x: p.x / detectScale, y: p.y / detectScale }))
    const width = Math.max(distance(tl, tr), distance(bl, br))
    const height = Math.max(distance(tl, bl), distance(tr, br))
    const aspect = Math.max(width, height) / Math.min(width, height)
    if (aspect < CARD_ASPECT_RANGE[0] || aspect > CARD_ASPECT_RANGE[1]) return { rectified: null, edges: 'incomplete' }
    // The whole outline is visible, but the card already fills the photo so there is nothing to crop.
    if (found.areaShare > MAX_CARD_AREA_SHARE) return { rectified: null, edges: 'complete' }

    const outScale = Math.min(1, OUTPUT_LONG_SIDE / Math.max(width, height))
    const outW = Math.round(width * outScale)
    const outH = Math.round(height * outScale)

    const full = document.createElement('canvas')
    full.width = img.naturalWidth
    full.height = img.naturalHeight
    full.getContext('2d')!.drawImage(img, 0, 0)

    const src = cv.imread(full)
    const dst = new cv.Mat()
    const from = cv.matFromArray(4, 1, cv.CV_32FC2, [tl.x, tl.y, tr.x, tr.y, br.x, br.y, bl.x, bl.y])
    const to = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, outW, 0, outW, outH, 0, outH])
    const transform = cv.getPerspectiveTransform(from, to)
    try {
      cv.warpPerspective(src, dst, transform, new cv.Size(outW, outH), cv.INTER_CUBIC, cv.BORDER_REPLICATE)
      const out = document.createElement('canvas')
      out.width = outW
      out.height = outH
      cv.imshow(out, dst)
      return { rectified: out, edges: 'complete' }
    } finally {
      src.delete()
      dst.delete()
      from.delete()
      to.delete()
      transform.delete()
    }
  } catch {
    return { rectified: null, edges: 'unknown' }
  }
}
