import { inflateSync } from 'node:zlib'
import {
  compileIconTemplate,
  decodeFingerprintBytesBase64,
  ICON_FP_SIZE,
  matchIconSlotFromBuffer
} from '@shared/iconMatcher'
import type { SerializedIconFingerprintMap } from '@shared/iconMatcher'
import { computeBgraVisualSignature } from '@shared/visualSignature'

export interface ReplayPixels {
  width: number
  height: number
  bgra: Buffer
}
export interface ReplayIconRegion {
  x: number
  y: number
  width: number
  height: number
}
export interface ReplayImageResult {
  width: number
  height: number
  contrastSpan: number
  lowContrast: boolean
  matchedIds: string[]
}

function paeth(left: number, above: number, diagonal: number): number {
  const prediction = left + above - diagonal
  const leftDistance = Math.abs(prediction - left)
  const aboveDistance = Math.abs(prediction - above)
  const diagonalDistance = Math.abs(prediction - diagonal)
  return leftDistance <= aboveDistance && leftDistance <= diagonalDistance
    ? left
    : aboveDistance <= diagonalDistance
      ? above
      : diagonal
}

export function decodeReplayPng(bytes: Buffer): ReplayPixels {
  if (!bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])))
    throw new Error('Invalid PNG signature')
  let width = 0
  let height = 0
  let channels = 0
  let ended = false
  const compressed: Buffer[] = []
  for (let offset = 8; offset < bytes.length;) {
    if (offset + 12 > bytes.length) throw new Error('Truncated PNG chunk')
    const length = bytes.readUInt32BE(offset)
    const end = offset + length + 12
    if (end > bytes.length) throw new Error('Truncated PNG payload')
    const kind = bytes.toString('ascii', offset + 4, offset + 8)
    const payload = bytes.subarray(offset + 8, end - 4)
    if (kind === 'IHDR') {
      if (width || length !== 13 || offset !== 8) throw new Error('Invalid PNG header')
      width = payload.readUInt32BE(0)
      height = payload.readUInt32BE(4)
      if (
        !width ||
        !height ||
        width > 8192 ||
        height > 8192 ||
        width * height > 16_777_216 ||
        payload[8] !== 8 ||
        ![2, 6].includes(payload[9]) ||
        payload[10] !== 0 ||
        payload[11] !== 0 ||
        payload[12] !== 0
      ) {
        throw new Error('Only bounded non-interlaced 8-bit RGB/RGBA PNG is supported')
      }
      channels = payload[9] === 6 ? 4 : 3
    } else if (kind === 'IDAT') {
      if (!channels) throw new Error('PNG data before header')
      compressed.push(payload)
    } else if (kind === 'IEND') {
      if (length !== 0) throw new Error('Invalid PNG end')
      ended = true
      break
    }
    offset = end
  }
  if (!channels || !compressed.length || !ended) throw new Error('Incomplete PNG')
  const stride = width * channels
  const expectedSize = (stride + 1) * height
  const inflated = inflateSync(Buffer.concat(compressed), { maxOutputLength: expectedSize })
  if (inflated.length !== expectedSize) throw new Error('Invalid PNG scanline length')
  const decoded = Buffer.alloc(stride * height)
  for (let row = 0; row < height; row++) {
    const filter = inflated[row * (stride + 1)]
    if (filter > 4) throw new Error('Unsupported PNG filter')
    for (let column = 0; column < stride; column++) {
      const position = row * stride + column
      const left = column >= channels ? decoded[position - channels] : 0
      const above = row ? decoded[position - stride] : 0
      const diagonal = row && column >= channels ? decoded[position - stride - channels] : 0
      const predictor =
        filter === 0
          ? 0
          : filter === 1
            ? left
            : filter === 2
              ? above
              : filter === 3
                ? Math.floor((left + above) / 2)
                : paeth(left, above, diagonal)
      decoded[position] = (inflated[row * (stride + 1) + column + 1] + predictor) & 255
    }
  }
  const bgra = Buffer.alloc(width * height * 4)
  for (let pixel = 0; pixel < width * height; pixel++) {
    bgra[pixel * 4] = decoded[pixel * channels + 2]
    bgra[pixel * 4 + 1] = decoded[pixel * channels + 1]
    bgra[pixel * 4 + 2] = decoded[pixel * channels]
    bgra[pixel * 4 + 3] = channels === 4 ? decoded[pixel * channels + 3] : 255
  }
  return { width, height, bgra }
}

export function synthesizeReplayCardBand(
  fingerprints: SerializedIconFingerprintMap,
  augmentIds: readonly string[],
  flat = false
): { image: ReplayPixels; regions: ReplayIconRegion[] } {
  if (!augmentIds.length || augmentIds.length > 4 || fingerprints.size !== ICON_FP_SIZE)
    throw new Error('Invalid synthetic card band')
  const width = augmentIds.length * ICON_FP_SIZE
  const height = ICON_FP_SIZE
  const bgra = Buffer.alloc(width * height * 4)
  const regions = augmentIds.map((augmentId, slot) => {
    const encoded = fingerprints.entries[augmentId]
    if (!encoded) throw new Error('Unknown icon fingerprint: ' + augmentId)
    const pixels = decodeFingerprintBytesBase64(encoded)
    if (pixels.length !== ICON_FP_SIZE * ICON_FP_SIZE) throw new Error('Invalid icon fingerprint')
    for (let row = 0; row < height; row++) {
      for (let column = 0; column < ICON_FP_SIZE; column++) {
        const index = (row * width + slot * ICON_FP_SIZE + column) * 4
        const value = flat ? 8 : pixels[row * ICON_FP_SIZE + column]
        bgra[index] = value
        bgra[index + 1] = value
        bgra[index + 2] = value
        bgra[index + 3] = 255
      }
    }
    return { x: slot * ICON_FP_SIZE, y: 0, width: ICON_FP_SIZE, height: ICON_FP_SIZE }
  })
  return { image: { width, height, bgra }, regions }
}

export function probeReplayImage(
  image: ReplayPixels,
  fingerprints: SerializedIconFingerprintMap,
  regions: readonly ReplayIconRegion[] = [],
  synthetic = false
): ReplayImageResult {
  const { width, height, bgra } = image
  const { contrastSpan } = computeBgraVisualSignature(bgra, width, height)
  const lowContrast = contrastSpan < 18
  const templates = Object.entries(fingerprints.entries).flatMap(([id, value]) => {
    const template = compileIconTemplate(id, decodeFingerprintBytesBase64(value))
    return template ? [template] : []
  })
  const matchedIds = lowContrast
    ? []
    : regions.flatMap((region) => {
        if (
          region.x < 0 ||
          region.y < 0 ||
          region.x + region.width > width ||
          region.y + region.height > height
        ) {
          throw new Error('Icon region outside replay image')
        }
        const match = matchIconSlotFromBuffer(
          bgra,
          width,
          height,
          region,
          templates,
          true,
          undefined,
          synthetic ? { scales: [1], offsetRatio: 0 } : {}
        )
        return match?.confident ? [match.augmentId] : []
      })
  return { width, height, contrastSpan, lowContrast, matchedIds }
}
