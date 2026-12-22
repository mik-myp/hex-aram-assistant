import { describe, expect, it } from 'vitest'
import { analyzeMatchContext } from '../src/main/ai/matchContext'
import { evaluateSpecialConflicts } from '../src/main/ai/augmentCombos'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'

describe('BUG-006 resource classification', () => {
  it.each([
    ['222', false],
    ['86', true]
  ] as const)(
    'applies mana conflicts according to the actual resource of hero %s',
    (heroId, isManaless) => {
      const bundle = readSeedBundle()
      const ctx = analyzeMatchContext(bundle, makeGameState({ myHeroId: heroId }), heroId)
      const manaAugment = { ...bundle.augments['1001'], name: '法力补给', desc: '提高法力回复' }
      const conflict = evaluateSpecialConflicts(
        [],
        manaAugment,
        bundle.heroes[heroId],
        ctx.isManalessHero
      )
      expect(ctx.isManalessHero).toBe(isManaless)
      if (isManaless) expect(conflict?.penaltyPoints).toBe(-5)
      else expect(conflict).toBeNull()
    }
  )
})
