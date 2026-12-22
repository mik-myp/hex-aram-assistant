import { describe, expect, it } from 'vitest'
import { restoreBoundItemEvidence } from '../src/main/data/boundItemMigration'
import { readSeedBundle } from './helpers/regressionFixtures'

describe('conditional first-item evidence migration', () => {
  it('restores only the missing metadata of exact rows in the same release and cohort', () => {
    const source = readSeedBundle()
    source.heroAugmentItems = {
      '22': { '3081': [['4628', '视界专注', 200, 100, { style: 'AP', styleHolders: 900 }]] }
    }
    const cached = {
      ...source,
      heroAugmentItems: { '22': { '3081': [['4628', '旧名称', 200, 100]] } }
    } as typeof source
    expect(restoreBoundItemEvidence(cached, source).heroAugmentItems['22']['3081'][0]).toEqual([
      '4628',
      '旧名称',
      200,
      100,
      { style: 'AP', styleHolders: 900 }
    ])
    expect(cached.heroAugmentItems['22']['3081'][0]).toHaveLength(4)
  })

  it('never borrows labels across cohorts, snapshots, or mismatching sample counts', () => {
    const source = readSeedBundle()
    source.heroAugmentItems = { '22': { '3081': [['4628', '', 200, 100, { style: 'AP' }]] } }
    const cache = {
      ...source,
      heroAugmentItems: { '22': { '3081': [['4628', '', 300, 150]] } }
    } as typeof source
    expect(restoreBoundItemEvidence(cache, source).heroAugmentItems['22']['3081'][0]).toHaveLength(
      4
    )
    for (const meta of [
      { activeBand: 'high' as const },
      { seq: source.meta.seq + 1 },
      { snapshotAt: 'different' }
    ]) {
      const otherCohort = { ...cache, meta: { ...cache.meta, ...meta } }
      expect(restoreBoundItemEvidence(otherCohort, source)).toBe(otherCohort)
    }
  })
})
