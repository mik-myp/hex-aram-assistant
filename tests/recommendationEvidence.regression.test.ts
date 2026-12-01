import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { computeLocalTacticalAdvice } from '../src/main/ai/tacticalEngine'
import { buildAugmentReverseDetail, classifyAugmentVerdict } from '../src/main/data/synergyEngine'
import { SpatialCardBadge } from '../src/renderer/src/features/hud/components/SpatialCardBadge'
import type { AugmentMeta, SeedBundle, UserPreferences } from '../src/shared/types'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'

function fixture(): SeedBundle {
  const bundle = readSeedBundle()
  const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
  bundle.heroes['1'] = { ...bundle.heroes['1'], winRate: 0.5, smoothedWinRate: 0.5 }
  bundle.augments = Object.fromEntries(ids.map((id): [string, AugmentMeta] => [id, {
    id, name: `测试卡${id}`, rarity: 'gold', desc: '测试机制', tags: ['general'],
    iconUrl: '', pinyinFull: '', pinyinInitials: ''
  }]))
  bundle.heroAugments = { '1': ids.map((id) => [id, 5000, 2500, 0]) }
  bundle.heroAugmentItems = {}
  return bundle
}

function adviceFor(bundle: SeedBundle, prefs?: Pick<UserPreferences,
  'favoriteAugmentIds' | 'blacklistedAugmentIds'>) {
  return computeLocalTacticalAdvice(bundle, makeGameState({ myHeroId: '1',
    candidateAugmentIds: ['a', 'b'] }), '1', prefs)
}

describe('recommendation scores and statistical evidence', () => {
  it('keeps observed evidence unchanged when a preference changes recommendation points', () => {
    const bundle = fixture()
    bundle.heroAugments['1'][0] = ['a', 5000, 2600, 0]
    const normal = adviceFor(bundle).situationalCandidates[0]
    const favorite = adviceFor(bundle, { favoriteAugmentIds: ['a'] }).situationalCandidates[0]
    expect(normal).toHaveProperty('statistics.observedWinRate', 0.52)
    expect(favorite.statistics).toEqual(normal.statistics)
    expect(favorite.rankingScore).toBeGreaterThan(normal.rankingScore)
    expect(favorite.ruleAdjustment).toBeGreaterThan(normal.ruleAdjustment)
    expect(normal).not.toHaveProperty('baseWinRate')
    expect(normal).not.toHaveProperty('situationalScore')
  })

  it.each([false, true])('does not invent a win rate for missing/zero-game statistics (%s)', (zeroGames) => {
    const bundle = fixture()
    bundle.heroAugments['1'] = bundle.heroAugments['1'].filter(([id]) => id !== 'a')
    if (zeroGames) bundle.heroAugments['1'].push(['a', 0, 0, 1])
    const candidate = adviceFor(bundle).situationalCandidates[0]
    expect(candidate).toHaveProperty('statistics', null)
    expect(Number.isFinite(candidate.rankingScore)).toBe(true)
    expect(candidate.situationReasons.join('')).toContain('暂无')
  })

  it('preserves the upstream low-sample warning instead of labeling 2068 games stable', () => {
    const bundle = fixture()
    bundle.heroAugments['1'][0] = ['a', 2068, 1100, 1]
    const candidate = adviceFor(bundle).situationalCandidates[0]
    const html = renderToStaticMarkup(createElement(SpatialCardBadge, {
      meta: bundle.augments.a, ev: candidate, isBest: true, isTrap: false,
      opacityMode: 'glass', densityMode: 'detailed'
    }))
    expect(html).toContain('低样本')
    expect(html).not.toContain('·稳')
  })

  it('keeps HUD points and evidence warnings concise without a probability display', () => {
    const bundle = fixture()
    bundle.heroAugments['1'][0] = ['a', 5000, 2600, 0]
    const candidate = adviceFor(bundle, { favoriteAugmentIds: ['a'] }).situationalCandidates[0]
    const html = renderToStaticMarkup(createElement(SpatialCardBadge, {
      meta: bundle.augments.a, ev: candidate, isBest: true, isTrap: false,
      opacityMode: 'glass', densityMode: 'detailed'
    }))
    expect(html).toContain('推荐分')
    expect(html).toContain('5.0k场')
    expect(html).not.toContain('52.0%')
    expect(html).not.toContain('全局+')
  })

  it('compares the remaining reference cards using the same preference scoring', () => {
    const result = adviceFor(fixture(), { favoriteAugmentIds: ['c', 'd', 'e', 'f', 'g', 'h'] })
    expect(result.rerollAdvice?.shouldReroll).toBe(true)
    expect(result.rerollAdvice).toHaveProperty('basis', 'heuristic-ranking')
  })

  it('does not present recommendation scores as a reroll win rate or mathematical expectation', () => {
    const bundle = fixture()
    for (const row of bundle.heroAugments['1'].slice(2)) row[2] = 3000
    const advice = adviceFor(bundle).rerollAdvice
    expect(advice?.shouldReroll).toBe(true)
    expect(advice).not.toHaveProperty('bestCandidateWinRate')
    expect(advice).not.toHaveProperty('poolAvgWinRate')
    expect(advice?.summary).not.toMatch(/%|期望|更强卡|池内/)
    expect(advice).toHaveProperty('limitation', expect.stringContaining('抽取概率'))
  })

  it('does not invent a reference average when no comparable cards remain', () => {
    const bundle = fixture()
    bundle.heroAugments['1'] = bundle.heroAugments['1'].slice(0, 2)
    const result = adviceFor(bundle).rerollAdvice
    expect(result).toHaveProperty('referencePoolSize', 0)
    expect(result).toHaveProperty('poolAverageScore', null)
    expect(result?.shouldReroll).toBe(false)
    expect(result?.summary).toContain('参考不足')
  })

  it.each([[2999, 0, true], [3000, 0, false], [10000, 1, true]] as const)(
    'preserves sample warnings at %i games with upstream flag %i', (games, flag, lowSample) => {
      const bundle = fixture()
      bundle.heroAugments['1'][0] = ['a', games, Math.floor(games / 2), flag]
      expect(adviceFor(bundle).situationalCandidates[0].statistics?.lowSample).toBe(lowSample)
    }
  )

  it.each([[100, 101], [100, -1], [Number.NaN, 50], [100, Number.NaN]])(
    'does not expose invalid match counts (%s games, %s wins) as statistics', (games, wins) => {
      const bundle = fixture()
      bundle.heroAugments['1'][0] = ['a', games, wins, 0]
      expect(adviceFor(bundle).situationalCandidates[0].statistics).toBeNull()
    }
  )

  it('does not compare a silver candidate to a gold reference just because more gold cards are shown', () => {
    const bundle = fixture()
    bundle.augments.b.rarity = 'silver'
    bundle.heroAugments['1'][1][2] = 2750
    for (const row of bundle.heroAugments['1'].slice(2)) row[2] = 3000
    const result = adviceFor(bundle)
    expect(result.situationalCandidates[0].rerollAction).toBe('reroll')
    expect(result.situationalCandidates[1].rerollAction).toBe('consider')
    expect(result.rerollAdvice?.rarityLabel).toBe('白银')
    expect(result.rerollAdvice?.poolAverageScore).toBeNull()
    expect(result.rerollAdvice?.shouldReroll).toBe(false)
  })

  it('excludes personal blacklists from the reference instead of advertising unavailable preferences', () => {
    const result = adviceFor(fixture(), { blacklistedAugmentIds: ['c', 'd', 'e', 'f', 'g', 'h'] })
    expect(result.rerollAdvice?.referencePoolSize).toBe(0)
    expect(result.rerollAdvice?.poolAverageScore).toBeNull()
    expect(result.rerollAdvice?.shouldReroll).toBe(false)
  })

  it('excludes conflicting references and recommends a usable card even if a conflict has more points', () => {
    const bundle = fixture()
    bundle.augments.sealed = { ...bundle.augments.a, id: 'sealed', name: '回归基本功' }
    for (const id of ['a', 'c', 'd', 'e', 'f', 'g', 'h']) bundle.augments[id].desc = '施放终极技能后触发'
    bundle.heroAugments['1'][0][2] = 4500
    const result = computeLocalTacticalAdvice(bundle, makeGameState({ myHeroId: '1',
      pickedAugmentIds: ['sealed'], candidateAugmentIds: ['a', 'b'] }), '1')
    const [conflict, usable] = result.situationalCandidates
    expect(conflict.rankingScore).toBeGreaterThan(usable.rankingScore)
    expect(conflict.hasConflict).toBe(true)
    expect(conflict.isRecommendedPick).toBe(false)
    expect(usable.isRecommendedPick).toBe(true)
    expect(result.rerollAdvice?.referencePoolSize).toBe(0)
  })

  it('does not crown a blacklisted card when every offer is blacklisted', () => {
    const result = adviceFor(fixture(), { blacklistedAugmentIds: ['a', 'b'] })
    expect(result.situationalCandidates.every((c) => !c.isRecommendedPick)).toBe(true)
    expect(result.rerollAdvice?.shouldReroll).toBe(true)
    expect(result.rerollAdvice?.summary).toContain('个人避坑')
    expect(result.rerollAdvice?.summary).not.toMatch(/低于|均分/)
  })

  it('shows no inferred probability when a candidate has no evidence', () => {
    const bundle = fixture()
    bundle.heroAugments['1'] = bundle.heroAugments['1'].filter(([id]) => id !== 'a')
    const candidate = adviceFor(bundle).situationalCandidates[0]
    const html = renderToStaticMarkup(createElement(SpatialCardBadge, {
      meta: bundle.augments.a, ev: candidate, isBest: true, isTrap: false,
      opacityMode: 'glass', densityMode: 'compact'
    }))
    expect(html).toContain('暂无样本')
    expect(html).not.toContain('%')
  })

  it('does not replace a missing global observation with a made-up 50 percent', () => {
    const bundle = fixture()
    bundle.heroAugments = {}
    expect(buildAugmentReverseDetail(bundle, 'a')?.avgWinRate).toBeNull()
  })

  it('caps low-sample high-delta augments below S+ to stay consistent with the 3000-game threshold', () => {
    expect(classifyAugmentVerdict(0.06, 500, 0).verdict).toBe('S')
    expect(classifyAugmentVerdict(0.06, 500, 0).label).toContain('低样本')
    expect(classifyAugmentVerdict(0.06, 5000, 0, true).verdict).toBe('S')
    expect(classifyAugmentVerdict(0.06, 3000, 0, false).verdict).toBe('S+')
  })
})
