import { describe, expect, it, vi } from 'vitest'
import {
  disambiguateByDescriptionText,
  disambiguateByIconCandidates,
  recoverMissingOcrSlots
} from '../src/main/ocr/ocrRecoveryPipeline'
import { computeOcrCardBandCropRect } from '../src/shared/layoutGeometry'
import { readSeedBundle } from './helpers/regressionFixtures'

describe('shared-icon & 2-char augment OCR disambiguation', () => {
  const bundle = readSeedBundle()
  const overflowGroup = { score: 0.96, candidateIds: ['1311', '1029', '1067', '1133'] }

  it('resolves Overflow (1311) when WinRT misreads the 2-char title as "亿" under shared-icon hint', () => {
    const id = disambiguateByIconCandidates(
      ['亿'],
      overflowGroup,
      bundle.augments,
      new Set(['1084', '1151'])
    )
    expect(id).toBe('1311')
  })

  it('disambiguates all 4 Overflow-icon twins cleanly from card description body OCR', () => {
    const used = new Set(['1084', '1151'])
    expect(
      disambiguateByDescriptionText(
        ['你的法力消耗翻倍', '你的技能的治疗效果、护盾效果和伤害获得提升'],
        overflowGroup,
        bundle.augments,
        used
      )
    ).toBe('1311')
    expect(
      disambiguateByDescriptionText(
        ['你的技能现在可以施加攻击特效'],
        overflowGroup,
        bundle.augments,
        used
      )
    ).toBe('1029')
    expect(
      disambiguateByDescriptionText(
        ['使用一个技能时会回复一定生命值'],
        overflowGroup,
        bundle.augments,
        used
      )
    ).toBe('1067')
    expect(
      disambiguateByDescriptionText(
        ['用一个技能造成伤害时，发射3个魔法飞弹，造成真实伤害'],
        overflowGroup,
        bundle.augments,
        used
      )
    ).toBe('1133')
  })

  it('disambiguates large >4 shared-icon families (13-card gold & 6-card silver) via description body', () => {
    const bigGoldGroup = {
      score: 0.94,
      candidateIds: [
        '1103',
        '1150',
        '1151',
        '2064',
        '2078',
        '2096',
        '2100',
        '2109',
        '2133',
        '3060',
        '3075',
        '3088',
        '3123'
      ]
    }
    expect(
      disambiguateByDescriptionText(
        ['当你使用技能时，朝你的鼠标指针进行冲刺'],
        bigGoldGroup,
        bundle.augments,
        new Set()
      )
    ).toBe('2064')
    expect(
      disambiguateByDescriptionText(
        ['再次施放所选技能时引发爆炸，并回到第一次施放的位置'],
        bigGoldGroup,
        bundle.augments,
        new Set()
      )
    ).toBe('2109')
    expect(
      disambiguateByDescriptionText(
        ['你的技能造成额外伤害并且你因反冲力而后退'],
        bigGoldGroup,
        bundle.augments,
        new Set()
      )
    ).toBe('3075')
    expect(
      disambiguateByDescriptionText(
        ['完全无关的界面噪声'],
        bigGoldGroup,
        bundle.augments,
        new Set()
      )
    ).toBeUndefined()
  })

  it('recovers slot 0 Overflow via on-demand description capture when all title OCR attempts return empty', async () => {
    const gameW = 1920
    const gameH = 1440
    const bandRect = computeOcrCardBandCropRect(gameW, gameH)
    const bandBgra = Buffer.alloc(bandRect.width * bandRect.height * 4, 20)
    const release = vi.fn()
    const captureSlotRegion = vi.fn((rect: { width: number; height: number }) => ({
      bgra: Buffer.alloc(rect.width * rect.height * 4, 30),
      width: rect.width,
      height: rect.height,
      release
    }))
    let callCount = 0
    const runOcrBgra = vi.fn(async (_bgra, _w, _h, _aug, geom) => {
      callCount += 1
      // Title attempts all return empty (reproducing 13:50:44.821Z log); description crop returns Overflow desc.
      if (geom.stripScale === 1.5 && callCount >= 6) {
        return {
          matchedIds: [],
          slotMap: new Map(),
          rawLines: ['你的法力消耗翻倍 技能治疗效果护盾效果和伤害提升'],
          avgConf: 0
        }
      }
      return { matchedIds: [], slotMap: new Map(), rawLines: [], avgConf: 0 }
    })

    const recovered = await recoverMissingOcrSlots({
      bandBgra,
      bandRect,
      gameW,
      gameH,
      totalSlots: 3,
      current: {
        matchedIds: ['1084', '1151'],
        slotMap: new Map([
          [1, '1084'],
          [2, '1151']
        ]),
        totalSlots: 3,
        rawLines: ['穿针引线', '面包和奶酪'],
        avgConf: 0.96
      },
      augments: bundle.augments,
      slotIconCandidates: new Map([[0, overflowGroup]]),
      captureSlotRegion,
      runOcr: async () => ({ matchedIds: [], slotMap: new Map(), rawLines: [], avgConf: 0 }),
      runOcrBgra
    })

    expect(captureSlotRegion).toHaveBeenCalledTimes(1)
    expect(release).toHaveBeenCalledTimes(1)
    expect(recovered.slotMap.get(0)).toBe('1311')
    expect(recovered.matchedIds).toEqual(['1311', '1084', '1151'])
  })

  it('rejects a single generic glyph when disambiguating a 3+ character title', () => {
    const group = {
      score: 0.92,
      candidateIds: ['1311', '1084']
    }
    const longTitle = bundle.augments['1084']?.name ?? ''
    expect(longTitle.length).toBeGreaterThanOrEqual(3)
    const firstChar = [...longTitle][0]
    expect(
      disambiguateByIconCandidates([firstChar], group, bundle.augments, new Set())
    ).toBeUndefined()
  })
})
