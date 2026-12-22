import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  compileIconTemplate,
  decodeFingerprintBytesBase64,
  ICON_FP_SIZE,
  matchIconSlotFromBuffer,
  probeKnownIconAlignment,
  scanIconSlotCandidates,
  type SerializedIconFingerprintMap
} from '../src/shared/iconMatcher'
import {
  computeGameAugmentCardBoxesForCount,
  computeOcrCardBandCropRect
} from '../src/shared/layoutGeometry'
import type { WindowBoundsRect } from '../src/shared/types'
import type { AugmentOfferSlotIndex } from '../src/shared/types'
import type { IconSlotMatchResult } from '../src/shared/iconMatcher'
import * as iconFusion from '../src/main/ocr/iconFusionPass'
import { readSeedBundle } from './helpers/regressionFixtures'

vi.mock('../src/main/ocr/iconFingerprintStore', () => ({
  getCompiledIconTemplates: () => templates
}))

const { augments } = readSeedBundle()
const { entries } = JSON.parse(
  readFileSync(
    join(__dirname, '..', 'resources', 'seed-data', 'augment-icon-fingerprints.json'),
    'utf8'
  )
) as SerializedIconFingerprintMap
const templates = Object.entries(entries).flatMap(([id, encoded]) => {
  const template = compileIconTemplate(
    id,
    decodeFingerprintBytesBase64(encoded),
    augments[id]?.rarity
  )
  return template ? [template] : []
})
// Keep shipped catalog size (at least 260 templates) for realistic coarse shortlist pressure.
for (let index = templates.length; index < 260; index++) {
  templates.push(
    compileIconTemplate(
      `decoy-${index}`,
      Uint8Array.from(
        { length: ICON_FP_SIZE ** 2 },
        (_, cell) => Math.imul((index + 7) ^ (cell + 17), cell * 3781 + 17) & 255
      )
    )!
  )
}
const ids = ['1001', '1048', '2137', '1005']

function setPixel(
  frame: Uint8Array,
  width: number,
  x: number,
  y: number,
  b: number,
  g: number,
  r: number
): void {
  const index = (y * width + x) * 4
  frame[index] = b
  frame[index + 1] = g
  frame[index + 2] = r
  frame[index + 3] = 255
}

function localIconRects(
  width: number,
  height: number,
  count: 3 | 4,
  band: WindowBoundsRect
): WindowBoundsRect[] {
  return computeGameAugmentCardBoxesForCount(width, height, count).map(({ iconRect }) => ({
    ...iconRect,
    x: iconRect.x - band.x,
    y: iconRect.y - band.y
  }))
}

function paintCardIcon(
  frame: Uint8Array,
  width: number,
  rect: WindowBoundsRect,
  fp: Uint8Array,
  slot: number,
  haloStrength = 75,
  iconScale = 0.72,
  shiftOverride?: { dx: number; dy: number }
): void {
  const tint = [
    [180, 193, 230],
    [90, 177, 235],
    [229, 167, 224],
    [137, 199, 222]
  ][slot]
  const vShift = shiftOverride?.dy ?? (slot % 2 === 0 ? 0.057 : -0.053)
  const hShift = shiftOverride?.dx ?? (slot % 2 === 0 ? -0.051 : 0.058)
  const frameHeight = Math.floor(frame.length / (width * 4))
  const padX = Math.max(
    0,
    Math.ceil((Math.max(1, iconScale) - 1) * rect.width * 0.6 + Math.abs(hShift) * rect.width)
  )
  const padY = Math.max(
    0,
    Math.ceil((Math.max(1, iconScale) - 1) * rect.height * 0.6 + Math.abs(vShift) * rect.height)
  )
  for (let y = -padY; y < rect.height + padY; y++) {
    const py = rect.y + y
    if (py < 0 || py >= frameHeight) continue
    for (let x = -padX; x < rect.width + padX; x++) {
      const px = rect.x + x
      if (px < 0 || px >= width) continue
      const rx = (x + 0.5) / rect.width - 0.5
      const ry = (y + 0.5) / rect.height - 0.5
      const radius = Math.max(Math.abs(ry), (Math.abs(rx) * Math.sqrt(3) + Math.abs(ry)) / 2)
      const halo =
        shiftOverride === undefined ? Math.max(0, 1 - Math.abs(radius - 0.435) / 0.03) : 0
      const gx = Math.floor(((rx - hShift) / iconScale + 0.5) * ICON_FP_SIZE)
      const gy = Math.floor(((ry - vShift) / iconScale + 0.5) * ICON_FP_SIZE)
      const inGlyph = gx >= 0 && gx < ICON_FP_SIZE && gy >= 0 && gy < ICON_FP_SIZE
      if (!inGlyph && (x < 0 || x >= rect.width || y < 0 || y >= rect.height)) continue
      const opacity = inGlyph ? fp[gy * ICON_FP_SIZE + gx] / 255 : 0
      const background = 20 + 0.04 * px + 4 * Math.sin((px + py) / 8)
      const color = (base: number): number =>
        Math.min(255, background + (220 * opacity * base) / 255 + haloStrength * halo)
      setPixel(frame, width, px, py, color(tint[0]), color(tint[1]), color(tint[2]))
    }
  }
}

function cardBand(width: number, height: number, count: 3 | 4) {
  const band = computeOcrCardBandCropRect(width, height)
  const frame = new Uint8Array(band.width * band.height * 4).fill(20)
  const rects = localIconRects(width, height, count, band)
  rects.forEach((rect, slot) =>
    paintCardIcon(frame, band.width, rect, decodeFingerprintBytesBase64(entries[ids[slot]]), slot)
  )
  return { band, frame, rects }
}

function clutteredBand(band: WindowBoundsRect, mode: 'noise' | 'combat'): Uint8Array {
  const frame = new Uint8Array(band.width * band.height * 4)
  let random = 0x4ca9396e
  for (let y = 0; y < band.height; y++) {
    for (let x = 0; x < band.width; x++) {
      random = (Math.imul(random, 1664525) + 1013904223) >>> 0
      const value = random >>> 24
      if (mode === 'noise') {
        setPixel(frame, band.width, x, y, value, value, value)
        continue
      }
      const field = 70 + 25 * Math.sin(x / 37 + y / 23) + 21 * Math.cos(y / 11 - x / 19)
      const effect = (x % 207 < 27 && y % 77 < 19 ? 88 : 0) + (value / 255) * 28
      setPixel(frame, band.width, x, y, field + effect, field + 10, field + 0.7 * effect)
    }
  }
  return frame
}

describe('Tier 2 icon matching on synthetic game-size bands', () => {
  it.each([
    [1920, 1080, 3],
    [1920, 1440, 4],
    [2560, 1440, 3]
  ] as const)(
    'matches shrunk, offset, tinted glyphs inside a hexagon halo at %i × %i with %i slots',
    (width, height, count) => {
      const { band, frame } = cardBand(width, height, count)
      const pass = iconFusion.runIconMatchOnCardBand(
        frame,
        band.width,
        band.height,
        band.x,
        band.y,
        width,
        height,
        augments
      )
      expect(pass.totalSlots).toBe(count)
      expect(pass.matchedIds).toEqual(ids.slice(0, count))
      expect(pass.confidentCount).toBe(count)
      for (const match of pass.slotMatches.values()) expect(match.margin).toBeGreaterThan(0.015)
      expect(iconFusion.isFullIconOffer?.(pass)).toBe(true)
    }
  )

  it.each([1920, 2560])(
    'matches a hollow center icon inside a brighter hex border at %i × 1440',
    (width) => {
      const height = 1440
      const { band, frame, rects } = cardBand(width, height, 3)
      const bytes = Uint8Array.from({ length: ICON_FP_SIZE ** 2 }, (_, index) => {
        const x = (index % ICON_FP_SIZE) + 0.5 - ICON_FP_SIZE / 2
        const y = Math.floor(index / ICON_FP_SIZE) + 0.5 - ICON_FP_SIZE / 2
        const radius = Math.hypot(x, y)
        return radius >= 4.75 && radius <= 7 && !(y < 0 && Math.abs(x) < 1.5) ? 255 : 0
      })
      const ringId = 'test-hollow-ring'
      const ring = compileIconTemplate(ringId, bytes)
      if (!ring) throw new Error('Cannot compile hollow ring fixture')
      paintCardIcon(frame, band.width, rects[1], bytes, 1, 235, 0.78)
      templates.push(ring)
      try {
        const pass = iconFusion.runIconMatchOnCardBand(
          frame,
          band.width,
          band.height,
          band.x,
          band.y,
          width,
          height,
          augments
        )
        const centerScan = scanIconSlotCandidates(
          frame,
          band.width,
          band.height,
          rects[1],
          templates,
          true
        )
        expect(centerScan).toMatchObject({
          bestScore: expect.any(Number),
          contrast: expect.any(Number)
        })
        expect(centerScan.contrast).toBeGreaterThanOrEqual(24)
        expect(centerScan.bestScore).toBeGreaterThanOrEqual(0.42)
        const precise = matchIconSlotFromBuffer(
          frame,
          band.width,
          band.height,
          rects[1],
          templates,
          true,
          undefined,
          { coarseScan: centerScan }
        )
        expect(precise).toMatchObject({ augmentId: ringId, confident: true })
        expect(pass).toMatchObject({
          totalSlots: 3,
          confidentCount: 3,
          matchedIds: [ids[0], ringId, ids[2]]
        })
        expect(pass.slotMatches.get(1)).toMatchObject({ augmentId: ringId, confident: true })
        expect(pass.bestScore).toBe(
          Math.max(...[...pass.slotMatches.values()].map((match) => match.score))
        )
      } finally {
        templates.pop()
      }
    }
  )

  it.each(['noise', 'combat'] as const)(
    'keeps %s frames below confident status on both layouts',
    (mode) => {
      const width = 1920,
        height = 1440
      const band = computeOcrCardBandCropRect(width, height)
      const frame = clutteredBand(band, mode)
      const pass = iconFusion.runIconMatchOnCardBand(
        frame,
        band.width,
        band.height,
        band.x,
        band.y,
        width,
        height,
        augments
      )
      expect(pass.confidentCount).toBe(0)
      expect(pass.hasCardEvidence).toBe(false)
      expect(iconFusion.isFullIconOffer?.(pass)).toBe(false)
      for (const count of [3, 4] as const) {
        for (const rect of localIconRects(width, height, count, band)) {
          expect(
            matchIconSlotFromBuffer(frame, band.width, band.height, rect, templates)?.confident ??
              false
          ).toBe(false)
        }
      }
    }
  )

  it('reports only the coarse template score when no fine slot match is stored', () => {
    const width = 1920,
      height = 1440
    const { band, frame, rects } = cardBand(width, height, 3)
    const decoy = new Uint8Array(ICON_FP_SIZE ** 2)
    for (let index = 0; index < decoy.length; index++) decoy[index] = index % 5 < 2 ? 205 : 32
    const compiled = compileIconTemplate('test-precheck-decoy', decoy)
    if (!compiled) throw new Error('Cannot compile structure-precheck fixture')
    paintCardIcon(frame, band.width, rects[1], decoy, 1)
    templates.push(compiled)
    try {
      const scan = scanIconSlotCandidates(frame, band.width, band.height, rects[1], templates, true)
      expect(scan).toMatchObject({ contrast: expect.any(Number), bestScore: expect.any(Number) })
      expect(scan.contrast).toBeGreaterThanOrEqual(24)
      expect(scan.bestScore).toBeGreaterThanOrEqual(0.42)
      expect(iconFusion.resolveIconLayoutBestScore(new Map(), new Map([[1, scan]]))).toBe(
        scan.bestScore
      )
      const templateScore = scan.bestScore - 0.1
      const stored = new Map<AugmentOfferSlotIndex, IconSlotMatchResult>([
        [1, { augmentId: 'template-id', score: templateScore, margin: 0.2, confident: false }]
      ])
      expect(iconFusion.resolveIconLayoutBestScore(stored, new Map([[1, scan]]))).toBe(
        templateScore
      )
    } finally {
      templates.pop()
    }
  })

  it('keeps automatic fine matching bounded to the shortlist budget', () => {
    const { band, frame, rects } = cardBand(1920, 1080, 3)
    const scan = scanIconSlotCandidates(frame, band.width, band.height, rects[1], templates, true)
    expect(scan.candidateTemplates.length).toBeLessThanOrEqual(24)
    expect(templates).toHaveLength(260)
    expect(scan.coarseDotProducts).toBeGreaterThan(0)
    expect(scan.coarseDotProducts).toBeLessThanOrEqual(260 * 10)
    const hit = matchIconSlotFromBuffer(
      frame,
      band.width,
      band.height,
      rects[1],
      templates,
      true,
      undefined,
      {
        coarseScan: scan
      }
    )
    expect(hit?.candidateCount).toBeLessThanOrEqual(24)
    expect(hit?.dotProducts).toBeLessThanOrEqual(24 * 16 * 2)
  })

  it('sets hasCardEvidence for shared-icon cards without falsely fast-hitting an ambiguous ID', () => {
    const width = 1920,
      height = 1440
    const band = computeOcrCardBandCropRect(width, height)
    const frame = new Uint8Array(band.width * band.height * 4).fill(20)
    const rects = localIconRects(width, height, 3, band)
    // Shared Riot icons (1103/1150/1151 share identical fingerprint bytes -> margin = 0)
    paintCardIcon(frame, band.width, rects[0], decodeFingerprintBytesBase64(entries['1103']), 0)
    paintCardIcon(frame, band.width, rects[1], decodeFingerprintBytesBase64(entries['2054']), 1)
    paintCardIcon(frame, band.width, rects[2], decodeFingerprintBytesBase64(entries['3170']), 2)
    const pass = iconFusion.runIconMatchOnCardBand(
      frame,
      band.width,
      band.height,
      band.x,
      band.y,
      width,
      height,
      augments
    )
    expect(pass.confidentCount).toBe(0)
    expect(pass.matchedIds).toEqual([])
    expect(pass.bestScore).toBeGreaterThanOrEqual(0.78)
    expect(pass.hasCardEvidence).toBe(true)
    expect(iconFusion.isFullIconOffer(pass)).toBe(false)
  })

  it('matches smaller 0.58-scale icons under bright hex halos and probes vertically shifted alignment', () => {
    const width = 1920,
      height = 1440
    const band = computeOcrCardBandCropRect(width, height)
    const frame = new Uint8Array(band.width * band.height * 4).fill(20)
    const rects = localIconRects(width, height, 3, band)
    rects.forEach((rect, slot) =>
      paintCardIcon(
        frame,
        band.width,
        rect,
        decodeFingerprintBytesBase64(entries[ids[slot]]),
        slot,
        180,
        0.58
      )
    )
    const pass = iconFusion.runIconMatchOnCardBand(
      frame,
      band.width,
      band.height,
      band.x,
      band.y,
      width,
      height,
      augments
    )
    expect(pass.matchedIds).toEqual(ids.slice(0, 3))
    expect(iconFusion.isFullIconOffer(pass)).toBe(true)

    const knownTpl = templates.find((tpl) => tpl.augmentId === ids[1])!
    const probe = probeKnownIconAlignment(frame, band.width, band.height, rects[1], knownTpl, true)
    expect(probe.bestScore).toBeGreaterThanOrEqual(0.8)
    expect(probe.scale).toBeGreaterThanOrEqual(0.54)
    expect(probe.scale).toBeLessThanOrEqual(0.62)
    expect(probe.contrast).toBeGreaterThanOrEqual(24)
  })

  it.each([
    [1.14, 0, -0.18],
    [1.22, 0.02, -0.18]
  ] as const)(
    'fast-hits live-measured upper-large 1920x1440 icons at scale=%s dx=%s dy=%s',
    (iconScale, dx, dy) => {
      const width = 1920,
        height = 1440
      const band = computeOcrCardBandCropRect(width, height)
      const frame = new Uint8Array(band.width * band.height * 4).fill(20)
      const rects = localIconRects(width, height, 3, band)
      rects.forEach((rect, slot) =>
        paintCardIcon(
          frame,
          band.width,
          rect,
          decodeFingerprintBytesBase64(entries[ids[slot]]),
          slot,
          0,
          iconScale,
          { dx, dy }
        )
      )
      const pass = iconFusion.runIconMatchOnCardBand(
        frame,
        band.width,
        band.height,
        band.x,
        band.y,
        width,
        height,
        augments
      )
      expect(pass.totalSlots).toBe(3)
      expect(pass.matchedIds).toEqual(ids.slice(0, 3))
      expect(pass.confidentCount).toBe(3)
      expect(iconFusion.isFullIconOffer(pass)).toBe(true)

      const knownTpl = templates.find((tpl) => tpl.augmentId === ids[0])!
      const probe = probeKnownIconAlignment(
        frame,
        band.width,
        band.height,
        rects[0],
        knownTpl,
        true
      )
      expect(probe.bestScore).toBeGreaterThanOrEqual(0.85)
      expect(probe.scale).toBeGreaterThanOrEqual(1.14)
      expect(probe.dy).toBeCloseTo(-0.18, 2)
    }
  )
})
