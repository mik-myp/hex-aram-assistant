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
import {
  createOcrSlotRecoveryPlan,
  DEFAULT_OCR_ALIASES,
  normalizeOcrAlias,
  preprocessChromaSuppressedDarkOnWhiteBgra,
  preprocessInvertedDarkOnWhiteBgra
} from '../src/main/ocr/ocrSlotRecovery'
import { inferConfirmedOfferRarity } from '../src/main/ocr/iconFusionPass'
import {
  compileIconTemplate,
  decodeFingerprintBytesBase64,
  matchIconSlotFromBuffer
} from '../src/shared/iconMatcher'
import { readFileSync } from 'node:fs'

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

  it('retries dark-on-white inverted inner crops when grayscale recovery only reads a "[伤害]" pill below 溢流', async () => {
    const { augments } = readSeedBundle()
    const bandRect = { x: 0, y: 317, width: 1920, height: 367 }
    const bandBgra = Buffer.alloc(bandRect.width * bandRect.height * 4, 30)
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
    const callDims: Array<{ width: number; height: number; topLeftLuma: number }> = []
    const recovered = await recoverMissingOcrSlots({
      bandBgra,
      bandRect,
      gameW: 1920,
      gameH: 1440,
      totalSlots: 3,
      current,
      augments,
      runOcr: async () => ({ matchedIds: [], slotMap: new Map(), rawLines: [], avgConf: 0 }),
      runOcrBgra: async (bgra, width, height) => {
        callDims.push({ width, height, topLeftLuma: bgra[0] })
        if (callDims.length === 1) {
          return { matchedIds: [], slotMap: new Map(), rawLines: ['| 伤 宝 |'], avgConf: 0 }
        }
        return { matchedIds: [], slotMap: new Map(), rawLines: ['溢流'], avgConf: 0 }
      }
    })
    expect(callDims).toHaveLength(2)
    // Attempt 2 uses dark-on-white inverted + 24px white padding on inner-trimmed upperTitleRect
    expect(callDims[1].topLeftLuma).toBe(255)
    expect(recovered.slotMap.get(0)).toBe('1311')
    expect(recovered.matchedIds).toEqual(['1311', '3039', '3132'])
  })

  it('trims ornate card borders horizontally and turns light-on-dark strokes into black-on-white padded images', () => {
    const plan = createOcrSlotRecoveryPlan(3, [1, 2], 1920, 1440)
    expect(plan.upperTitleRects[0].width).toBeLessThan(plan.titleRects[0].width)
    expect(plan.upperTitleRects[0].x).toBeGreaterThan(plan.titleRects[0].x)
    expect(plan.upperTitleRects[0].height).toBeLessThan(plan.innerTitleRects[0].height)

    // Synthetic dark card background (luma ~28) with bright centered text bar (luma ~240)
    const w = 80
    const h = 30
    const src = Buffer.alloc(w * h * 4, 255)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4
        const isStroke = x >= 30 && x <= 50 && y >= 10 && y <= 20
        const v = isStroke ? 240 : 28
        src[idx] = v
        src[idx + 1] = v
        src[idx + 2] = v
        src[idx + 3] = 255
      }
    }
    const inv = preprocessInvertedDarkOnWhiteBgra(src, w, h, 2, 24)
    expect(inv.width).toBe(w * 2 + 48)
    expect(inv.height).toBe(h * 2 + 48)
    // Outer padding & dark card background must become pure white (255)
    expect(inv.bgra[0]).toBe(255)
    const bgIdx = ((24 + 4) * inv.width + (24 + 4)) * 4
    expect(inv.bgra[bgIdx]).toBe(255)
    // Bright text stroke in center must become dark (< 40)
    const strokeIdx = ((24 + 30) * inv.width + (24 + 80)) * 4
    expect(inv.bgra[strokeIdx]).toBeLessThan(40)
  })

  it('resolves shared-icon 1311 溢流 deterministically via excludeIds + strictRarity when 1029 虚幻武器 is already on screen', () => {
    const { augments } = readSeedBundle()
    const fpRaw = JSON.parse(
      readFileSync(
        join(process.cwd(), 'resources/seed-data/augment-icon-fingerprints.json'),
        'utf8'
      )
    ) as { entries: Record<string, string> }
    const templates = Object.entries(fpRaw.entries)
      .map(([id, b64]) =>
        compileIconTemplate(id, decodeFingerprintBytesBase64(b64), augments[id]?.rarity)
      )
      .filter((t): t is NonNullable<typeof t> => t !== null)

    // Render 1311 溢流's official 16x16 silhouette into a 128x128 BGRA icon crop
    const fp1311 = decodeFingerprintBytesBase64(fpRaw.entries['1311'])
    const size = 128
    const img = new Uint8Array(size * size * 4)
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const gx = Math.min(15, Math.floor((x * 16) / size))
        const gy = Math.min(15, Math.floor((y * 16) / size))
        const v = fp1311[gy * 16 + gx]
        const idx = (y * size + x) * 4
        img[idx] = v
        img[idx + 1] = v
        img[idx + 2] = v
        img[idx + 3] = 255
      }
    }
    const rect = { x: 0, y: 0, width: size, height: size }

    // Without constraints: 1029 and 1311 tie identically -> confident=false, tiedCandidateIds includes both
    const unconstrained = matchIconSlotFromBuffer(img, size, size, rect, templates, true)
    expect(unconstrained).not.toBeNull()
    expect(unconstrained!.confident).toBe(false)
    expect(unconstrained!.tiedCandidateIds).toContain('1311')
    expect(unconstrained!.tiedCandidateIds).toContain('1029')

    // With slot 1 (1151 gold) & slot 2 (1029 gold) already matched: excludeIds + strictRarity='gold' resolves 1311!
    const confirmedRarity = inferConfirmedOfferRarity(
      new Map([
        [1, '1151'],
        [2, '1029']
      ]),
      augments
    )
    expect(confirmedRarity).toBe('gold')
    const constrained = matchIconSlotFromBuffer(img, size, size, rect, templates, true, undefined, {
      exhaustive: true,
      excludeIds: new Set(['1151', '1029']),
      strictRarity: confirmedRarity
    })
    expect(constrained).not.toBeNull()
    expect(constrained!.augmentId).toBe('1311')
    expect(constrained!.confident).toBe(true)
  })

  it('disambiguates tied shared-icon candidates with a single unique character while ignoring generic tag pills', async () => {
    const { augments } = readSeedBundle()
    const bandRect = { x: 0, y: 317, width: 1920, height: 367 }
    const bandBgra = Buffer.alloc(bandRect.width * bandRect.height * 4, 40)
    const current = {
      matchedIds: ['1151', '1373'],
      slotMap: new Map<0 | 1 | 2, string>([
        [1, '1151'],
        [2, '1373']
      ]),
      totalSlots: 3 as const,
      rawLines: ['面包和奶酪', '缩小引擎'],
      avgConf: 0.96
    }
    const slotIconCandidates = new Map<0 | 1 | 2, { score: number; candidateIds: string[] }>([
      [0, { score: 0.96, candidateIds: ['1029', '1311'] }]
    ])

    // Generic tag pill "伤害" must NEVER falsely pick a candidate
    const pillOnly = await recoverMissingOcrSlots({
      bandBgra,
      bandRect,
      gameW: 1920,
      gameH: 1440,
      totalSlots: 3,
      current,
      augments,
      slotIconCandidates,
      runOcr: async () => ({ matchedIds: [], slotMap: new Map(), rawLines: [], avgConf: 0 }),
      runOcrBgra: async () => ({
        matchedIds: [],
        slotMap: new Map(),
        rawLines: ['伤 害'],
        avgConf: 0
      })
    })
    expect(pillOnly.slotMap.has(0)).toBe(false)

    // Even a single surviving character "流" uniquely identifies 1311 溢流 over 1029 虚幻武器
    const singleChar = await recoverMissingOcrSlots({
      bandBgra,
      bandRect,
      gameW: 1920,
      gameH: 1440,
      totalSlots: 3,
      current,
      augments,
      slotIconCandidates,
      runOcr: async () => ({ matchedIds: [], slotMap: new Map(), rawLines: [], avgConf: 0 }),
      runOcrBgra: async () => ({ matchedIds: [], slotMap: new Map(), rawLines: ['流'], avgConf: 0 })
    })
    expect(singleChar.slotMap.get(0)).toBe('1311')
  })

  it('rescues colon-prefixed augments when OCR garbles the 2-char prefix (江西．风暴狂涌 -> 3150 升级：风暴狂涌)', () => {
    const { augments } = readSeedBundle()
    const res = matchAugmentsFromOcrText(['江 西 ． 风 暴 狂 涌'], augments, 3)
    expect(res.matchedIds[0]).toBe('3150')
  })

  it('rescues real-game single-slot partial-miss fragments from Issues #9/#14 without false-matching generic tag pills', () => {
    const { augments } = readSeedBundle()
    const cases: Array<[string, string]> = [
      ['疾 奔', '1073'], // 暗影疾奔
      ['可 破', '3265'], // 坚不可破
      ['] 倒 倒', '3116'], // 将他们放倒倒倒
      ["黎 , 使 者 的 坚 '", '1020'], // 黎明使者的坚决
      ['升 级 ， 尧 之 刳', '1379'], // 升级：花晓之剑
      ['升 花 畛', '1379'], // 升级：花晓之剑
      ['恶 怏 感', '1322'], // 罪恶快感
      ['黄 铜 芙', '3071'], // 黄铜爆音
      ['更 万 的', '1071'], // 更万用的瞄准镜
      ['一 匕 浇 油', '1036'] // 火上浇油 (2026-12-26 real player diagnostic)
    ]
    for (const [raw, expectedId] of cases) {
      const normalized = normalizeOcrAlias(raw, DEFAULT_OCR_ALIASES)
      const res = matchAugmentsFromOcrText([normalized], augments, 2, {
        singleSlotRecovery: true
      })
      expect(res.matchedIds[0], `raw="${raw}" norm="${normalized}"`).toBe(expectedId)
    }

    // Real Gold augment 珠光手镯 (3123) must NOT be rewritten into Prismatic 珠光护手 (1048)
    const braceletNorm = normalizeOcrAlias('珠 光 手 镯', DEFAULT_OCR_ALIASES)
    expect(braceletNorm).toBe('珠光手镯')
    expect(matchAugmentsFromOcrText([braceletNorm], augments, 2).matchedIds[0]).toBe('3123')

    // Generic card tag pills such as "[综合]" / "[伤害]" / "[辅助]" must NEVER false-match
    for (const pill of ['| 综合 ]', '综合', '伤害', '治疗', '辅助']) {
      const res = matchAugmentsFromOcrText([pill], augments, 2, { singleSlotRecovery: true })
      expect(res.matchedIds, `pill="${pill}"`).toEqual([])
    }
  })

  it('strips vivid prismatic rainbow shimmer while preserving white title strokes and enables single-slot Tesseract rescue', async () => {
    // 40x20 BGRA patch: dark background (20,20,30), bright magenta/cyan shimmer band (240,30,240),
    // and white title stroke pixels (245,245,245) in the center.
    const w = 40
    const h = 20
    const bgra = Buffer.alloc(w * h * 4)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4
        const isWhiteText = y >= 7 && y <= 12 && x >= 14 && x <= 24
        const isShimmer =
          !isWhiteText && y >= 2 && y <= 17 && x >= 4 && x <= 35 && (x + y) % 3 === 0
        if (isWhiteText) {
          bgra[i] = 245
          bgra[i + 1] = 245
          bgra[i + 2] = 245
        } else if (isShimmer) {
          bgra[i] = 240 // B
          bgra[i + 1] = 35 // G
          bgra[i + 2] = 235 // R (vivid magenta prismatic glow)
        } else {
          bgra[i] = 30
          bgra[i + 1] = 20
          bgra[i + 2] = 20
        }
        bgra[i + 3] = 255
      }
    }
    const out = preprocessChromaSuppressedDarkOnWhiteBgra(bgra, w, h, 2, 10)
    // White text center (x=19, y=10) -> mapped to (10 + 19*2, 10 + 10*2) = dark ink (< 80)
    const textOffset = ((10 + 10 * 2) * out.width + (10 + 19 * 2)) * 4
    expect(out.bgra[textOffset]).toBeLessThan(80)
    // Shimmer pixel (x=6, y=3 -> 6+3=9 divisible by 3) -> stripped to white background (> 200)
    const shimmerOffset = ((10 + 3 * 2) * out.width + (10 + 6 * 2)) * 4
    expect(out.bgra[shimmerOffset]).toBeGreaterThan(200)

    // Verify recoverMissingOcrSlots passes allowAutoTesseractRescue=true on chroma attempt even without iconHint
    const { augments } = readSeedBundle()
    const bandRect = {
      x: 0,
      y: Math.round(1080 * 0.16),
      width: 1920,
      height: Math.round(1080 * 0.4)
    }
    const rescueFlags: boolean[] = []
    const recovered = await recoverMissingOcrSlots({
      bandBgra: Buffer.alloc(bandRect.width * bandRect.height * 4, 24),
      bandRect,
      gameW: 1920,
      gameH: 1080,
      totalSlots: 3,
      current: {
        matchedIds: ['2115', '1310'],
        slotMap: new Map([
          [0, '2115'],
          [1, '1310']
        ]),
        totalSlots: 3,
        rawLines: ['软弹啪叽抓', '小丑学院'],
        avgConf: 0.92
      },
      augments,
      runOcr: async () => ({ matchedIds: [], slotMap: new Map(), rawLines: [], avgConf: 0 }),
      runOcrBgra: async (_buf, _w, _h, _aug, _geom, allowRescue) => {
        rescueFlags.push(Boolean(allowRescue))
        if (allowRescue) {
          return {
            matchedIds: ['1048'],
            slotMap: new Map([[2, '1048']]),
            rawLines: ['珠光护手'],
            avgConf: 0.91
          }
        }
        return { matchedIds: [], slotMap: new Map(), rawLines: [], avgConf: 0 }
      }
    })
    expect(rescueFlags).toContain(true)
    expect(recovered.slotMap.get(2)).toBe('1048')
  })
})
