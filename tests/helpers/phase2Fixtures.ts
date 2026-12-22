import type { CnStatsSummary } from '../../src/shared/cnStatsTypes'
import { seedPatch } from './cnStatsFixtures'

export function cnSummary(): CnStatsSummary {
  return {
    schemaVersion: 1,
    patch: seedPatch,
    generatedAt: '2026-12-07T03:00:00.000Z',
    matchesCount: 30,
    playerSamples: 300,
    coveredHeroes: 10,
    qualifiedAugmentStages: 40,
    qualifiedAugmentCombos: 60,
    qualifiedAugmentItems: 120
  }
}
