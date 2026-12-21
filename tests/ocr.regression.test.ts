import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import {
  computeGameAugmentCardBoxesForCount, computeOcrTitleStripCropRect
} from '../src/shared/layoutGeometry'
import type { AugmentOfferSlotIndex } from '../src/shared/types'
import { readSeedBundle } from './helpers/regressionFixtures'

const worker = vi.hoisted(() => ({ recognize: vi.fn(), terminate: vi.fn() }))
const paths = vi.hoisted(() => ({ userData: '' }))
vi.mock('electron', () => ({ app: { getPath: () => paths.userData } }))
vi.mock('tesseract.js', () => ({ createWorker: vi.fn(async () => worker) }))
vi.mock('../src/main/ocr/tesseractLangData', () => ({ ensureTesseractLangData: vi.fn(async () => ({ gzip: false })) }))
import { runTesseractPassOnBuffer, terminateTesseractWorker } from '../src/main/ocr/tesseractOcrAdapter'
import { matchWordsAdaptiveColumns } from '../src/main/ocr/ocrColumnMatcher'
import { mergeIconAndOcrPasses } from '../src/main/ocr/iconFusionPass'
import type { IconBandMatchPass } from '../src/main/ocr/iconFusionPass'

const userDataPath = mkdtempSync(join(tmpdir(), 'hex-ocr-regression-'))
paths.userData = userDataPath
afterEach(() => terminateTesseractWorker())
afterAll(() => rmSync(userDataPath, { recursive: true, force: true }))

describe('BUG-002 spatial OCR', () => {
  it.each([
    { count: 3, slots: [0, 2] },
    { count: 3, slots: [0, 1, 2] },
    { count: 4, slots: [0, 1, 2, 3] }
  ] as const)('maps reverse-ordered v6 titles in layout $count with recognized slots $slots', async ({ count, slots }) => {
    const bundle = readSeedBundle()
    const strip = computeOcrTitleStripCropRect(1920, 1080)
    const boxes = computeGameAugmentCardBoxesForCount(1920, 1080, count)
    const ids = ['1041', '1006', '1001', '1002'].slice(0, slots.length)
    // Supply words in reverse reading order to prove positions, not array order, determine slots.
    const words = ids.map((id, i) => ({
      text: bundle.augments[id].name,
      bbox: { x0: boxes[slots[i]].centerX - strip.x - 55, x1: boxes[slots[i]].centerX - strip.x + 55, y0: 5, y1: 35 }
    })).reverse()
    worker.recognize.mockImplementation(async (_buf, _options, output: { blocks?: boolean } = {}) => ({
      data: {
        text: words.map(w => w.text).join('\n'),
        blocks: output.blocks ? [{ paragraphs: [{ lines: [{ words }] }] }] : null
      }
    }))
    const pass = await runTesseractPassOnBuffer(Buffer.from('image'), strip.width, bundle.augments, {
      stripOriginX: strip.x, stripScale: 1, gameW: 1920, gameH: 1080
    })
    expect(pass.totalSlots).toBe(count)
    expect([...pass.slotMap.entries()]).toEqual(ids.map((id, i) => [slots[i], id]))
  })

  it('retains the missing slot in a partial four-card layout', () => {
    const bundle = readSeedBundle()
    const boxes = computeGameAugmentCardBoxesForCount(1920, 1080, 4)
    const slots = [0, 1, 3] as const
    const ids = ['1041', '1006', '1001']
    const pass = matchWordsAdaptiveColumns(slots.map((slot, i) => ({
      t: bundle.augments[ids[i]].name, x0: boxes[slot].centerX - 50, x1: boxes[slot].centerX + 50
    })), 1920, [], bundle.augments, {
      stripOriginX: 0, stripScale: 1, gameW: 1920, gameH: 1080
    })
    expect(pass.totalSlots).toBe(4)
    expect([...pass.slotMap.keys()]).toEqual(slots)
    expect(pass.slotMap.has(2)).toBe(false)
  })

  it('does not invent slot positions from text-only matches or override reliable icon positions', () => {
    const bundle = readSeedBundle()
    const ids = ['1041', '1006', '1001']
    const pass = matchWordsAdaptiveColumns([], 1920, ids.map(id => bundle.augments[id].name), bundle.augments)
    expect(pass.rawLines).toHaveLength(3)
    expect(pass.slotMap.size).toBe(0)
    const fused = mergeIconAndOcrPasses(null, pass)
    expect(fused.slotMap.size).toBe(0)
    expect(fused.matchedIds).toEqual([])
    const icons = new Map(ids.map((id, i) => [i as AugmentOfferSlotIndex, {
      augmentId: id, score: 0.94, confident: true, margin: 0.2
    }]))
    const withIcons = mergeIconAndOcrPasses({
      slotMatches: icons, totalSlots: 3, confidentCount: 3, matchedIds: ids, avgScore: 0.94,
      bestScore: 0.94, hasCardEvidence: true, elapsedMs: 1
    }, pass)
    expect([...withIcons.slotMap.values()]).toEqual(ids)
  })

  it.each([
    { width: 3440, height: 1440 },
    { width: 1920, height: 1080 }
  ])('keeps a single left OCR hit in slot 0 when the icon channel sees four cards at $width×$height', ({ width, height }) => {
    const bundle = readSeedBundle()
    const leftThreeCard = computeGameAugmentCardBoxesForCount(width, height, 3)[0]
    const augmentId = '1041'
    const ocrPass = matchWordsAdaptiveColumns([{
      t: bundle.augments[augmentId].name,
      x0: leftThreeCard.centerX - 60,
      x1: leftThreeCard.centerX + 60
    }], width, [], bundle.augments, {
      stripOriginX: 0,
      stripScale: 1,
      gameW: width,
      gameH: height
    })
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
  })
})
