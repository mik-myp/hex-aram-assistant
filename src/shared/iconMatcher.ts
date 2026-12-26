import type { AugmentRarity } from './types'

export { decodeFingerprintBytesBase64, encodeFingerprintBytesBase64 } from './fingerprintCodec'

/**
 * Illumination- and tint-invariant Hextech Augment Icon Fingerprint Matcher.
 *
 * Official Riot augment icons are white silhouettes over transparent backgrounds; in-game,
 * the client tints them Silver / Gold / Prismatic over dark card art. Using Zero-Mean
 * Normalized Cross-Correlation (ZNCC) on BOTH luminance silhouette and Sobel edge magnitude
 * makes matching invariant to rarity tint, brightness, gamma, and contrast while executing
 * across all ~240 augments in ~2–4ms with zero OS OCR language-pack dependencies!
 */

export const ICON_FP_SIZE = 16
export const ICON_FP_LEN = ICON_FP_SIZE * ICON_FP_SIZE // 256

export interface SerializedIconFingerprintMap {
  version: number
  size: number
  /** augmentId -> 256-byte quantized silhouette encoded as base64 */
  entries: Record<string, string>
}

export interface CompiledIconTemplate {
  augmentId: string
  rarity?: AugmentRarity
  lumaNorm: Float32Array
  edgeNorm: Float32Array
  /** Eight-by-eight silhouette used for low-cost template preselection. */
  coarseNorm: Float32Array
}

export interface IconSlotMatchResult {
  augmentId: string
  score: number
  margin: number
  confident: boolean
  /** Near-tied high-scoring candidate IDs when shared official icons leave margin too small. */
  tiedCandidateIds?: string[]
  candidateCount?: number
  probeCount?: number
  dotProducts?: number
}

export interface IconSearchOptions {
  offsetRatio?: number
  scales?: readonly number[]
  coarseScan?: IconCoarseScan
  /** Ignore the low-cost shortlist for a direct, deterministic match. */
  exhaustive?: boolean
  /** Exclude augment IDs already confirmed on other slots in the same offer. */
  excludeIds?: ReadonlySet<string>
  /** Restrict candidates strictly to the offer's confirmed rarity tier (when >=2 slots agree). */
  strictRarity?: AugmentRarity
}

export interface IconCoarseScan {
  bestScore: number
  contrast: number
  candidateTemplates: CompiledIconTemplate[]
  coarseDotProducts: number
}

const COARSE_FP_SIZE = 8
const COARSE_FP_LEN = COARSE_FP_SIZE * COARSE_FP_SIZE
const MIN_COARSE_CONTRAST = 14
/**
 * Calibrated from live 1920×1440 shadow probes (0.84–0.92 ZNCC at s=1.14, dx=0, dy=-0.18)
 * where Riot's rendered augment glyph sits higher and slightly wider inside the card header.
 */
const UPPER_LARGE_COARSE_SAMPLES: ReadonlyArray<readonly [number, number, number]> = [
  [1.14, 0, -0.18],
  [1.26, 0, -0.18]
]
const UPPER_LARGE_FINE_PROBES: ReadonlyArray<{ scale: number; offset: [number, number] }> = [
  { scale: 1.14, offset: [0, -0.18] },
  { scale: 1.22, offset: [0, -0.18] },
  { scale: 1.26, offset: [0, -0.18] },
  { scale: 1.26, offset: [0, -0.24] }
]
const CENTER_WEIGHTS = Float32Array.from({ length: ICON_FP_LEN }, (_, index) => {
  const x = index % ICON_FP_SIZE
  const y = Math.floor(index / ICON_FP_SIZE)
  const edge = Math.min(x, y, ICON_FP_SIZE - 1 - x, ICON_FP_SIZE - 1 - y)
  return edge === 0 ? 0.24 : edge === 1 ? 0.68 : 1
})
const COARSE_CENTER_WEIGHTS = Float32Array.from({ length: COARSE_FP_LEN }, (_, index) => {
  const x = index % COARSE_FP_SIZE
  const y = Math.floor(index / COARSE_FP_SIZE)
  const edge = Math.min(x, y, COARSE_FP_SIZE - 1 - x, COARSE_FP_SIZE - 1 - y)
  return edge === 0 ? 0.24 : 1
})

function normalizeWeighted(src: Float32Array, weights: Float32Array): Float32Array {
  const weighted = new Float32Array(src.length)
  let sum = 0
  let totalWeight = 0
  for (let index = 0; index < src.length; index++) {
    const weight = weights[index] ?? 1
    sum += src[index] * weight
    totalWeight += weight
  }
  const mean = sum / Math.max(1, totalWeight)
  for (let index = 0; index < src.length; index++) {
    weighted[index] = (src[index] - mean) * (weights[index] ?? 1)
  }
  return normalizeZeroMeanUnit(weighted)
}

function normalizeCenterWeighted(src: Float32Array): Float32Array {
  return normalizeWeighted(src, CENTER_WEIGHTS)
}

function normalizeCoarseCenterWeighted(src: Float32Array): Float32Array {
  return normalizeWeighted(src, COARSE_CENTER_WEIGHTS)
}

export function normalizeZeroMeanUnit(src: Float32Array): Float32Array {
  const n = src.length
  const out = new Float32Array(n)
  let sum = 0
  for (let i = 0; i < n; i++) sum += src[i]
  const mean = sum / Math.max(1, n)

  let sq = 0
  for (let i = 0; i < n; i++) {
    const d = src[i] - mean
    out[i] = d
    sq += d * d
  }
  const norm = Math.sqrt(sq)
  if (norm < 1e-5) {
    out.fill(0)
    return out
  }
  const inv = 1 / norm
  for (let i = 0; i < n; i++) out[i] *= inv
  return out
}

export function computeSobelEdgeGrid(grid: Float32Array, size = ICON_FP_SIZE): Float32Array {
  const edge = new Float32Array(size * size)
  for (let y = 1; y < size - 1; y++) {
    const row = y * size
    const up = (y - 1) * size
    const dn = (y + 1) * size
    for (let x = 1; x < size - 1; x++) {
      const gx =
        -grid[up + x - 1] +
        grid[up + x + 1] -
        2 * grid[row + x - 1] +
        2 * grid[row + x + 1] -
        grid[dn + x - 1] +
        grid[dn + x + 1]
      const gy =
        -grid[up + x - 1] -
        2 * grid[up + x] -
        grid[up + x + 1] +
        grid[dn + x - 1] +
        2 * grid[dn + x] +
        grid[dn + x + 1]
      edge[row + x] = Math.hypot(gx, gy)
    }
  }
  return edge
}

/**
 * Extracts a 16x16 alpha-trimmed silhouette byte array (0..255) from a raw RGBA or BGRA pixel buffer
 * of an official transparent augment icon PNG.
 */
export function extractTemplateBytesFromPixels(
  pixels: Uint8Array,
  width: number,
  height: number,
  isBgra = false
): Uint8Array {
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4
      const a = pixels[idx + 3]
      if (a > 24) {
        if (x < minX) minX = x
        if (y < minY) minY = y
        if (x > maxX) maxX = x
        if (y > maxY) maxY = y
      }
    }
  }

  if (maxX <= minX || maxY <= minY) {
    minX = 0
    minY = 0
    maxX = width - 1
    maxY = height - 1
  }

  // Keep a square bounding box with small 6% padding matching in-game icon framing
  const bw = maxX - minX + 1
  const bh = maxY - minY + 1
  const side = Math.max(bw, bh)
  const pad = side * 0.06
  const cx = (minX + maxX + 1) / 2
  const cy = (minY + maxY + 1) / 2
  const cropSide = side + pad * 2
  const x0 = cx - cropSide / 2
  const y0 = cy - cropSide / 2

  const out = new Uint8Array(ICON_FP_LEN)
  const step = cropSide / ICON_FP_SIZE

  for (let gy = 0; gy < ICON_FP_SIZE; gy++) {
    const sy0 = Math.max(0, Math.floor(y0 + gy * step))
    const sy1 = Math.min(height, Math.max(sy0 + 1, Math.ceil(y0 + (gy + 1) * step)))
    for (let gx = 0; gx < ICON_FP_SIZE; gx++) {
      const sx0 = Math.max(0, Math.floor(x0 + gx * step))
      const sx1 = Math.min(width, Math.max(sx0 + 1, Math.ceil(x0 + (gx + 1) * step)))
      let acc = 0
      let cnt = 0
      for (let py = sy0; py < sy1; py++) {
        for (let px = sx0; px < sx1; px++) {
          const i = (py * width + px) * 4
          const r = isBgra ? pixels[i + 2] : pixels[i]
          const g = pixels[i + 1]
          const b = isBgra ? pixels[i] : pixels[i + 2]
          const a = pixels[i + 3] / 255
          const luma = (0.299 * r + 0.587 * g + 0.114 * b) * a
          acc += luma
          cnt++
        }
      }
      out[gy * ICON_FP_SIZE + gx] = cnt > 0 ? Math.min(255, Math.round(acc / cnt)) : 0
    }
  }
  return out
}

export function compileIconTemplate(
  augmentId: string,
  bytes: Uint8Array,
  rarity?: AugmentRarity
): CompiledIconTemplate | null {
  if (bytes.length !== ICON_FP_LEN) return null
  const luma = new Float32Array(ICON_FP_LEN)
  let maxVal = 0
  for (let i = 0; i < ICON_FP_LEN; i++) {
    luma[i] = bytes[i]
    if (bytes[i] > maxVal) maxVal = bytes[i]
  }
  if (maxVal < 8) return null
  const edge = computeSobelEdgeGrid(luma, ICON_FP_SIZE)
  const coarse = new Float32Array(COARSE_FP_SIZE * COARSE_FP_SIZE)
  for (let y = 0; y < COARSE_FP_SIZE; y++) {
    for (let x = 0; x < COARSE_FP_SIZE; x++) {
      let sum = 0
      for (let by = 0; by < ICON_FP_SIZE / COARSE_FP_SIZE; by++) {
        for (let bx = 0; bx < ICON_FP_SIZE / COARSE_FP_SIZE; bx++) {
          sum += luma[(y * 2 + by) * ICON_FP_SIZE + x * 2 + bx]
        }
      }
      coarse[y * COARSE_FP_SIZE + x] = sum / 4
    }
  }
  return {
    augmentId,
    rarity,
    lumaNorm: normalizeCenterWeighted(luma),
    edgeNorm: normalizeCenterWeighted(edge),
    coarseNorm: normalizeCoarseCenterWeighted(coarse)
  }
}

function sampleSubRegionLumaGrid(
  pixels: Uint8Array,
  imgW: number,
  imgH: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  isBgra: boolean,
  size = ICON_FP_SIZE
): { grid: Float32Array; contrast: number } {
  const grid = new Float32Array(size * size)
  const stepX = rw / size
  const stepY = rh / size
  let minL = 255
  let maxL = 0

  for (let gy = 0; gy < size; gy++) {
    const sy0 = Math.max(0, Math.min(imgH - 1, Math.floor(ry + gy * stepY)))
    const sy1 = Math.max(sy0 + 1, Math.min(imgH, Math.ceil(ry + (gy + 1) * stepY)))
    for (let gx = 0; gx < size; gx++) {
      const sx0 = Math.max(0, Math.min(imgW - 1, Math.floor(rx + gx * stepX)))
      const sx1 = Math.max(sx0 + 1, Math.min(imgW, Math.ceil(rx + (gx + 1) * stepX)))
      let sum = 0
      let cnt = 0
      for (let py = sy0; py < sy1; py++) {
        const rowBase = py * imgW
        for (let px = sx0; px < sx1; px++) {
          const i = (rowBase + px) * 4
          const r = isBgra ? pixels[i + 2] : pixels[i]
          const g = pixels[i + 1]
          const b = isBgra ? pixels[i] : pixels[i + 2]
          sum += 0.299 * r + 0.587 * g + 0.114 * b
          cnt++
        }
      }
      const val = cnt > 0 ? sum / cnt : 0
      grid[gy * size + gx] = val
      if (val < minL) minL = val
      if (val > maxL) maxL = val
    }
  }

  return { grid, contrast: maxL - minL }
}

function dotProduct(a: Float32Array, b: Float32Array): number {
  let acc = 0
  for (let i = 0; i < a.length; i++) acc += a[i] * b[i]
  return acc
}

/** Low-resolution prefilter. It preserves a generous candidate set so near-duplicate glyphs remain safe. */
export function scanIconSlotCandidates(
  pixels: Uint8Array,
  imgW: number,
  imgH: number,
  iconRect: { x: number; y: number; width: number; height: number },
  templates: CompiledIconTemplate[],
  isBgra = true
): IconCoarseScan {
  if (templates.length === 0 || iconRect.width < 12 || iconRect.height < 12) {
    return { bestScore: 0, contrast: 0, candidateTemplates: [], coarseDotProducts: 0 }
  }
  const cx = iconRect.x + iconRect.width / 2
  const cy = iconRect.y + iconRect.height / 2
  const baseSide = (iconRect.width + iconRect.height) / 2
  const sample = (scale: number, offsetX = 0, offsetY = 0) => {
    const side = baseSide * scale
    return sampleSubRegionLumaGrid(
      pixels,
      imgW,
      imgH,
      cx - side / 2 + offsetX * baseSide,
      cy - side / 2 + offsetY * baseSide,
      side,
      side,
      isBgra,
      COARSE_FP_SIZE
    )
  }
  const baseSamples: ReadonlyArray<readonly [number, number, number]> = [
    [0.58, 0, 0],
    [0.72, 0, 0],
    [0.84, 0, 0],
    [0.98, 0, 0],
    ...UPPER_LARGE_COARSE_SAMPLES
  ]
  const baseQueries: Float32Array[] = []
  let baseContrast = 0
  for (const [scale, offsetX, offsetY] of baseSamples) {
    const { grid, contrast } = sample(scale, offsetX, offsetY)
    baseContrast = Math.max(baseContrast, contrast)
    if (contrast >= MIN_COARSE_CONTRAST) baseQueries.push(normalizeCoarseCenterWeighted(grid))
  }
  if (baseContrast < MIN_COARSE_CONTRAST) {
    return { bestScore: 0, contrast: baseContrast, candidateTemplates: [], coarseDotProducts: 0 }
  }

  let maxContrast = baseContrast
  const queries = [...baseQueries]
  const probeSpecs = [
    [0.68, -0.055, -0.055],
    [0.68, -0.055, 0.055],
    [0.68, 0.055, -0.055],
    [0.68, 0.055, 0.055]
  ] as const
  for (const [scale, offsetX, offsetY] of probeSpecs) {
    const { grid, contrast } = sample(scale, offsetX, offsetY)
    maxContrast = Math.max(maxContrast, contrast)
    if (contrast >= MIN_COARSE_CONTRAST) queries.push(normalizeCoarseCenterWeighted(grid))
  }
  const bestScores = new Float32Array(templates.length).fill(-1)
  for (const query of queries) {
    for (let index = 0; index < templates.length; index++) {
      const score = dotProduct(query, templates[index].coarseNorm)
      bestScores[index] = Math.max(bestScores[index], score)
    }
  }
  const ranked = templates
    .map((template, index) => ({ template, score: bestScores[index] }))
    .sort((leftValue, rightValue) => rightValue.score - leftValue.score)
  return {
    bestScore: ranked[0]?.score ?? 0,
    contrast: maxContrast,
    candidateTemplates: ranked.slice(0, 24).map((entry) => entry.template),
    coarseDotProducts: queries.length * templates.length
  }
}

/**
 * Matches one card icon crop inside a BGRA/RGBA buffer against all compiled templates using
 * multi-scale + micro-shift search to absorb slight resolution/DPI/UI-scaling jitter.
 */
export function matchIconSlotFromBuffer(
  pixels: Uint8Array,
  imgW: number,
  imgH: number,
  iconRect: { x: number; y: number; width: number; height: number },
  templates: CompiledIconTemplate[],
  isBgra = true,
  preferredRarity?: AugmentRarity,
  searchOptions: IconSearchOptions = {}
): IconSlotMatchResult | null {
  if (templates.length === 0 || iconRect.width < 12 || iconRect.height < 12) return null

  const cx = iconRect.x + iconRect.width / 2
  const cy = iconRect.y + iconRect.height / 2
  const baseSide = (iconRect.width + iconRect.height) / 2

  // Automatic scans use a bounded probe set after coarse shortlist selection.
  const scales = searchOptions.scales || [0.68, 0.72, 0.8, 0.84, 0.92, 0.98, 1.04]
  const offsetRatio = searchOptions.offsetRatio ?? 0.055
  const offsets: Array<[number, number]> = [
    [0, 0],
    [-offsetRatio, 0],
    [offsetRatio, 0],
    [0, -offsetRatio],
    [0, offsetRatio],
    [-offsetRatio, -offsetRatio],
    [-offsetRatio, offsetRatio],
    [offsetRatio, -offsetRatio],
    [offsetRatio, offsetRatio]
  ]

  const probes: Array<{ luma: Float32Array; edge: Float32Array }> = []
  let maxContrast = 0
  const boundedProbes =
    searchOptions.coarseScan && !searchOptions.exhaustive
      ? [
          { scale: 0.58, offset: offsets[0] },
          { scale: 0.72, offset: offsets[0] },
          { scale: 0.84, offset: offsets[0] },
          { scale: 0.98, offset: offsets[0] },
          { scale: 0.6, offset: offsets[5] },
          { scale: 0.6, offset: offsets[6] },
          { scale: 0.6, offset: offsets[7] },
          { scale: 0.6, offset: offsets[8] },
          { scale: 0.76, offset: offsets[5] },
          { scale: 0.76, offset: offsets[6] },
          { scale: 0.76, offset: offsets[7] },
          { scale: 0.76, offset: offsets[8] },
          ...UPPER_LARGE_FINE_PROBES
        ]
      : [
          ...scales.flatMap((scale) => offsets.map((offset) => ({ scale, offset }))),
          ...UPPER_LARGE_FINE_PROBES
        ]

  for (const {
    scale: sc,
    offset: [ox, oy]
  } of boundedProbes) {
    const side = baseSide * sc
    const rx = cx - side / 2 + ox * baseSide
    const ry = cy - side / 2 + oy * baseSide
    const { grid, contrast } = sampleSubRegionLumaGrid(
      pixels,
      imgW,
      imgH,
      rx,
      ry,
      side,
      side,
      isBgra
    )
    if (contrast > maxContrast) maxContrast = contrast
    if (contrast >= 18) {
      probes.push({
        luma: normalizeCenterWeighted(grid),
        edge: normalizeCenterWeighted(computeSobelEdgeGrid(grid, ICON_FP_SIZE))
      })
    }
  }

  if (probes.length === 0 || maxContrast < 22) return null

  let bestId = ''
  let bestScore = -1
  let secondScore = -1

  const coarse = searchOptions.coarseScan
  const rawCandidates = searchOptions.exhaustive
    ? templates
    : coarse
      ? coarse.candidateTemplates
      : templates
  const excludeIds = searchOptions.excludeIds
  const strictRarity = searchOptions.strictRarity
  const candidates =
    excludeIds || strictRarity
      ? rawCandidates.filter(
          (tpl) =>
            (!excludeIds || !excludeIds.has(tpl.augmentId)) &&
            (!strictRarity || tpl.rarity === strictRarity)
        )
      : rawCandidates
  if (candidates.length === 0) return null
  const highScores: Array<{ id: string; score: number }> = []
  for (const tpl of candidates) {
    let tplBest = -1
    for (const pr of probes) {
      const lumaSim = dotProduct(pr.luma, tpl.lumaNorm)
      const edgeSim = dotProduct(pr.edge, tpl.edgeNorm)
      const combined = lumaSim * 0.75 + edgeSim * 0.25
      if (combined > tplBest) tplBest = combined
    }
    if (preferredRarity && tpl.rarity === preferredRarity) {
      tplBest += 0.015
    }
    if (tplBest >= 0.78) {
      highScores.push({ id: tpl.augmentId, score: tplBest })
    }
    if (tplBest > bestScore) {
      secondScore = bestScore
      bestScore = tplBest
      bestId = tpl.augmentId
    } else if (tplBest > secondScore) {
      secondScore = tplBest
    }
  }

  if (!bestId || bestScore < 0) return null
  const margin = Math.max(0, Number((bestScore - Math.max(0, secondScore)).toFixed(12)))
  // Guard near-duplicate prismatic icon twins (0.95+ template similarity) against false-confident
  // hits on shimmering frames; require stronger margin at moderate scores and hand close ties to
  // single-slot title OCR disambiguation.
  const confident =
    (bestScore >= 0.9 && margin >= 0.008) ||
    (bestScore >= 0.84 && margin >= 0.025) ||
    (bestScore >= 0.78 && margin >= 0.04) ||
    (bestScore >= 0.72 && margin >= 0.12)
  const tiedCandidateIds =
    !confident && bestScore >= 0.8
      ? highScores
          .filter((entry) => entry.score >= bestScore - 0.035)
          .sort((a, b) => b.score - a.score)
          .slice(0, 14)
          .map((entry) => entry.id)
      : undefined

  return {
    augmentId: bestId,
    score: Number(bestScore.toFixed(4)),
    margin: Number(margin.toFixed(4)),
    confident,
    ...(tiedCandidateIds && tiedCandidateIds.length >= 2 ? { tiedCandidateIds } : {}),
    candidateCount: candidates.length,
    probeCount: probes.length,
    dotProducts: candidates.length * probes.length * 2
  }
}

export interface KnownIconAlignmentProbe {
  bestScore: number
  scale: number
  dx: number
  dy: number
  contrast: number
}

/**
 * Lightweight single-template alignment probe for sanitized shadow diagnostics when OCR already
 * identified the card on screen. Never returns names or pixels; only numeric geometry alignment.
 */
export function probeKnownIconAlignment(
  pixels: Uint8Array,
  imgW: number,
  imgH: number,
  iconRect: { x: number; y: number; width: number; height: number },
  template: CompiledIconTemplate,
  isBgra = true
): KnownIconAlignmentProbe {
  if (iconRect.width < 12 || iconRect.height < 12) {
    return { bestScore: 0, scale: 0, dx: 0, dy: 0, contrast: 0 }
  }
  const cx = iconRect.x + iconRect.width / 2
  const cy = iconRect.y + iconRect.height / 2
  const baseSide = (iconRect.width + iconRect.height) / 2
  const scales = [0.54, 0.66, 0.78, 0.9, 1.02, 1.14, 1.26]
  const dxs = [-0.08, 0, 0.08]
  const dys = [-0.24, -0.18, -0.12, -0.06, 0, 0.06, 0.12]
  let bestScore = -1
  let bestScale = 0.7
  let bestDx = 0
  let bestDy = 0
  let maxContrast = 0
  for (const scale of scales) {
    const side = baseSide * scale
    for (const dy of dys) {
      for (const dx of dxs) {
        const { grid, contrast } = sampleSubRegionLumaGrid(
          pixels,
          imgW,
          imgH,
          cx - side / 2 + dx * baseSide,
          cy - side / 2 + dy * baseSide,
          side,
          side,
          isBgra
        )
        if (contrast > maxContrast) maxContrast = contrast
        if (contrast < 16) continue
        const lumaSim = dotProduct(normalizeCenterWeighted(grid), template.lumaNorm)
        const edgeSim = dotProduct(
          normalizeCenterWeighted(computeSobelEdgeGrid(grid, ICON_FP_SIZE)),
          template.edgeNorm
        )
        const combined = lumaSim * 0.75 + edgeSim * 0.25
        if (combined > bestScore) {
          bestScore = combined
          bestScale = scale
          bestDx = dx
          bestDy = dy
        }
      }
    }
  }
  return {
    bestScore: bestScore > 0 ? Number(bestScore.toFixed(3)) : 0,
    scale: bestScale,
    dx: bestDx,
    dy: bestDy,
    contrast: Math.round(maxContrast)
  }
}
