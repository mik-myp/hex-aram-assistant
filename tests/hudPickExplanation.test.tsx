import React from 'react'
import { describe, expect, it } from 'vitest'
import {
  explainAugmentPickDiscrepancy,
  selectDreamSynergyAlternative,
  selectSecondaryHighlight
} from '../src/shared/hudPickExplanation'
import { SpatialCardBadge } from '../src/renderer/src/features/hud/components/SpatialCardBadge'
import { evaluateSituationalAugments } from '../src/main/ai/augmentScoring'
import { analyzeMatchContext } from '../src/main/ai/matchContext'
import { buildHeroDetailGuide } from '../src/main/data/synergyEngine'
import { scoringBaseline } from '../src/main/ai/scoringBaseline'
import type { SituationalAugmentEval } from '../src/shared/types'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'
import { findTreeElement, treeText } from './helpers/reactTreeUtils'

function makeEval(overrides: Partial<SituationalAugmentEval>): SituationalAugmentEval {
  return {
    augmentId: 'aug-a',
    isRecommendedPick: false,
    hasConflict: false,
    rankingScore: 50,
    baselineScore: 50,
    ruleAdjustment: 0,
    verdict: 'A',
    verdictLabel: 'A 单卡参考',
    primaryTag: 'A 单卡参考',
    statistics: {
      games: 5000,
      wins: 2500,
      observedWinRate: 0.5,
      smoothedWinRate: 0.5,
      deltaFromHero: 0,
      lowSample: false
    },
    situationReasons: [],
    ...overrides
  }
}

describe('explainAugmentPickDiscrepancy', () => {
  it('returns no hints when the recommended pick already has the highest static delta', () => {
    const hints = explainAugmentPickDiscrepancy([
      makeEval({
        augmentId: 'a',
        isRecommendedPick: true,
        rankingScore: 53.5,
        statistics: {
          games: 8000,
          wins: 4280,
          observedWinRate: 0.535,
          smoothedWinRate: 0.535,
          deltaFromHero: 0.035,
          lowSample: false
        }
      }),
      makeEval({
        augmentId: 'b',
        rankingScore: 51.0,
        statistics: {
          games: 8000,
          wins: 4080,
          observedWinRate: 0.51,
          smoothedWinRate: 0.51,
          deltaFromHero: 0.01,
          lowSample: false
        }
      })
    ])
    expect(hints.size).toBe(0)
  })

  it('explains combo upset and why higher-static peers did not win', () => {
    const hints = explainAugmentPickDiscrepancy([
      makeEval({
        augmentId: 'combo-win',
        isRecommendedPick: true,
        comboName: '技能暴击核弹',
        baselineScore: 50.5,
        ruleAdjustment: 2.8,
        rankingScore: 53.3,
        adjustmentBuckets: {
          combo: 2.8,
          route: 0,
          team: 0,
          timing: 0,
          conflict: 0,
          fun: 0,
          cap: 0
        },
        statistics: {
          games: 6000,
          wins: 3030,
          observedWinRate: 0.505,
          smoothedWinRate: 0.505,
          deltaFromHero: 0.005,
          lowSample: false
        }
      }),
      makeEval({
        augmentId: 'conflict-high',
        hasConflict: true,
        baselineScore: 54.0,
        ruleAdjustment: -20,
        rankingScore: 34.0,
        statistics: {
          games: 6000,
          wins: 3240,
          observedWinRate: 0.54,
          smoothedWinRate: 0.54,
          deltaFromHero: 0.04,
          lowSample: false
        }
      }),
      makeEval({
        augmentId: 'stage4-slow',
        baselineScore: 52.5,
        ruleAdjustment: -1.8,
        rankingScore: 50.7,
        adjustmentBuckets: {
          combo: 0,
          route: 0,
          team: 0,
          timing: -1.8,
          conflict: 0,
          fun: 0,
          cap: 0
        },
        statistics: {
          games: 6000,
          wins: 3150,
          observedWinRate: 0.525,
          smoothedWinRate: 0.525,
          deltaFromHero: 0.025,
          lowSample: false
        }
      })
    ])

    expect(hints.get('combo-win')).toEqual({ label: '连招反超 (+2.8)', tone: 'positive' })
    expect(hints.get('conflict-high')).toEqual({ label: '机制冲突不选', tone: 'negative' })
    expect(hints.get('stage4-slow')).toEqual({ label: '后期偏慢降权', tone: 'negative' })

    const badge = SpatialCardBadge({
      meta: {
        id: 'combo-win',
        name: '珠光护手',
        rarity: 'gold',
        desc: '技能暴击',
        iconUrl: '',
        tags: [],
        pinyinFull: '',
        pinyinInitials: ''
      },
      ev: makeEval({
        augmentId: 'combo-win',
        isRecommendedPick: true,
        statistics: {
          games: 6000,
          wins: 3030,
          observedWinRate: 0.505,
          smoothedWinRate: 0.505,
          deltaFromHero: 0.005,
          lowSample: false
        }
      }),
      isBest: true,
      isTrap: false,
      pickHint: hints.get('combo-win')!,
      opacityMode: 'solid',
      densityMode: 'compact'
    }) as React.ReactElement

    expect(treeText(badge)).toContain('本局首选')
    const hintNode = findTreeElement(
      badge,
      (node) => node.props['data-hud-role'] === 'pick-discrepancy-hint'
    )
    expect(treeText(hintNode)).toBe('连招反超 (+2.8)')
  })
})

describe('scoring shrinkage & trap crown guardrails', () => {
  it('does not silently shrink reliable >=3000-game augments against a huge median', () => {
    const bundle = readSeedBundle()
    bundle.heroAugmentsHigh = {}
    bundle.heroAugmentStages = {}
    bundle.heroes['22'] = { ...bundle.heroes['22'], smoothedWinRate: 0.5 }
    bundle.heroAugments['22'] = [
      ['1048', 5000, 2750, 0],
      ['1030', 80000, 41000, 0],
      ['1205', 80000, 40500, 0]
    ]
    const guide = buildHeroDetailGuide(bundle, '22')!
    const stat = guide.augments.find((a) => a.augmentId === '1048')!
    const res = scoringBaseline(
      bundle,
      makeGameState({ myHeroId: '22' }),
      '22',
      '1048',
      guide,
      stat
    )
    expect(res.baseline).toBeCloseTo(stat.smoothedWinRate * 100, 4)
  })

  it('does not award the crown when every candidate is a deeply negative TRAP', () => {
    const bundle = readSeedBundle()
    bundle.heroAugmentsHigh = {}
    bundle.heroAugmentStages = {}
    bundle.heroes['22'] = { ...bundle.heroes['22'], smoothedWinRate: 0.52 }
    bundle.heroAugments['22'] = [
      ['1048', 5000, 2300, 0],
      ['1030', 5000, 2250, 0],
      ['1205', 5000, 2200, 0]
    ]
    const state = makeGameState({
      myHeroId: '22',
      currentLevel: 7,
      candidateAugmentIds: ['1048', '1030', '1205']
    })
    const ctx = analyzeMatchContext(bundle, state, '22')
    const evals = evaluateSituationalAugments(
      bundle,
      state,
      '22',
      ctx.threatRadar,
      ['1048', '1030', '1205'],
      buildHeroDetailGuide(bundle, '22'),
      ctx
    )
    expect(evals.every((e) => e.verdict === 'TRAP')).toBe(true)
    expect(evals.some((e) => e.isRecommendedPick)).toBe(false)
  })
})

describe('compact dual-badge (稳健首选 + 追梦联动)', () => {
  it('selects at most one non-trap high-synergy alternative and skips weak/conflict/reroll cards', () => {
    const safeBest = makeEval({
      augmentId: 'safe-1',
      isRecommendedPick: true,
      rankingScore: 55.2
    })
    const dreamCombo = makeEval({
      augmentId: 'dream-2',
      rankingScore: 53.6,
      comboName: '已观测组合',
      funSignal: { level: 'high', label: '⚡ 黄金连招', reason: '连招上限高' }
    })
    const trapCard = makeEval({
      augmentId: 'trap-3',
      rankingScore: 54.0,
      hasConflict: true,
      verdict: 'TRAP',
      comboName: '已观测组合'
    })
    expect(selectDreamSynergyAlternative([safeBest, dreamCombo, trapCard])).toBe('dream-2')

    const weakFun = makeEval({
      augmentId: 'weak-fun',
      rankingScore: 47.0,
      statistics: {
        games: 2000,
        wins: 900,
        observedWinRate: 0.45,
        smoothedWinRate: 0.45,
        deltaFromHero: -0.05,
        lowSample: false
      },
      funSignal: { level: 'high', label: '🔥 爽局质变', reason: '测试' }
    })
    expect(selectDreamSynergyAlternative([safeBest, weakFun])).toBeNull()

    const rerollFun = makeEval({
      augmentId: 'reroll-fun',
      rankingScore: 53.0,
      rerollAction: 'reroll',
      funSignal: { level: 'high', label: '🔥 爽局质变', reason: '测试' }
    })
    expect(selectDreamSynergyAlternative([safeBest, rerollFun])).toBeNull()
  })

  it('renders 稳健首选 on crowned card and 追梦联动 on secondary synergy card without changing normal offers', () => {
    const baseMeta = {
      id: 'safe-1',
      name: '稳健卡',
      rarity: 'gold' as const,
      desc: '测试',
      iconUrl: '',
      tags: [],
      pinyinFull: '',
      pinyinInitials: ''
    }
    const bestWithDream = SpatialCardBadge({
      meta: baseMeta,
      ev: makeEval({ augmentId: 'safe-1', isRecommendedPick: true }),
      isBest: true,
      isTrap: false,
      hasDreamAlternative: true,
      opacityMode: 'solid',
      densityMode: 'compact'
    }) as React.ReactElement
    expect(treeText(bestWithDream)).toContain('稳健首选')

    const bestAlone = SpatialCardBadge({
      meta: baseMeta,
      ev: makeEval({ augmentId: 'safe-1', isRecommendedPick: true }),
      isBest: true,
      isTrap: false,
      hasDreamAlternative: false,
      opacityMode: 'solid',
      densityMode: 'compact'
    }) as React.ReactElement
    expect(treeText(bestAlone)).toContain('首选')
    expect(treeText(bestAlone)).not.toContain('稳健首选')

    const dreamBadge = SpatialCardBadge({
      meta: { ...baseMeta, id: 'dream-2', name: '珠光护手' },
      ev: makeEval({ augmentId: 'dream-2', isRecommendedPick: false }),
      isBest: false,
      isTrap: false,
      isDreamAlternative: true,
      hasDreamAlternative: true,
      opacityMode: 'solid',
      densityMode: 'compact'
    }) as React.ReactElement
    const dreamPill = findTreeElement(
      dreamBadge,
      (node) => node.props['data-hud-role'] === 'dream-synergy-badge'
    )
    expect(treeText(dreamPill)).toContain('追梦联动')
  })

  it('preserves a secondary 高胜原卡 highlight when situational bonus lets A overtake higher-WR B, and does not dilute a dominant dream crown', () => {
    const situationalWinner = makeEval({
      augmentId: 'sit-a',
      isRecommendedPick: true,
      rankingScore: 53.2,
      baselineScore: 51.4,
      ruleAdjustment: 1.8,
      statistics: {
        games: 8000,
        wins: 4112,
        observedWinRate: 0.514,
        smoothedWinRate: 0.514,
        deltaFromHero: 0.014,
        lowSample: false
      }
    })
    const higherStaticPeer = makeEval({
      augmentId: 'static-b',
      rankingScore: 52.8,
      baselineScore: 52.8,
      ruleAdjustment: 0,
      statistics: {
        games: 8000,
        wins: 4224,
        observedWinRate: 0.528,
        smoothedWinRate: 0.528,
        deltaFromHero: 0.028,
        lowSample: false
      }
    })
    expect(selectSecondaryHighlight([situationalWinner, higherStaticPeer])).toEqual({
      augmentId: 'static-b',
      kind: 'high-wr'
    })

    const highWrBadge = SpatialCardBadge({
      meta: {
        id: 'static-b',
        name: '尤里卡',
        rarity: 'prismatic',
        desc: '技能急速',
        iconUrl: '',
        tags: [],
        pinyinFull: '',
        pinyinInitials: ''
      },
      ev: higherStaticPeer,
      isBest: false,
      isTrap: false,
      secondaryHighlightKind: 'high-wr',
      opacityMode: 'solid',
      densityMode: 'compact'
    }) as React.ReactElement
    const highWrPill = findTreeElement(
      highWrBadge,
      (node) => node.props['data-hud-role'] === 'high-wr-alternative-badge'
    )
    expect(treeText(highWrPill)).toContain('高胜原卡')

    // When the crowned pick is already a dream pick leading by >1.5 pts, do not dilute it.
    const dominantDreamBest = makeEval({
      augmentId: 'dream-best',
      isRecommendedPick: true,
      rankingScore: 56.0,
      comboName: '技能暴击核弹',
      funSignal: { level: 'high', label: '⚡ 黄金连招', reason: '连招' },
      statistics: {
        games: 5000,
        wins: 2800,
        observedWinRate: 0.56,
        smoothedWinRate: 0.56,
        deltaFromHero: 0.06,
        lowSample: false
      }
    })
    const trailingFun = makeEval({
      augmentId: 'trailing-fun',
      rankingScore: 54.0,
      funSignal: { level: 'high', label: '🔥 爽局质变', reason: '质变' },
      statistics: {
        games: 5000,
        wins: 2700,
        observedWinRate: 0.54,
        smoothedWinRate: 0.54,
        deltaFromHero: 0.04,
        lowSample: false
      }
    })
    expect(selectSecondaryHighlight([dominantDreamBest, trailingFun])).toBeNull()
  })
})
