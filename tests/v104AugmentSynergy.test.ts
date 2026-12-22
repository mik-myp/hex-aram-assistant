import { describe, expect, it } from 'vitest'
import { AUGMENT_UPGRADE_BASES } from '../src/main/ai/augmentUpgradeCatalog'
import { augmentEffect } from '../src/main/ai/augmentItemRules'
import { itemToAugmentSynergy } from '../src/main/ai/itemToAugmentSynergy'
import { computeLocalTacticalAdvice } from '../src/main/ai/tacticalEngine'
import { scoringBaseline } from '../src/main/ai/scoringBaseline'
import { buildHeroDetailGuide } from '../src/main/data/synergyEngine'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'

describe('v1.0.4 objective augment and item synergy', () => {
  it('uses one seed-verified catalog even when old seed effects disagree', () => {
    const b = readSeedBundle()
    for (const [name, ids] of Object.entries(AUGMENT_UPGRADE_BASES)) {
      b.augments.test = { ...b.augments['1001'], id: 'test', name }
      b.augmentEffects = { ...b.augmentEffects, test: { requiredItems: ['3107'] } }
      const effect = augmentEffect(b, 'test')
      expect(effect.requiredItems ?? effect.anyOfItems).toEqual(ids)
      for (const id of ids) expect(b.items[id]).toBeDefined()
    }
    expect(AUGMENT_UPGRADE_BASES['升级：花晓之剑']).toEqual(['124011'])
  })
  it('highlights actual cooldown items with a capped objective bonus and concise preview', () => {
    const b = readSeedBundle(),
      a = Object.values(b.augments).find((a) => a.name === '尖端发明家')!
    const state = makeGameState({
      myHeroId: '12',
      currentItemIds: ['3084', '2502'],
      candidateAugmentIds: [a.id, '1048']
    })
    const signal = itemToAugmentSynergy(b, state, a)!
    expect(signal.score).toBeGreaterThan(0)
    expect(signal.score).toBeLessThanOrEqual(1.6)
    expect(itemToAugmentSynergy(b, { ...state, currentItemIds: [] }, a)).toBeUndefined()
    const ev = computeLocalTacticalAdvice(b, state, '12').situationalCandidates[0]
    expect(ev.funSignal?.label).toContain('已有触发装')
    expect(ev.adjustmentBuckets!.route).toBeGreaterThan(0)
    expect(ev.actionDirective).toContain('心之钢')
  })
  it('attributes burn equipment to the second augment rather than the first', () => {
    const b = readSeedBundle(),
      byName = (name: string) => Object.values(b.augments).find((a) => a.name === name)!.id
    const state = makeGameState({
      myHeroId: '101',
      pickedAugmentIds: [byName('踢踏舞'), byName('炼狱导管')]
    })
    const rows = computeLocalTacticalAdvice(b, state, '101').dynamicBuildPlan
    const burn = rows.filter(
      (r) => ['6653', '2503'].includes(r.itemId) && r.sourceTag === '海克斯变阵'
    )
    expect(burn.length).toBeGreaterThan(0)
    for (const row of burn) {
      expect(row.reason).toContain('炼狱导管')
      expect(row.reason).not.toContain('踢踏舞')
    }
    const ev = computeLocalTacticalAdvice(
      b,
      { ...state, pickedAugmentIds: [], candidateAugmentIds: [byName('炼狱导管')] },
      '101'
    ).situationalCandidates[0]
    expect(ev.actionDirective).toMatch(/选后补【.+】/)
  })
  it('shrinks rare winning cards toward the hero average when rarity peers have much more exposure', () => {
    const b = readSeedBundle(),
      id = '1048',
      rarity = b.augments[id].rarity
    const peers = Object.values(b.augments)
      .filter((a) => a.rarity === rarity && a.id !== id)
      .slice(0, 6)
    b.heroAugments['12'] = [
      [id, 300, 240, 0],
      ...peers.map((a) => [a.id, 10000, 5000, 0] as [string, number, number, number])
    ]
    b.heroAugmentStages = {}
    const guide = buildHeroDetailGuide(b, '12')!,
      stat = guide.augments.find((a) => a.augmentId === id)!
    const result = scoringBaseline(b, makeGameState(), '12', id, guide, stat)
    expect(result.baseline).toBeLessThan(stat.smoothedWinRate * 100 - 5)
    expect(result.baseline).toBeGreaterThan(guide.hero.smoothedWinRate * 100)
  })
})
