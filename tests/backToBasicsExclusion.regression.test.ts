import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { SeedBundle } from '../src/shared/types'
import {
  canRecommendItem,
  isBackToBasicsPicked,
  isUltimateDependentItem,
  ULTIMATE_DEPENDENT_ITEM_IDS
} from '../src/main/ai/itemConstraints'
import { evaluateSpecialConflicts, isUltDependentAugment } from '../src/main/ai/augmentCombos'
import { computeLocalTacticalAdvice } from '../src/main/ai/tacticalEngine'
import { makeGameState } from './helpers/regressionFixtures'

const bundle = JSON.parse(
  readFileSync(resolve(process.cwd(), 'resources/seed-data/seed-bundle.json'), 'utf8')
) as SeedBundle

describe('Back to Basics (回归基本功) ultimate-dependent exclusions', () => {
  it('identifies all ultimate-dependent items without falsely flagging Ultimate Hydra or regular items', () => {
    for (const id of ['6696', '3118', '3073', '2512', '3050']) {
      expect(ULTIMATE_DEPENDENT_ITEM_IDS.has(id)).toBe(true)
      expect(isUltimateDependentItem(bundle, id)).toBe(true)
    }
    expect(isUltimateDependentItem(bundle, '226668')).toBe(false)
    expect(isUltimateDependentItem(bundle, '3142')).toBe(false)
    expect(isUltimateDependentItem(bundle, '3031')).toBe(false)
    expect(isUltimateDependentItem(bundle, '6653')).toBe(false)
  })

  it('blocks Axiom Arc and all ultimate-dependent items once Back to Basics is picked', () => {
    const state = makeGameState({
      connectionMode: 'live-in-game',
      myHeroId: '238',
      pickedAugmentIds: ['1004'],
      currentItemIds: []
    })
    expect(isBackToBasicsPicked(bundle, state.pickedAugmentIds)).toBe(true)
    for (const id of ['6696', '3118', '3073', '2512', '3050']) {
      expect(canRecommendItem(bundle, state, id)).toBe(false)
    }
    expect(canRecommendItem(bundle, state, '3142')).toBe(true)

    // Real heroes whose standard pool strongly favors Axiom Arc (238 Zed / 555 Pyke) or Malignance (90 Malzahar / 99 Lux)
    for (const heroId of ['238', '555', '90', '99']) {
      const advice = computeLocalTacticalAdvice(
        bundle,
        makeGameState({
          connectionMode: 'live-in-game',
          myHeroId: heroId,
          pickedAugmentIds: ['1004'],
          currentItemIds: [],
          isDead: true
        }),
        heroId
      )
      const recommendedIds = [
        ...advice.route.itemIds,
        ...advice.dynamicBuildPlan.map((step) => step.itemId),
        ...advice.counterItemIds.map((step) => step.itemId),
        ...(advice.immediateNextItem ? [advice.immediateNextItem.itemId] : [])
      ]
      for (const forbidden of ['6696', '3118', '3073', '2512', '3050']) {
        expect(recommendedIds).not.toContain(forbidden)
      }
    }
  })

  it('marks Arcane Axiom and other ultimate augments as hard conflicts when Back to Basics is picked, even with empty desc', () => {
    const backToBasics = bundle.augments['1004']
    const arcaneAxiom = { ...bundle.augments['3118'], desc: '' }
    const ultimateRev = { ...bundle.augments['1088'], desc: '' }
    const expertMarksman = bundle.augments['1113']
    const promQueen = bundle.augments['1421']
    const ultimateHydra = bundle.augments['2141']

    expect(isUltDependentAugment(arcaneAxiom)).toBe(true)
    expect(isUltDependentAugment(ultimateRev)).toBe(true)
    expect(isUltDependentAugment(expertMarksman)).toBe(false)
    expect(isUltDependentAugment(promQueen)).toBe(false)
    expect(isUltDependentAugment(ultimateHydra)).toBe(false)

    const advice = computeLocalTacticalAdvice(
      bundle,
      makeGameState({
        connectionMode: 'live-in-game',
        myHeroId: '238',
        pickedAugmentIds: ['1004'],
        candidateAugmentIds: ['3118', '1088', '1048'],
        isDead: true
      }),
      '238'
    )
    const axiomEval = advice.situationalCandidates.find((c) => c.augmentId === '3118')!
    const revEval = advice.situationalCandidates.find((c) => c.augmentId === '1088')!
    expect(axiomEval.hasConflict).toBe(true)
    expect(axiomEval.verdict).toBe('TRAP')
    expect(axiomEval.isRecommendedPick).toBe(false)
    expect(axiomEval.rerollAction).toBe('reroll')
    expect(axiomEval.comboName).toBeUndefined()
    expect(axiomEval.funSignal).toBeUndefined()
    expect(axiomEval.actionDirective).toContain('冲突别选')
    expect(revEval.hasConflict).toBe(true)
    expect(revEval.isRecommendedPick).toBe(false)

    expect(
      evaluateSpecialConflicts([backToBasics], arcaneAxiom, bundle.heroes['238'], true)
    ).toMatchObject({
      hardConflict: true,
      penaltyPoints: -20
    })
  })

  it('warns when offered Back to Basics after already purchasing Axiom Arc or Malignance', () => {
    const advice = computeLocalTacticalAdvice(
      bundle,
      makeGameState({
        connectionMode: 'live-in-game',
        myHeroId: '238',
        pickedAugmentIds: [],
        currentItemIds: ['6696'],
        candidateAugmentIds: ['1004', '1048', '1019'],
        isDead: true
      }),
      '238'
    )
    const basicsEval = advice.situationalCandidates.find((c) => c.augmentId === '1004')!
    expect(basicsEval.primaryTag).toContain('大招装冲突')
    expect(basicsEval.situationReasons.join(' ')).toContain('公理圆弧')
    expect(basicsEval.routePreview?.itemIds ?? []).not.toContain('6696')
    expect(basicsEval.pivotItem?.itemId).not.toBe('6696')
  })
})
