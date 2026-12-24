import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import {
  computeGameAugmentCardBoxesForCount,
  computeOcrTitleStripCropRect
} from '../src/shared/layoutGeometry'
import type { AugmentOfferSlotIndex } from '../src/shared/types'
import { readSeedBundle } from './helpers/regressionFixtures'

const worker = vi.hoisted(() => ({ recognize: vi.fn(), terminate: vi.fn() }))
const paths = vi.hoisted(() => ({ userData: '' }))
vi.mock('electron', () => ({ app: { getPath: () => paths.userData } }))
vi.mock('tesseract.js', () => ({ createWorker: vi.fn(async () => worker) }))
vi.mock('../src/main/ocr/tesseractLangData', () => ({
  ensureTesseractLangData: vi.fn(async () => ({ gzip: false }))
}))
import { matchAugmentsFromOcrText } from '../src/shared/pinyin'
import {
  runTesseractPassOnBuffer,
  terminateTesseractWorker
} from '../src/main/ocr/tesseractOcrAdapter'
import { matchWordsAdaptiveColumns } from '../src/main/ocr/ocrColumnMatcher'
import { mergeIconAndOcrPasses } from '../src/main/ocr/iconFusionPass'
import type { IconBandMatchPass } from '../src/main/ocr/iconFusionPass'
import { recoverMissingOcrSlots } from '../src/main/ocr/ocrRecoveryPipeline'

const userDataPath = mkdtempSync(join(tmpdir(), 'hex-ocr-regression-'))
paths.userData = userDataPath
afterEach(() => terminateTesseractWorker())
afterAll(() => rmSync(userDataPath, { recursive: true, force: true }))

describe('BUG-002 spatial OCR', () => {
  it.each([
    { count: 3, slots: [0, 2] },
    { count: 3, slots: [0, 1, 2] },
    { count: 4, slots: [0, 1, 2, 3] }
  ] as const)(
    'maps reverse-ordered v6 titles in layout $count with recognized slots $slots',
    async ({ count, slots }) => {
      const bundle = readSeedBundle()
      const strip = computeOcrTitleStripCropRect(1920, 1080)
      const boxes = computeGameAugmentCardBoxesForCount(1920, 1080, count)
      const ids = ['1041', '1006', '1001', '1002'].slice(0, slots.length)
      // Supply words in reverse reading order to prove positions, not array order, determine slots.
      const words = ids
        .map((id, i) => ({
          text: bundle.augments[id].name,
          bbox: {
            x0: boxes[slots[i]].centerX - strip.x - 55,
            x1: boxes[slots[i]].centerX - strip.x + 55,
            y0: 5,
            y1: 35
          }
        }))
        .reverse()
      worker.recognize.mockImplementation(
        async (_buf, _options, output: { blocks?: boolean } = {}) => ({
          data: {
            text: words.map((w) => w.text).join('\n'),
            blocks: output.blocks ? [{ paragraphs: [{ lines: [{ words }] }] }] : null
          }
        })
      )
      const pass = await runTesseractPassOnBuffer(
        Buffer.from('image'),
        strip.width,
        bundle.augments,
        {
          stripOriginX: strip.x,
          stripScale: 1,
          gameW: 1920,
          gameH: 1080
        }
      )
      expect(pass.totalSlots).toBe(count)
      expect([...pass.slotMap.entries()]).toEqual(ids.map((id, i) => [slots[i], id]))
    }
  )

  it('retains the missing slot in a partial four-card layout', () => {
    const bundle = readSeedBundle()
    const boxes = computeGameAugmentCardBoxesForCount(1920, 1080, 4)
    const slots = [0, 1, 3] as const
    const ids = ['1041', '1006', '1001']
    const pass = matchWordsAdaptiveColumns(
      slots.map((slot, i) => ({
        t: bundle.augments[ids[i]].name,
        x0: boxes[slot].centerX - 50,
        x1: boxes[slot].centerX + 50
      })),
      1920,
      [],
      bundle.augments,
      {
        stripOriginX: 0,
        stripScale: 1,
        gameW: 1920,
        gameH: 1080
      }
    )
    expect(pass.totalSlots).toBe(4)
    expect([...pass.slotMap.keys()]).toEqual(slots)
    expect(pass.slotMap.has(2)).toBe(false)
  })

  it('does not invent slot positions from text-only matches or override reliable icon positions', () => {
    const bundle = readSeedBundle()
    const ids = ['1041', '1006', '1001']
    const pass = matchWordsAdaptiveColumns(
      [],
      1920,
      ids.map((id) => bundle.augments[id].name),
      bundle.augments
    )
    expect(pass.rawLines).toHaveLength(3)
    expect(pass.slotMap.size).toBe(0)
    const fused = mergeIconAndOcrPasses(null, pass)
    expect(fused.slotMap.size).toBe(0)
    expect(fused.matchedIds).toEqual([])
    const icons = new Map(
      ids.map((id, i) => [
        i as AugmentOfferSlotIndex,
        {
          augmentId: id,
          score: 0.94,
          confident: true,
          margin: 0.2
        }
      ])
    )
    const withIcons = mergeIconAndOcrPasses(
      {
        slotMatches: icons,
        totalSlots: 3,
        confidentCount: 3,
        matchedIds: ids,
        avgScore: 0.94,
        bestScore: 0.94,
        hasCardEvidence: true,
        elapsedMs: 1
      },
      pass
    )
    expect([...withIcons.slotMap.values()]).toEqual(ids)
  })

  it.each([
    { width: 3440, height: 1440 },
    { width: 1920, height: 1080 }
  ])(
    'keeps a single left OCR hit in slot 0 when the icon channel sees four cards at $width×$height',
    ({ width, height }) => {
      const bundle = readSeedBundle()
      const leftThreeCard = computeGameAugmentCardBoxesForCount(width, height, 3)[0]
      const augmentId = '1041'
      const ocrPass = matchWordsAdaptiveColumns(
        [
          {
            t: bundle.augments[augmentId].name,
            x0: leftThreeCard.centerX - 60,
            x1: leftThreeCard.centerX + 60
          }
        ],
        width,
        [],
        bundle.augments,
        {
          stripOriginX: 0,
          stripScale: 1,
          gameW: width,
          gameH: height
        }
      )
      const iconPass: IconBandMatchPass = {
        totalSlots: 4,
        confidentCount: 2,
        matchedIds: ['icon-third', 'icon-fourth'],
        avgScore: 0.92,
        bestScore: 0.92,
        hasCardEvidence: true,
        elapsedMs: 1,
        slotMatches: new Map([
          [2, { augmentId: 'icon-third', score: 0.92, margin: 0.2, confident: true }],
          [3, { augmentId: 'icon-fourth', score: 0.92, margin: 0.2, confident: true }]
        ])
      }

      expect(ocrPass.totalSlots).toBe(3)
      expect(ocrPass.slotOffsetsByStep?.[0]).toBeCloseTo(-1, 2)
      expect(mergeIconAndOcrPasses(iconPass, ocrPass).slotMap.get(0)).toBe(augmentId)
    }
  )

  it('matches 1-char stem augments (邦！), punctuation variants, and new live Kiwi augments', () => {
    const { augments } = readSeedBundle()
    // 邦！ (2111) survives dropped or misread exclamation mark without matching long combat lines
    expect(matchAugmentsFromOcrText(['邦'], augments, 1).matchedIds).toEqual(['2111'])
    expect(matchAugmentsFromOcrText(['邦1'], augments, 1).matchedIds).toEqual(['2111'])
    expect(matchAugmentsFromOcrText(['邦|'], augments, 1).matchedIds).toEqual(['2111'])
    expect(matchAugmentsFromOcrText(['联邦士兵冲锋'], augments, 1).matchedIds).toEqual([])
    // Punctuation normalization (half-width colon/comma, em-dash)
    expect(matchAugmentsFromOcrText(['升级:无尽之刃'], augments, 1).matchedIds).toEqual(['1336'])
    expect(matchAugmentsFromOcrText(['王中王,靴中靴'], augments, 1).matchedIds).toEqual(['1343'])
    expect(matchAugmentsFromOcrText(['纯粹主义者—术师'], augments, 1).matchedIds).toEqual(['2018'])
    // Newly supplemented live Kiwi augments (gtimg + 7000-series CommunityDragon)
    expect(matchAugmentsFromOcrText(['多兰的最铁粉丝'], augments, 1).matchedIds).toEqual(['7008'])
    expect(matchAugmentsFromOcrText(['升级：冥火之拥'], augments, 1).matchedIds).toEqual(['7007'])
    expect(matchAugmentsFromOcrText(['复位'], augments, 1).matchedIds).toEqual(['2109'])
    expect(matchAugmentsFromOcrText(['装填'], augments, 1).matchedIds).toEqual(['2126'])
    // Single-slot recovery rescues 2-char names with minor border noise or homophone typo
    expect(matchAugmentsFromOcrText(['大力丨'], augments, 1).matchedIds).toEqual([])
    expect(
      matchAugmentsFromOcrText(['大力丨'], augments, 1, { singleSlotRecovery: true }).matchedIds
    ).toEqual(['1007'])
    expect(
      matchAugmentsFromOcrText(['装甜'], augments, 1, { singleSlotRecovery: true }).matchedIds
    ).toEqual(['2126'])
    // Single-slot recovery also rescues unique 1-char visual OCR glitches on 2-char augments (e.g. 溢流)
    expect(matchAugmentsFromOcrText(['洪流'], augments, 1).matchedIds).toEqual([])
    expect(
      matchAugmentsFromOcrText(['洪流'], augments, 1, { singleSlotRecovery: true }).matchedIds
    ).toEqual(['1311'])
    expect(
      matchAugmentsFromOcrText(['溢法'], augments, 1, { singleSlotRecovery: true }).matchedIds
    ).toEqual(['1311'])
    // Ambiguous 2-char first character ("大" -> 大力 / 大腕) stays blocked
    expect(
      matchAugmentsFromOcrText(['大风'], augments, 1, { singleSlotRecovery: true }).matchedIds
    ).toEqual([])
    // 4-char visual lookalike OCR error ("神圣千预" -> "神圣干预", 3/4 exact chars)
    expect(matchAugmentsFromOcrText(['神 圣 千 预'], augments, 1).matchedIds).toEqual(['1301'])
    expect(matchAugmentsFromOcrText(['神圣王预'], augments, 1).matchedIds).toEqual(['1301'])
  })

  it('merges 2-line wrapped titles within the same card column at 1920×1440', () => {
    const { augments } = readSeedBundle()
    const boxes = computeGameAugmentCardBoxesForCount(1920, 1440, 3)
    const pass = matchWordsAdaptiveColumns(
      [
        { t: '纯粹主义者', x0: boxes[0].centerX - 75, x1: boxes[0].centerX + 75, y0: 20, y1: 42 },
        { t: '- 术师', x0: boxes[0].centerX - 45, x1: boxes[0].centerX + 45, y0: 48, y1: 70 },
        { t: '鼓声暴起', x0: boxes[1].centerX - 60, x1: boxes[1].centerX + 60, y0: 20, y1: 42 },
        { t: '低音轰鸣', x0: boxes[1].centerX - 60, x1: boxes[1].centerX + 60, y0: 48, y1: 70 },
        { t: '王中王，', x0: boxes[2].centerX - 60, x1: boxes[2].centerX + 60, y0: 20, y1: 42 },
        { t: '靴中靴', x0: boxes[2].centerX - 50, x1: boxes[2].centerX + 50, y0: 48, y1: 70 }
      ],
      1920,
      [],
      augments,
      { stripOriginX: 0, stripScale: 1, gameW: 1920, gameH: 1440 }
    )
    expect(pass.totalSlots).toBe(3)
    expect(pass.matchedIds).toEqual(['2018', '3078', '1343'])
  })

  it('recovers a missing slot via single-slot raw line fallback when column fit is empty', async () => {
    const { augments } = readSeedBundle()
    const bandRect = { x: 0, y: 300, width: 1920, height: 420 }
    const bandBgra = Buffer.alloc(bandRect.width * bandRect.height * 4, 128)
    const current = {
      matchedIds: ['1048', '1006'],
      slotMap: new Map<0 | 1 | 2, string>([
        [0, '1048'],
        [2, '1006']
      ]),
      totalSlots: 3 as const,
      rawLines: ['珠光护手', '利刃华尔兹'],
      avgConf: 0.96
    }
    const recovered = await recoverMissingOcrSlots({
      bandBgra,
      bandRect,
      gameW: 1920,
      gameH: 1440,
      totalSlots: 3,
      current,
      augments,
      runOcr: async () => ({ matchedIds: [], slotMap: new Map(), rawLines: [], avgConf: 0 }),
      runOcrBgra: async () => ({
        matchedIds: [],
        slotMap: new Map(),
        rawLines: ['大力丨'],
        avgConf: 0
      })
    })
    expect(recovered.slotMap.get(1)).toBe('1007')
    expect(recovered.matchedIds).toEqual(['1048', '1007', '1006'])
  })

  it('records missedSlotRaw when single-slot recovery still cannot match an augment', async () => {
    const { augments } = readSeedBundle()
    const bandRect = { x: 0, y: 300, width: 1920, height: 420 }
    const bandBgra = Buffer.alloc(bandRect.width * bandRect.height * 4, 128)
    const current = {
      matchedIds: ['1048', '1006'],
      slotMap: new Map<0 | 1 | 2, string>([
        [0, '1048'],
        [2, '1006']
      ]),
      totalSlots: 3 as const,
      rawLines: ['珠光护手', '利刃华尔兹'],
      avgConf: 0.96
    }
    const recovered = await recoverMissingOcrSlots({
      bandBgra,
      bandRect,
      gameW: 1920,
      gameH: 1080,
      totalSlots: 3,
      current,
      augments,
      runOcr: async () => ({ matchedIds: [], slotMap: new Map(), rawLines: [], avgConf: 0 }),
      runOcrBgra: async () => ({
        matchedIds: [],
        slotMap: new Map(),
        rawLines: ['未知错字卡片'],
        avgConf: 0
      })
    })
    expect(recovered.slotMap.has(1)).toBe(false)
    expect(recovered.missedSlotRaw).toEqual({ 1: '未知错字卡片' })
  })

  it('retries raw 2x and upper-only title crops when grayscale recovery only reads a "[伤害]" pill below 溢流', async () => {
    const { augments } = readSeedBundle()
    const bandRect = { x: 0, y: 317, width: 1920, height: 367 }
    const bandBgra = Buffer.alloc(bandRect.width * bandRect.height * 4, 128)
    const current = {
      matchedIds: ['3039', '3132'],
      slotMap: new Map<0 | 1 | 2, string>([
        [1, '3039'],
        [2, '3132']
      ]),
      totalSlots: 3 as const,
      rawLines: ['拯救', '王冠之重'],
      avgConf: 0.96
    }
    const callHeights: number[] = []
    const recovered = await recoverMissingOcrSlots({
      bandBgra,
      bandRect,
      gameW: 1920,
      gameH: 1440,
      totalSlots: 3,
      current,
      augments,
      runOcr: async () => ({ matchedIds: [], slotMap: new Map(), rawLines: [], avgConf: 0 }),
      runOcrBgra: async (_bgra, _width, height) => {
        callHeights.push(height)
        if (callHeights.length === 1) {
          return { matchedIds: [], slotMap: new Map(), rawLines: ['| 伤 宝 |'], avgConf: 0 }
        }
        if (callHeights.length === 2) {
          return { matchedIds: [], slotMap: new Map(), rawLines: ['伤 害'], avgConf: 0 }
        }
        return { matchedIds: [], slotMap: new Map(), rawLines: ['溢流'], avgConf: 0 }
      }
    })
    expect(callHeights).toHaveLength(3)
    // Upper-only title crop (0.350H..0.412H) must be strictly shorter than the full 2x recovery crop
    expect(callHeights[2]).toBeLessThan(callHeights[1])
    expect(recovered.slotMap.get(0)).toBe('1311')
    expect(recovered.matchedIds).toEqual(['1311', '3039', '3132'])
  })
})
