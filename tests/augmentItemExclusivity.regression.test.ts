import { describe, expect, it } from 'vitest'
import { augmentEffect, pickedItemRequirements } from '../src/main/ai/augmentItemRules'
import {
  canRecommendItem,
  findAugmentRequiredItemConflict,
  isBootQuestAugmentPicked,
  isPureSpellbladePicked
} from '../src/main/ai/itemConstraints'
import { itemToAugmentSynergy } from '../src/main/ai/itemToAugmentSynergy'
import { computeLocalTacticalAdvice } from '../src/main/ai/tacticalEngine'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'

describe('Augment-item mutual exclusions and quest synthesis guards', () => {
  it('lifts immolate exclusivity for Fall of Icathia before synthesis and restores it afterward', () => {
    const bundle = readSeedBundle()
    const effect = augmentEffect(bundle, '1361')
    expect(effect.requiredItems).toEqual(['3068', '6664'])
    expect(effect.combinesInto).toBe('223069')
    expect(effect.allowsExclusiveGroups).toEqual(['immolate'])

    const inProgress = makeGameState({
      connectionMode: 'live-in-game',
      myHeroId: '54',
      pickedAugmentIds: ['1361'],
      currentItemIds: ['3068']
    })
    expect(canRecommendItem(bundle, inProgress, '6664')).toBe(true)
    expect(
      pickedItemRequirements(bundle, ['1361'], new Set(['3068'])).required.map((r) => r.itemId)
    ).toContain('6664')

    const synthesized = makeGameState({
      connectionMode: 'live-in-game',
      myHeroId: '54',
      pickedAugmentIds: ['1361'],
      currentItemIds: ['223069']
    })
    expect(canRecommendItem(bundle, synthesized, '3068')).toBe(false)
    expect(canRecommendItem(bundle, synthesized, '6664')).toBe(false)
    expect(canRecommendItem(bundle, synthesized, '6660')).toBe(false)
    expect(pickedItemRequirements(bundle, ['1361'], new Set(['223069'])).required).toEqual([])
  })

  it('blocks re-recommending consumed quest bases once Wooglet or Ultimate Hydra is owned', () => {
    const bundle = readSeedBundle()
    const withWooglet = makeGameState({
      connectionMode: 'live-in-game',
      myHeroId: '99',
      pickedAugmentIds: ['1156'],
      currentItemIds: ['228002']
    })
    expect(canRecommendItem(bundle, withWooglet, '3089')).toBe(false)
    expect(canRecommendItem(bundle, withWooglet, '3157')).toBe(false)
    expect(canRecommendItem(bundle, withWooglet, '2420')).toBe(false)
    expect(
      pickedItemRequirements(bundle, ['1318'], new Set(['228002'])).required.map((r) => r.itemId)
    ).not.toContain('3157')
    expect(itemToAugmentSynergy(bundle, withWooglet, bundle.augments['1318'])?.itemIds).toContain(
      '228002'
    )
    expect(findAugmentRequiredItemConflict(bundle, withWooglet, '1318')).toBeNull()

    const withUltimateHydra = makeGameState({
      connectionMode: 'live-in-game',
      myHeroId: '122',
      pickedAugmentIds: ['2141'],
      currentItemIds: ['226668']
    })
    for (const hydraBase of ['3077', '3074', '3748', '6631', '6698']) {
      expect(canRecommendItem(bundle, withUltimateHydra, hydraBase), hydraBase).toBe(false)
    }
  })

  it('suppresses shop boot recommendations once King of Boots (1343) is picked', () => {
    const bundle = readSeedBundle()
    const state = makeGameState({
      connectionMode: 'live-in-game',
      myHeroId: '222',
      pickedAugmentIds: ['1343'],
      currentItemIds: []
    })
    expect(isBootQuestAugmentPicked(bundle, state.pickedAugmentIds)).toBe(true)
    for (const bootId of ['3006', '3020', '3047', '3111', '3158', '3009']) {
      expect(canRecommendItem(bundle, state, bootId), bootId).toBe(false)
    }
    const advice = computeLocalTacticalAdvice(bundle, state, '222')
    expect(advice.recommendedShoe).toBeNull()
  })

  it('flags Upgrade Ravenous Hydra when a mutually exclusive Hydra item is already owned', () => {
    const bundle = readSeedBundle()
    const owningTitanic = makeGameState({
      connectionMode: 'live-in-game',
      myHeroId: '122',
      currentItemIds: ['3748'],
      candidateAugmentIds: ['2140', '1048', '1019'],
      isDead: true
    })
    expect(findAugmentRequiredItemConflict(bundle, owningTitanic, '2140')).toMatchObject({
      requiredItemId: '3074',
      ownedItemId: '3748'
    })
    const advice = computeLocalTacticalAdvice(bundle, owningTitanic, '122')
    const hydraUpgrade = advice.situationalCandidates.find((c) => c.augmentId === '2140')!
    expect(hydraUpgrade.primaryTag).toContain('已有装备互斥')
    expect(hydraUpgrade.adjustmentBuckets?.conflict).toBe(-6)
    expect(hydraUpgrade.actionDirective).toContain('慎选')
    expect(hydraUpgrade.actionDirective).not.toContain('直奔')

    // Ultimate Hydra quest lifts hydra exclusivity until synthesized.
    expect(
      findAugmentRequiredItemConflict(
        bundle,
        { ...owningTitanic, pickedAugmentIds: ['2141'] },
        '2140'
      )
    ).toBeNull()
    expect(
      findAugmentRequiredItemConflict(
        bundle,
        { ...owningTitanic, pickedAugmentIds: ['2141'], currentItemIds: ['226668'] },
        '2140'
      )
    ).toMatchObject({ requiredItemId: '3074', ownedItemId: '226668' })
  })

  it('warns on Draw Your Sword (1134) when Runaan Hurricane (3085) is already owned', () => {
    const bundle = readSeedBundle()
    const state = makeGameState({
      connectionMode: 'live-in-game',
      myHeroId: '222',
      currentItemIds: ['3085'],
      candidateAugmentIds: ['1134', '1048', '1019'],
      isDead: true
    })
    const advice = computeLocalTacticalAdvice(bundle, state, '222')
    const drawSword = advice.situationalCandidates.find((c) => c.augmentId === '1134')!
    expect(drawSword.primaryTag).toContain('远程装冲突')
    expect(drawSword.adjustmentBuckets?.conflict).toBe(-6)
    expect(drawSword.situationReasons.join(' ')).toContain('卢安娜的飓风')
    expect(drawSword.actionDirective).toContain('慎选')
  })

  it('enforces Pure Spellblade (2018) and Big Spender (3018) attack-speed exclusions bidirectionally', () => {
    const bundle = readSeedBundle()
    const pickedSpellblade = makeGameState({
      connectionMode: 'live-in-game',
      myHeroId: '22',
      pickedAugmentIds: ['2018'],
      currentItemIds: []
    })
    expect(isPureSpellbladePicked(bundle, pickedSpellblade.pickedAugmentIds)).toBe(true)
    for (const blocked of ['3006', '3124', '3085', '3046', '3094']) {
      expect(canRecommendItem(bundle, pickedSpellblade, blocked), blocked).toBe(false)
    }
    const spellbladeAdvice = computeLocalTacticalAdvice(bundle, pickedSpellblade, '22')
    expect(spellbladeAdvice.route.style).not.toBe('AD_ONHIT')
    expect(spellbladeAdvice.recommendedShoe?.itemId).not.toBe('3006')

    const owningAsCore = makeGameState({
      connectionMode: 'live-in-game',
      myHeroId: '96',
      currentItemIds: ['3124', '3091'],
      candidateAugmentIds: ['2018', '3018', '1048'],
      isDead: true
    })
    const reverseAdvice = computeLocalTacticalAdvice(bundle, owningAsCore, '96')
    const pureEval = reverseAdvice.situationalCandidates.find((c) => c.augmentId === '2018')!
    const bigSpenderEval = reverseAdvice.situationalCandidates.find((c) => c.augmentId === '3018')!
    expect(pureEval.primaryTag).toContain('攻速装冲突')
    expect(pureEval.adjustmentBuckets?.conflict).toBe(-6)
    expect(pureEval.actionDirective).toContain('慎选')
    expect(bigSpenderEval.primaryTag).toContain('特效装冲突')
    expect(bigSpenderEval.adjustmentBuckets?.conflict).toBe(-5)
    expect(bigSpenderEval.actionDirective).toContain('慎选')

    const pickedBigSpender = makeGameState({
      connectionMode: 'live-in-game',
      myHeroId: '202',
      pickedAugmentIds: ['3018']
    })
    expect(canRecommendItem(bundle, pickedBigSpender, '3124')).toBe(false)
  })

  it('picks hero-observed or style-matched Sheen for Upgrade Sheen and never pairs mutually exclusive items in directives', () => {
    const bundle = readSeedBundle()
    const xinAdvice = computeLocalTacticalAdvice(
      bundle,
      makeGameState({
        connectionMode: 'live-in-game',
        myHeroId: '5',
        candidateAugmentIds: ['1996', '1048', '1019'],
        isDead: true
      }),
      '5'
    )
    const xinSheen = xinAdvice.situationalCandidates.find((c) => c.augmentId === '1996')!
    expect(xinSheen.actionDirective).not.toContain('黄昏与黎明+三相之力')
    expect(xinSheen.actionDirective).toContain('黄昏与黎明')

    const camilleAdvice = computeLocalTacticalAdvice(
      bundle,
      makeGameState({
        connectionMode: 'live-in-game',
        myHeroId: '164',
        candidateAugmentIds: ['1996', '1048', '1019'],
        isDead: true
      }),
      '164'
    )
    const sheenEval = camilleAdvice.situationalCandidates.find((c) => c.augmentId === '1996')!
    expect(sheenEval.actionDirective).not.toContain('黄昏与黎明+三相之力')
    expect(sheenEval.actionDirective).toContain('三相之力')
    expect(
      pickedItemRequirements(bundle, ['1996'], new Set(), 0.5, 'AD_ONHIT', '5').required[0]?.itemId
    ).toBe('2510')
    expect(
      pickedItemRequirements(bundle, ['1996'], new Set(), 0.5, 'AD_CASTER', '164').required[0]
        ?.itemId
    ).toBe('3078')
    expect(
      pickedItemRequirements(bundle, ['1996'], new Set(), 0.5, 'AD_CRIT', '41').required[0]?.itemId
    ).toBe('3508')
    expect(pickedItemRequirements(bundle, ['1996'], new Set(), 0.5, 'AP').required[0]?.itemId).toBe(
      '3100'
    )
    expect(
      pickedItemRequirements(bundle, ['1996'], new Set(), 0.5, 'TANK').required[0]?.itemId
    ).toBe('6662')
    expect(
      canRecommendItem(
        bundle,
        makeGameState({ myHeroId: '238', pickedAugmentIds: ['3063'] }),
        '3083'
      )
    ).toBe(false)
  })
})
