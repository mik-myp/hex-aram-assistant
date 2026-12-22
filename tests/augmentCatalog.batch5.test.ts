import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { readSeedBundle, makeGameState } from './helpers/regressionFixtures'
import { parseSeedBundle } from '../src/shared/seedBundleSchema'
import { matchAugmentsFromOcrText } from '../src/shared/pinyin'
import { computeGameAugmentCardBoxesForCount } from '../src/shared/layoutGeometry'
import {
  compileIconTemplate,
  decodeFingerprintBytesBase64,
  matchIconSlotFromBuffer,
  type SerializedIconFingerprintMap
} from '../src/shared/iconMatcher'
import type { AugmentRarity } from '../src/shared/types'
import type { ParsedOcrPass } from '../src/main/ocr/ocrColumnMatcher'
import { runBestAvailableOcrOnBgra } from '../src/main/ocr/ocrEngineRouter'
import {
  getLastOcrStatsSummary,
  recognizeFromCardBandBgra,
  resetAutoOcrVisualCache
} from '../src/main/ocr/cardBandRecognition'
import { matchIconsForCardCount } from '../src/main/ocr/iconFusionPass'
import { evaluateSituationalAugments } from '../src/main/ai/augmentScoring'
import { analyzeMatchContext } from '../src/main/ai/matchContext'
import {
  getCompiledIconTemplates,
  hasCompiledIconFingerprint,
  initIconFingerprintStore
} from '../src/main/ocr/iconFingerprintStore'

vi.mock('electron', () => ({
  app: { getAppPath: () => process.cwd() },
  nativeImage: {
    createFromBitmap: (bitmap: Buffer, size: { width: number; height: number }) => ({
      toBitmap: () => bitmap,
      getSize: () => size
    })
  }
}))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: vi.fn() }))
vi.mock('../src/main/ocr/ocrEngineRouter', () => ({ runBestAvailableOcrOnBgra: vi.fn() }))
const targets = [
  ['1337', '尊我为王'],
  ['2034', '鲨鱼暴风'],
  ['2080', '冰雪爆裂'],
  ['2134', '电涌力场'],
  ['2137', '轻拍背部']
] as const
const bundle = readSeedBundle()
const fingerprints = JSON.parse(
  readFileSync(resolve(__dirname, '../resources/seed-data/augment-icon-fingerprints.json'), 'utf8')
) as SerializedIconFingerprintMap
const collisionPairs = [
  ['1337', '3048'],
  ['2080', '1104'],
  ['2134', '1344']
] as const

function fingerprintImage(
  id: string,
  templates: ReturnType<typeof compileIconTemplate>[],
  preferredRarity?: AugmentRarity
): ReturnType<typeof matchIconSlotFromBuffer> {
  const fp = decodeFingerprintBytesBase64(fingerprints.entries[id])
  const side = 96,
    bgra = new Uint8Array(side * side * 4)
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const value = fp[Math.floor(y / 6) * 16 + Math.floor(x / 6)],
        offset = (y * side + x) * 4
      bgra[offset] = value
      bgra[offset + 1] = value
      bgra[offset + 2] = value
      bgra[offset + 3] = 255
    }
  }
  return matchIconSlotFromBuffer(
    bgra,
    side,
    side,
    { x: 0, y: 0, width: side, height: side },
    templates.filter((entry): entry is NonNullable<typeof entry> => entry !== null),
    true,
    preferredRarity
  )
}

function buildFingerprintCardBand(ids: readonly string[]): Buffer {
  const width = 1920,
    height = 1080
  const bgra = Buffer.alloc(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4
      const background = Math.floor(x / 240) % 2 === 0 ? 32 : 224
      bgra[offset] = background
      bgra[offset + 1] = background
      bgra[offset + 2] = background
      bgra[offset + 3] = 255
    }
  }
  const boxes = computeGameAugmentCardBoxesForCount(width, height, 3)
  ids.forEach((id, slot) => {
    const rect = boxes[slot].iconRect
    const fp = decodeFingerprintBytesBase64(fingerprints.entries[id])
    for (let y = 0; y < rect.height; y++) {
      const gridY = Math.min(15, Math.floor((y * 16) / rect.height))
      for (let x = 0; x < rect.width; x++) {
        const gridX = Math.min(15, Math.floor((x * 16) / rect.width))
        const value = fp[gridY * 16 + gridX]
        const offset = ((rect.y + y) * width + rect.x + x) * 4
        bgra[offset] = value
        bgra[offset + 1] = value
        bgra[offset + 2] = value
      }
    }
  })
  return bgra
}

describe('Batch 5A shipped seed and fingerprint integrity', () => {
  it('validates the refreshed seed, excludes placeholders and compiles exactly one fingerprint for every catalog entry', async () => {
    expect(parseSeedBundle(bundle)).not.toBeNull()
    expect(bundle.augments).not.toHaveProperty('3176')
    expect(Object.keys(fingerprints.entries).sort()).toEqual(Object.keys(bundle.augments).sort())
    await initIconFingerprintStore()
    expect(getCompiledIconTemplates(bundle.augments)).toHaveLength(
      Object.keys(bundle.augments).length
    )
    expect(Object.keys(bundle.augments).every(hasCompiledIconFingerprint)).toBe(true)
    expect(hasCompiledIconFingerprint('missing')).toBe(false)
  })
  it.each(targets)('recognizes %s %s by OCR and the real icon fingerprint', (id, name) => {
    expect(bundle.augments[id]).toMatchObject({
      id,
      name,
      iconUrl: expect.stringMatching(/^https:/)
    })
    expect(matchAugmentsFromOcrText([name], bundle.augments).matchedIds).toContain(id)
    const templates = Object.entries(fingerprints.entries)
      .map(([key, encoded]) =>
        compileIconTemplate(key, decodeFingerprintBytesBase64(encoded), bundle.augments[key].rarity)
      )
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
    const hit = fingerprintImage(id, templates)
    if (id === '2034' || id === '2137') {
      expect(hit?.augmentId).toBe(id)
      expect(hit?.margin).toBeGreaterThanOrEqual(0.015)
      expect(hit?.confident).toBe(true)
    } else {
      expect(hit?.margin).toBeLessThan(0.015)
      expect(hit?.confident).toBe(false)
    }
  })
  it.each(collisionPairs)(
    'keeps duplicate fingerprints %s/%s below confident status',
    (left, right) => {
      const templates = [left, right].map((id) =>
        compileIconTemplate(
          id,
          decodeFingerprintBytesBase64(fingerprints.entries[id]),
          bundle.augments[id].rarity
        )
      )
      const hit = fingerprintImage(left, templates)
      expect(fingerprints.entries[left]).toBe(fingerprints.entries[right])
      expect(hit?.margin).toBeLessThan(0.015)
      expect(hit?.confident).toBe(false)
    }
  )
  it('retains the rarity-prior margin for a cross-rarity duplicate icon', () => {
    const left = '1415',
      right = '2111'
    expect(fingerprints.entries[left]).toBe(fingerprints.entries[right])
    expect(bundle.augments[left].rarity).not.toBe(bundle.augments[right].rarity)
    const templates = [left, right].map((id) =>
      compileIconTemplate(
        id,
        decodeFingerprintBytesBase64(fingerprints.entries[id]),
        bundle.augments[id].rarity
      )
    )
    const hit = fingerprintImage(left, templates, bundle.augments[right].rarity)
    expect(hit).toMatchObject({ augmentId: right, confident: true })
    expect(hit?.score).toBeGreaterThanOrEqual(0.78)
    expect(hit?.margin).toBeGreaterThanOrEqual(0.015)
  })
  it('runs title OCR to disambiguate a colliding card beside two clean icon hits during auto-poll', async () => {
    await initIconFingerprintStore()
    resetAutoOcrVisualCache()
    const ocrPass: ParsedOcrPass = {
      matchedIds: ['3048', '2034', '2137'],
      slotMap: new Map([
        [0, '3048'],
        [1, '2034'],
        [2, '2137']
      ]),
      totalSlots: 3,
      rawLines: ['弹跳蜜蜂', '鲨鱼暴风', '轻拍背部'],
      avgConf: 0.98
    }
    vi.mocked(runBestAvailableOcrOnBgra).mockResolvedValue(ocrPass)
    const catalog = Object.fromEntries(
      ['1337', '3048', '2034', '2137'].map((id) => [id, bundle.augments[id]])
    )
    expect(matchAugmentsFromOcrText(['弹跳蜜蜂'], catalog).matchedIds).toContain('3048')
    const bandBgra = buildFingerprintCardBand(['3048', '2034', '2137'])
    const iconPass = matchIconsForCardCount(
      bandBgra,
      1920,
      1080,
      0,
      0,
      1920,
      1080,
      3,
      getCompiledIconTemplates(catalog),
      catalog,
      true
    )
    expect(iconPass.confidentCount).toBe(2)
    expect(iconPass.slotMatches.get(0)).toMatchObject({ margin: 0, confident: false })
    expect(iconPass.slotMatches.get(1)).toMatchObject({ augmentId: '2034', confident: true })
    expect(iconPass.slotMatches.get(2)).toMatchObject({ augmentId: '2137', confident: true })
    const result = await recognizeFromCardBandBgra({
      bandBgra,
      bandRect: { x: 0, y: 0, width: 1920, height: 1080 },
      gameW: 1920,
      gameH: 1080,
      augments: catalog,
      engineMode: 'auto',
      isAutoPoll: true,
      skipIfUnchanged: false,
      skipOcrOnEmptyClickCheck: true,
      startMs: Date.now(),
      sourceTag: 'Batch 5 collision'
    })
    expect(runBestAvailableOcrOnBgra).toHaveBeenCalledOnce()
    expect(result.matchedAugmentIds).toEqual(['3048', '2034', '2137'])
    expect(result.matchedAugmentIds).not.toContain('1337')
    expect(getLastOcrStatsSummary()).toContain('图标+OCR融合')
  })
  it('keeps the real excluded flag for KingMe and creates no hero win-rate samples for the replacement card', () => {
    expect(bundle.excludedAugmentIds).toContain('1337')
    expect(
      Object.values(bundle.heroAugments)
        .flat()
        .some((row) => row[0] === '1337')
    ).toBe(false)
    const state = makeGameState({ connectionMode: 'live-in-game', myHeroId: '22' })
    const context = analyzeMatchContext(bundle, state, '22')
    expect(
      evaluateSituationalAugments(bundle, state, '22', context.threatRadar, ['1337'])[0]
    ).toMatchObject({ excluded: true, isRecommendedPick: false, rankingScore: 0 })
  })
})
