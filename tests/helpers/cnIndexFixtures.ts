import type { CnStatsIndex } from '../../src/shared/cnStatsTypes'
export function cnIndex(current = 4, previous = 136): CnStatsIndex {
  const generatedAt = '2026-12-11T04:00:00.000Z'
  return {
    schemaVersion: 1,
    generatedAt,
    activePatch: current >= 30 ? '16.24' : '16.23',
    latestPatch: '16.24',
    totalMatchesCount: current + previous,
    patches: [
      ['16.24', current],
      ['16.23', previous]
    ].map(([patch, count]) => ({
      patch: String(patch),
      matchesCount: Number(count),
      playerSamples: Number(count) * 10,
      generatedAt,
      coveredHeroes: 0,
      qualifiedAugmentStages: 0,
      qualifiedAugmentCombos: 0,
      qualifiedAugmentItems: 0
    }))
  }
}
