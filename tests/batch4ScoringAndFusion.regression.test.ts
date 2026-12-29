import { describe, expect, it, vi } from 'vitest'
import { evaluateSituationalAugments } from '../src/main/ai/augmentScoring'
import { buildAugmentActionDirective } from '../src/main/ai/augmentActionDirective'
import { analyzeMatchContext } from '../src/main/ai/matchContext'
import { evaluateRerollAdvice } from '../src/main/ai/rerollAdvisor'
import { mergeCnOverlayIntoBundle } from '../src/main/data/cnOverlayFusion'
import { buildHeroDetailGuide } from '../src/main/data/synergyEngine'
import { applyTrackedPick } from '../src/main/game/augmentPickTracker'
import type { CnStatsOverlay } from '../src/shared/cnStatsTypes'
import type { SituationalAugmentEval } from '../src/shared/types'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'

const bundle = readSeedBundle()

const telemetryMocks = vi.hoisted(() => ({
  recordRank: vi.fn(),
  runtime: {} as typeof import('../src/main/state/runtimeStore').runtime,
  getBundle: vi.fn()
}))

vi.mock('../src/main/telemetry/usageTelemetry', () => ({
  recordUsageAugmentPickRank: telemetryMocks.recordRank,
  recordUsageHud: vi.fn()
}))
vi.mock('../src/main/state/runtimeStore', () => ({
  runtime: telemetryMocks.runtime,
  syncService: { getBundle: telemetryMocks.getBundle },
  broadcastGameState: vi.fn()
}))

import { recordLiveAugmentPickRank } from '../src/main/game/liveAugmentActions'

describe('Batch 4 high-value GPT audit fixes', () => {
  it('preserves manually selected archetype in post-pick route preview (AP Ashe stays AP)', () => {
    const guide = buildHeroDetailGuide(bundle, '22')!
    const apArchetype = guide.archetypes.find((arch) =>
      arch.recommendedItems.some((id) => ['3118', '4645', '3089', '6653'].includes(id))
    )
    expect(apArchetype).toBeDefined()

    const state = makeGameState({
      connectionMode: 'live-in-game',
      myHeroId: '22',
      currentLevel: 3,
      selectedArchetypeId: apArchetype!.id
    })
    const ctx = analyzeMatchContext(bundle, state, '22')
    const evals = evaluateSituationalAugments(
      bundle,
      state,
      '22',
      ctx.threatRadar,
      ['3081', '1048', '1006'],
      guide,
      ctx
    )
    const fateWeapon = evals.find((ev) => ev.augmentId === '3081')
    expect(fateWeapon?.routePreview?.style).toBe('AP')
  })

  it('orders candidates by recommendation rank (not slot order) when recording pick-rank telemetry', () => {
    telemetryMocks.recordRank.mockClear()
    telemetryMocks.getBundle.mockReturnValue(bundle)
    const state = makeGameState({
      connectionMode: 'live-in-game',
      myHeroId: '99',
      currentLevel: 7
    })
    const candidates = ['1001', '1006', '1048']
    const ctx = analyzeMatchContext(bundle, state, '99')
    const raw = evaluateSituationalAugments(bundle, state, '99', ctx.threatRadar, candidates)
    const expectedTop = [...raw].sort(
      (a, b) =>
        Number(b.isRecommendedPick) - Number(a.isRecommendedPick) || b.rankingScore - a.rankingScore
    )[0]

    recordLiveAugmentPickRank(state, expectedTop.augmentId, candidates)
    expect(telemetryMocks.recordRank).toHaveBeenCalledOnce()
    const [pickedId, orderedIds] = telemetryMocks.recordRank.mock.calls[0] as [string, string[]]
    expect(pickedId).toBe(expectedTop.augmentId)
    expect(orderedIds[0]).toBe(expectedTop.augmentId)
  })

  it('never suggests taking and rerolling the same augment in reroll summary', () => {
    const lowCandidate: SituationalAugmentEval = {
      augmentId: '1001',
      excluded: false,
      lowSampleRelative: false,
      isRecommendedPick: false,
      referenceOnly: false,
      hasConflict: false,
      statistics: {
        games: 400,
        wins: 190,
        observedWinRate: 0.475,
        smoothedWinRate: 0.475,
        deltaFromHero: -0.02,
        lowSample: false
      },
      baselineScore: 44,
      rankingScore: 44,
      ruleAdjustment: 0,
      verdict: 'B',
      verdictLabel: 'B',
      primaryTag: 'B',
      situationReasons: []
    }
    const neutralCandidate: SituationalAugmentEval = {
      ...lowCandidate,
      augmentId: '1006',
      baselineScore: 43,
      rankingScore: 43
    }
    const conflictCandidate: SituationalAugmentEval = {
      ...lowCandidate,
      augmentId: '1048',
      hasConflict: true,
      baselineScore: 55,
      rankingScore: 55
    }
    const refs = ['1002', '1003', '1004', '1005'].map((augmentId) => ({
      ...lowCandidate,
      augmentId,
      baselineScore: 52,
      rankingScore: 52
    }))
    const { rerollAdvice } = evaluateRerollAdvice(
      bundle,
      [],
      [lowCandidate, neutralCandidate, conflictCandidate],
      refs
    )
    expect(rerollAdvice).toBeDefined()
    if (!rerollAdvice!.shouldReroll) {
      expect(rerollAdvice!.suggestedRerollIds).not.toContain('1001')
    }
    const name1001 = bundle.augments['1001'].name
    expect(rerollAdvice!.summary).not.toBe(`可拿【${name1001}】，有刷新可先刷掉【${name1001}】`)
  })

  it('distinguishes ally healing reasons from enemy anti-heal directives', () => {
    const state = makeGameState({ myHeroId: '16', currentLevel: 7 })
    const ctx = analyzeMatchContext(bundle, state, '16')
    const baseEval: SituationalAugmentEval = {
      augmentId: '1006',
      excluded: false,
      lowSampleRelative: false,
      isRecommendedPick: false,
      referenceOnly: false,
      hasConflict: false,
      statistics: null,
      baselineScore: 50,
      rankingScore: 50,
      ruleAdjustment: 0,
      verdict: 'A',
      verdictLabel: 'A',
      primaryTag: 'A',
      situationReasons: ['增强队友治疗与续航']
    }
    const allyDirective = buildAugmentActionDirective(bundle, baseEval, ctx, null, state)
    expect(allyDirective).not.toContain('针对敌方强回复')
    expect(allyDirective).toContain('续航治疗')

    const enemyDirective = buildAugmentActionDirective(
      bundle,
      { ...baseEval, situationReasons: ['敌方治疗回复偏高，补充重伤'] },
      ctx,
      null,
      state
    )
    expect(enemyDirective).toContain('针对敌方强回复')
  })

  it('enforces single pick per round when delayed API verification supersedes an auto-inferred pick', () => {
    const initial = makeGameState({ myHeroId: '99', currentLevel: 7 })
    const afterClick = applyTrackedPick(initial, {
      augmentId: '1048',
      milestone: 7,
      roundId: 'offer-7',
      offerId: 'offer-7',
      candidateIds: ['1048', '1006', '1001'],
      source: 'auto-inferred',
      confidence: 0.86,
      evidence: '点击推断',
      pickedAt: 10_000
    })
    expect(afterClick.pickedAugmentIds).toEqual(['1048'])

    const afterApi = applyTrackedPick(afterClick, {
      augmentId: '1006',
      milestone: 7,
      roundId: 'offer-7',
      offerId: 'offer-7',
      candidateIds: ['1048', '1006', '1001'],
      source: 'api-verified',
      confidence: 0.89,
      evidence: 'Live Client 暴击差分',
      pickedAt: 10_400
    })
    expect(afterApi.pickedAugmentIds).toEqual(['1006'])
    expect(afterApi.pickedAugments).toHaveLength(1)
    expect(afterApi.pickedAugments?.[0].source).toBe('api-verified')
  })

  it('keeps real raw-sample lowSample flag and preserves style-specific CN boots during overlay fusion', () => {
    const base = readSeedBundle()
    base.heroAugments['22'] = [['1048', 2974, 1600, 1]]
    const overlay: CnStatsOverlay = {
      schemaVersion: 1,
      patch: base.meta.patch,
      generatedAt: '2026-12-28T00:00:00Z',
      matchesCount: 5000,
      playerSamples: 50000,
      heroes: { '22': [500, 260] },
      heroAugments: { '22': [['1048', 15, 9]] },
      heroAugmentStages: {},
      heroAugmentCombos: {},
      heroAugmentItems: {},
      heroBoots: { '22': [['3006', 200, 108]] },
      heroItems: {},
      heroSpells: {},
      coreBuilds: {},
      heroStyleBuilds: {
        '22': {
          AP: {
            games: 120,
            wins: 62,
            boots: [['3020', 80, 44]],
            items: [['3118', 90, 50]],
            coreBuilds: []
          }
        }
      }
    }

    const fused = mergeCnOverlayIntoBundle(base, overlay)
    const row = fused.heroAugments['22'].find(([id]) => id === '1048')
    expect(row).toBeDefined()
    // Raw games = 2974 + 15 = 2989 (< 3000) -> lowSample flag must remain 1 despite weighted 3004!
    expect(row![3]).toBe(1)

    const apPaths = (fused.heroBuildPaths?.['22'] ?? []).filter(
      (path) => !path.id.endsWith('-derived') && path.style === 'AP'
    )
    expect(apPaths.length).toBeGreaterThan(0)
    expect(apPaths.every((path) => path.boots.includes('3020'))).toBe(true)
  })
})
