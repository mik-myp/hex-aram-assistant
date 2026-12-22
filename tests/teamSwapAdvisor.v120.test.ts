import { describe, expect, it } from 'vitest'
import type { SeedBundle } from '../src/shared/types'
import { adviseTeamSwap } from '../src/main/ai/teamSwapAdvisor'
import { buildChampSelectBrief } from '../src/main/ai/champSelectBrief'
import { analyzeMatchContext } from '../src/main/ai/matchContext'
import { computeLocalTacticalAdvice } from '../src/main/ai/tacticalEngine'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'

const seed = readSeedBundle()
const roster = (allyHeroIds: string[], benchHeroIds: string[] = []) => ({
  allyHeroIds,
  benchHeroIds
})
function catalog(rates: Record<string, number> = {}): SeedBundle {
  const heroes = Object.fromEntries(
    Object.entries(seed.heroes).map(([id, hero]) => [
      id,
      { ...hero, games: 1000, smoothedWinRate: rates[id] ?? 0.5 }
    ])
  )
  return { ...seed, heroes }
}
const balancedIds = ['12', '22', '99', '51', '63']

describe('Phase 5 one-sentence team swap callouts', () => {
  it('prioritizes frontline over unbalanced damage and returns at most two eligible bench heroes', () => {
    const bundle = catalog({ '32': 0.58, '111': 0.57, '54': 0.56, '63': 0.65 })
    const result = adviseTeamSwap(
      bundle,
      roster(['22', '51', '81', '202', '67'], ['111', '32', '54', '63', '22', '32'])
    )!
    expect(result).toEqual({
      kind: 'frontline',
      headline: '缺前排开团：替补席【阿木木 / 诺提勒斯】优先换',
      candidateHeroIds: ['32', '111']
    })
  })

  it.each<[string[], string[], string, string[]]>([
    [['12', '22', '51', '202', '67'], ['63', '101'], '物理', ['63', '101']],
    [['12', '99', '63', '101', '45'], ['22', '51'], '法伤', ['22', '51']],
    [['12', '22', '51', '67'], ['63'], '物理', ['63']],
    [['12', '99', '63', '45'], ['22'], '法伤', ['22']]
  ])('fills 4+ or 3+ with no opposite damage: %s', (allies, bench, bias, ids) => {
    const bundle = catalog({ [ids[0]]: 0.57, ...(ids[1] ? { [ids[1]]: 0.56 } : {}) })
    const result = adviseTeamSwap(bundle, roster(allies, bench))!
    expect(result.kind).toBe('damage-balance')
    expect(result.headline).toContain(`全队偏${bias}`)
    expect(result.candidateHeroIds).toEqual(ids)
  })

  it('suggests only a sample-qualified >=3.5 percentage point upgrade preserving team composition', () => {
    const bundle = catalog({ '22': 0.49, '101': 0.525, '45': 0.6 })
    bundle.heroes['45'] = { ...bundle.heroes['45'], games: 499 }
    bundle.heroes['101'] = { ...bundle.heroes['101'], games: 500 }
    const result = adviseTeamSwap(bundle, roster(balancedIds, ['101', '45']))!
    expect(result).toMatchObject({ kind: 'power-upgrade', candidateHeroIds: ['101'] })
    expect(result.headline).toContain('泽拉斯')
    bundle.heroes['101'] = { ...bundle.heroes['101'], smoothedWinRate: 0.5249 }
    expect(adviseTeamSwap(bundle, roster(balancedIds, ['101']))?.kind).toBe('balanced')
  })

  it('does not recommend replacing the sole AP or the sole frontline with a high-rate carry', () => {
    const bundle = catalog({ '99': 0.45, '12': 0.46, '51': 0.52 })
    expect(adviseTeamSwap(bundle, roster(['12', '22', '99'], ['51']))?.kind).toBe('balanced')
  })

  it('calls a balanced composition ready when the bench is empty or the gap is small', () => {
    const bundle = catalog({ '101': 0.52 })
    for (const bench of [[], ['101']]) {
      expect(adviseTeamSwap(bundle, roster(balancedIds, bench))).toEqual({
        kind: 'balanced',
        headline: '阵容均衡（AD/AP/坦齐全），当前组合可直接开打',
        candidateHeroIds: []
      })
    }
  })

  it('retains an honest structural warning if no suitable bench replacement is available', () => {
    expect(adviseTeamSwap(catalog(), roster(['22', '99'], ['63']))).toMatchObject({
      kind: 'frontline',
      candidateHeroIds: []
    })
    expect(adviseTeamSwap(catalog(), roster(['12', '22', '51', '67'], []))).toMatchObject({
      kind: 'damage-balance',
      candidateHeroIds: []
    })
  })

  it('requires engage candidates when a tank exists but no engage frontline is selected', () => {
    const bundle = catalog({ '36': 0.8, '32': 0.55 })
    bundle.heroCombatProfiles = {
      ...bundle.heroCombatProfiles,
      '36': { ...bundle.heroCombatProfiles!['36'], hasHardCc: false }
    }
    expect(adviseTeamSwap(bundle, roster(['36', '22', '99'], ['36', '32']))).toMatchObject({
      kind: 'frontline',
      candidateHeroIds: ['32']
    })
  })

  it('sorts ties deterministically by samples then ID, excludes selected and duplicate/unknown IDs', () => {
    const bundle = catalog({ '12': 0.99, '111': 0.55, '32': 0.55, '54': 0.55 })
    bundle.heroes['54'] = { ...bundle.heroes['54'], games: 1500 }
    const result = adviseTeamSwap(
      bundle,
      roster(balancedIds, ['12', '54', '111', '32', '32', 'missing'])
    )!
    expect(result.candidateHeroIds).toEqual(['54', '111'])
    expect(adviseTeamSwap(bundle, roster(balancedIds, ['32', '111', '54', '12']))).toEqual(result)
  })

  it('omits output for single-player or empty/unavailable catalogs and ignores invalid statistics', () => {
    expect(adviseTeamSwap(seed, roster(['22'], ['32']))).toBeUndefined()
    expect(adviseTeamSwap({ ...seed, heroes: {} }, roster(['22', '99'], ['32']))).toBeUndefined()
    expect(adviseTeamSwap(seed, roster(['22', 'missing'], ['32']))).toBeUndefined()
    const bundle = catalog({ '32': Number.NaN, '111': 1.1 })
    expect(adviseTeamSwap(bundle, roster(['22', '99'], ['32', '111']))?.candidateHeroIds).toEqual(
      []
    )
    bundle.heroes['22'] = { ...bundle.heroes['22'], games: 10 }
    expect(adviseTeamSwap(bundle, roster(balancedIds, ['101']))?.kind).toBe('balanced')
  })

  it('integrates into the brief and tactical engine only during supported champion selection', () => {
    const state = makeGameState({
      connectionMode: 'lcu-champ-select',
      myHeroId: '22',
      ...roster(['22', '99'], ['32', '111'])
    })
    const ctx = analyzeMatchContext(seed, state, '22')
    expect(buildChampSelectBrief(seed, null, ctx, state)?.teamCallout).toEqual(
      adviseTeamSwap(seed, state)
    )
    expect(buildChampSelectBrief(seed, null, ctx)?.teamCallout).toBeUndefined()
    expect(computeLocalTacticalAdvice(seed, state, '22').champSelectBrief?.teamCallout?.kind).toBe(
      'frontline'
    )
    expect(
      computeLocalTacticalAdvice(seed, { ...state, connectionMode: 'live-in-game' }, '22')
        .champSelectBrief?.teamCallout
    ).toBeUndefined()
  })

  it('records four actual seed-catalog callouts for acceptance, without synthetic win-rate inputs', () => {
    const examples = {
      frontline: adviseTeamSwap(seed, roster(['22', '99', '81', '63', '67'], ['32', '111'])),
      damageBalance: adviseTeamSwap(seed, roster(['12', '22', '51', '202', '67'], ['63', '101'])),
      powerUpgrade: adviseTeamSwap(seed, roster(balancedIds, ['45', '101', '34', '50'])),
      balanced: adviseTeamSwap(seed, roster(balancedIds))
    }
    expect(examples.frontline?.kind).toBe('frontline')
    expect(examples.damageBalance?.kind).toBe('damage-balance')
    expect(examples.powerUpgrade?.kind).toBe('power-upgrade')
    expect(examples.balanced?.kind).toBe('balanced')
    if (process.env.HEXBUDDY_V120_EVIDENCE === '1')
      console.info('V120_TEAM', JSON.stringify(examples))
  })
})
