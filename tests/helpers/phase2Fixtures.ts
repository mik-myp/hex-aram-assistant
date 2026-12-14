import type { LocalMatchHistoryRecord } from '../../src/shared/types'
import type { CnStatsSummary } from '../../src/shared/cnStatsTypes'
import { readSeedBundle } from './regressionFixtures'
import { seedPatch } from './cnStatsFixtures'

export function fullRecapRecord(): LocalMatchHistoryRecord {
  const bundle = readSeedBundle()
  const ids = ['炼狱导管', '尤里卡'].map(name => Object.values(bundle.augments).find(a => a.name === name)!.id)
  return { id: 'phase2-full', endedAt: '2026-12-07T03:00:00.000Z', durationSec: 1320,
    heroId: '63', finalLevel: 18, pickedAugmentIds: ids, finalItemIds: ['6653', '3089', '3135', '3020', '3116', '3157'],
    kills: 12, deaths: 6, assists: 24, result: 'win', patch: seedPatch, buildStyle: 'AP', routeTitle: '持续灼烧',
    enemyHeroIds: ['16', '50', '12', '54', '22'], allyHeroIds: ['63', '1', '22', '54', '12'],
    enemyApRatio: 0.7, enemyTankCount: 2, enemyHealThreat: 2, enemyShieldThreat: 1,
    allyHasAntiHeal: false, goldenComboNames: ['炼狱无限火链'] }
}
export function legacyRecapRecord(): LocalMatchHistoryRecord {
  return { id: 'phase2-legacy', endedAt: '2026-11-01T01:00:00.000Z', durationSec: 780,
    heroId: '22', finalLevel: 15, pickedAugmentIds: [], finalItemIds: ['3031', '3006'] }
}
export function cnSummary(): CnStatsSummary {
  return { schemaVersion: 1, patch: seedPatch, generatedAt: '2026-12-07T03:00:00.000Z',
    matchesCount: 30, playerSamples: 300, coveredHeroes: 10,
    qualifiedAugmentStages: 40, qualifiedAugmentCombos: 60, qualifiedAugmentItems: 120 }
}
