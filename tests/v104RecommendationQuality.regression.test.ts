import { describe, expect, it } from 'vitest'
import { defaultBuildStyle } from '../src/main/ai/buildProfiles'
import { buildItemFeatureIndex } from '../src/main/ai/itemFeatureIndex'
import { selectPrimaryBuildPath } from '../src/main/ai/heroItemPool'
import { computeLocalTacticalAdvice } from '../src/main/ai/tacticalEngine'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'

const seed = readSeedBundle()
export const HERO_MATRIX = [
  ['114', 'AD_CASTER'],
  ['222', 'AD_CRIT'],
  ['51', 'AD_CRIT'],
  ['498', 'AD_CRIT'],
  ['15', 'AD_CRIT'],
  ['238', 'AD_CASTER'],
  ['64', 'AD_CASTER'],
  ['92', 'AD_CASTER'],
  ['91', 'AD_CASTER'],
  ['121', 'AD_CASTER'],
  ['81', 'AD_CASTER'],
  ['16', 'SUPPORT'],
  ['37', 'SUPPORT'],
  ['40', 'SUPPORT'],
  ['875', 'TANK'],
  ['3', 'TANK'],
  ['12', 'TANK'],
  ['35', 'AP']
] as const

describe('v1.0.4 real seed recommendation quality', () => {
  it('never lets massive derived samples replace a measured core path', () => {
    const b = { ...seed, heroBuildPaths: { ...seed.heroBuildPaths } }
    const real = selectPrimaryBuildPath(b, b.heroes['114'], 'AD_CASTER')!
    b.heroBuildPaths['114'] = [
      real,
      { ...real, id: 'huge-derived', games: 99999999, coreItems: ['2517'] }
    ]
    expect(selectPrimaryBuildPath(b, b.heroes['114'], 'AD_CASTER')?.id).toBe(real.id)
  })
  it('accepts genuine 3300g starters and postpones bonus-stat multipliers', () => {
    const index = buildItemFeatureIndex(seed)
    for (const id of ['3074', '3078', '3748'])
      expect(index[id].standaloneStarter).toBeGreaterThan(0)
    for (const id of ['2517', '2501', '3089', '3031']) {
      expect(index[id].multiplierCap).toBeGreaterThanOrEqual(0.85)
      expect(index[id].standaloneStarter).toBe(0)
    }
  })
  it.each(HERO_MATRIX)('%s defaults to %s and has a legal first core', (id, style) => {
    expect(defaultBuildStyle(seed.heroes[id], seed)).toBe(style)
    const path = selectPrimaryBuildPath(seed, seed.heroes[id], style)
    expect(path).toBeDefined()
    expect(path!.id.endsWith('-derived')).toBe(false)
    const plan = computeLocalTacticalAdvice(
      seed,
      makeGameState({ myHeroId: id }),
      id
    ).dynamicBuildPlan
    expect(plan[0]).toBeDefined()
    if (id === '114') expect(plan[0].itemId).toBe('3074')
    if (process.env.HEXBUDDY_REPORT_MATRIX)
      console.log(id, seed.heroes[id].name, style, plan[0].itemId, seed.items[plan[0].itemId].name)
  })
})
