import { describe, expect, it } from 'vitest'
import { computeFountainRationale } from '../src/main/ai/fountainRationale'
import { analyzeMatchContext } from '../src/main/ai/matchContext'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'
import type {
  DynamicBuildStep,
  EnemyPlayerLiveInfo,
  FountainRationale,
  SeedBundle
} from '../src/shared/types'
import type { ScoredItem } from '../src/main/ai/dynamicItemScorer'

const bundle = readSeedBundle()
const step = (
  sourceTag: DynamicBuildStep['sourceTag'],
  itemId = '3089',
  owned = false
): DynamicBuildStep => ({
  itemId,
  sourceTag,
  owned,
  affordableNow: false,
  goldRemaining: 1000,
  reason: '真实机制或局势依据'
})
function setup(seed: SeedBundle = bundle) {
  const state = makeGameState({ connectionMode: 'live-in-game', myHeroId: '99' })
  const context = analyzeMatchContext(seed, state, '99')
  return {
    state,
    context,
    run: (
      plan: DynamicBuildStep[],
      scored: ScoredItem[] = [],
      required: { itemId: string; reason: string }[] = [],
      transition?: string
    ) => computeFountainRationale(seed, state, context, plan, scored, required, transition)
  }
}
function assertRationale(
  result: FountainRationale | null,
  kind: FountainRationale['kind'],
  text: string
) {
  expect(result).toMatchObject({ kind, text: expect.stringContaining(text) })
  expect(result!.text.length).toBeGreaterThanOrEqual(10)
  expect(result!.text.length).toBeLessThanOrEqual(28)
  expect(result!.detail).toBeTruthy()
}

describe('v1.0.6 one-sentence fountain arbitration', () => {
  const enemy = (heroId: string, itemIds: string[] = []): EnemyPlayerLiveInfo => ({
    heroId,
    itemIds,
    kills: 0,
    deaths: 0,
    assists: 0,
    isFedBoss: false
  })

  it('names up to two healing threats and prioritizes healing equipment', () => {
    const view = setup()
    view.context.threatRadar.enemyHealThreat = 3
    view.state.enemyPlayers = [enemy('19'), enemy('16', ['6617', '3504']), enemy('266', ['3065'])]
    const result = view.run([step('重伤克制', '3033')])
    assertRationale(result, 'counter', '针对索拉卡/亚托克斯回血，优先补重伤')
    expect(result!.text).not.toContain(bundle.heroes['19'].name)
  })

  it('names shield threats from live enemies and ignores unrelated profiles', () => {
    const view = setup()
    view.context.threatRadar.enemyShieldThreat = 2
    view.state.enemyPlayers = [enemy('99'), enemy('43'), enemy('117')]
    assertRationale(
      view.run([step('团队补位', '6695')]),
      'counter',
      '针对卡尔玛/璐璐护盾，优先补巨蛇'
    )
  })

  it('names the front line with the strongest health and resistance investment', () => {
    const view = setup()
    view.context.threatRadar.enemyTankCount = 2
    view.state.enemyPlayers = [
      enemy('99'),
      enemy('14', ['3084', '3065', '2502']),
      enemy('516', ['3084'])
    ]
    assertRationale(
      view.run([step('打坦穿透', '3135')]),
      'counter',
      '针对赛恩/奥恩前排，优先补穿透'
    )
  })

  it('keeps a resolved single-character front-line name in a concise rationale', () => {
    const view = setup()
    view.context.threatRadar.enemyTankCount = 2
    view.state.enemyPlayers = [enemy('98'), enemy('unknown')]
    assertRationale(view.run([step('打坦穿透', '3135')]), 'counter', '针对慎前排，优先补穿透')
  })

  it('prioritizes defensive investment over a fed mage with incidental armor', () => {
    const view = setup()
    view.context.threatRadar.enemyTankCount = 2
    view.state.enemyPlayers = [
      { ...enemy('99', ['3157', '3089', '4645', '6653', '3135', '3020']), kills: 10 },
      enemy('14', ['3084', '3065', '2502']),
      enemy('516', ['3084', '3065'])
    ]
    assertRationale(
      view.run([step('打坦穿透', '3135')]),
      'counter',
      '针对赛恩/奥恩前排，优先补穿透'
    )
  })

  it('deduplicates names, skips unknown heroes, and uses one resolved threat', () => {
    const view = setup()
    view.context.threatRadar.enemyHealThreat = 3
    view.state.enemyPlayers = [enemy('unknown'), enemy('16'), enemy('16')]
    assertRationale(view.run([step('重伤克制', '3033')]), 'counter', '针对索拉卡回血，优先补重伤')
  })

  it('recognizes healing flags supplied by the current combat-profile bundle', () => {
    const seed = {
      ...bundle,
      heroCombatProfiles: {
        ...bundle.heroCombatProfiles,
        '99': { ...bundle.heroCombatProfiles!['99'], isHeavyHealer: true }
      }
    }
    const view = setup(seed)
    view.context.threatRadar.enemyHealThreat = 2
    view.state.enemyPlayers = [enemy('99')]
    assertRationale(view.run([step('重伤克制', '3033')]), 'counter', '针对拉克丝回血，优先补重伤')
  })

  it.each([
    ['重伤克制', '3033', 'enemyHealThreat', '3强回复无重伤'],
    ['团队补位', '6695', 'enemyShieldThreat', '3护盾无破盾'],
    ['打坦穿透', '3135', 'enemyTankCount', '3前排较肉']
  ] as const)(
    'keeps count-based %s wording when no matching name can be resolved',
    (sourceTag, itemId, field, text) => {
      const view = setup()
      view.context.threatRadar[field] = 3
      view.state.enemyPlayers = [enemy('unknown'), enemy('99')]
      assertRationale(view.run([step(sourceTag, itemId)]), 'counter', text)
    }
  )

  it('prioritizes the fed physical threat over both healing and augments', () => {
    const view = setup()
    view.context.fedBoss = {
      heroId: '238',
      kills: 9,
      deaths: 1,
      assists: 0,
      itemIds: [],
      isFedBoss: true
    }
    view.context.threatRadar.enemyHealThreat = 3
    view.state.pickedAugmentIds = ['1156']
    assertRationale(
      view.run([step('专治大爹', '3143'), step('重伤克制', '3033')]),
      'counter',
      '防9杀劫'
    )
  })

  it('requires uncovered healing and an early counter item or explicit transition', () => {
    const view = setup()
    view.context.threatRadar.enemyHealThreat = 3
    assertRationale(view.run([step('重伤克制', '3033')]), 'counter', '3强回复无重伤')
    expect(view.run([step('常规核心'), step('常规核心'), step('重伤克制', '3033')])).toBeNull()
    assertRationale(view.run([], [], [], '3123'), 'counter', '优先补重伤')
    view.context.team.allyAntiHealNames = ['队友覆盖']
    expect(view.run([step('重伤克制', '3033')])).toBeNull()
  })

  it('requires early Serpents Fang and no allied shield counter', () => {
    const view = setup()
    view.context.threatRadar.enemyShieldThreat = 2
    assertRationale(view.run([step('团队补位', '6695')]), 'counter', '巨蛇破盾')
    view.context.team.allyAntiShieldNames = ['队友覆盖']
    expect(view.run([step('团队补位', '6695')])).toBeNull()
  })

  it.each([
    'enemyTankCount',
    'enemyHealthStackers',
    'enemyArmorStackers',
    'enemyMrStackers'
  ] as const)('explains percent penetration for %s', (field) => {
    const view = setup()
    view.context.threatRadar[field] = 2
    assertRationale(view.run([step('打坦穿透', '3135')]), 'counter', '百分比穿透')
  })

  it.each([true, false])(
    'attributes extreme damage to the matching resistance (magic=%s)',
    (magic) => {
      const view = setup()
      view.context.team.resistanceFocus = { armor: !magic, mr: magic }
      view.context.threatRadar.enemyApRatio = magic ? 0.82 : 0.18
      assertRationale(
        view.run([step('防秒抗性', magic ? '3102' : '3143')]),
        'counter',
        magic ? '法伤占82%' : '物伤占82%'
      )
    }
  )

  it('explains an unowned mandatory quest item and skips an already owned requirement', () => {
    const view = setup()
    view.state.pickedAugmentIds = ['1156']
    const required = [{ itemId: '3089', reason: '任务必需' }]
    assertRationale(view.run([step('海克斯变阵')], [], required), 'augment', '任务')
    expect(view.run([step('海克斯变阵', '3089', true)], [], required)).toBeNull()
  })

  it('requires a selected, resolved top augment and weight >=10 for the early pivot item', () => {
    const view = setup()
    view.state.pickedAugmentIds = ['1048']
    const linked: ScoredItem = {
      itemId: '4645',
      sourceTag: '海克斯变阵',
      score: 50,
      reason: '法术暴击联动',
      topAugmentId: '1048',
      weights: { hero: 20, augment: 10, matchup: 0, ally: 0, slot: 0 }
    }
    assertRationale(view.run([step('海克斯变阵', '4645')], [linked]), 'augment', '珠光护手')
    expect(
      view.run(
        [step('海克斯变阵', '4645')],
        [{ ...linked, weights: { ...linked.weights, augment: 9 } }]
      )
    ).toBeNull()
    expect(
      view.run([step('海克斯变阵', '4645')], [{ ...linked, topAugmentId: undefined }])
    ).toBeNull()
  })

  it('explains a voluntary route pivot only when its augment has actually been picked', () => {
    const view = setup()
    view.context.route.pivotSuggestion = {
      routeId: 'ap',
      title: '法伤路线',
      targetStyle: 'AP',
      reason: '物理转魔法允许变阵'
    }
    expect(view.run([])).toBeNull()
    view.state.pickedAugmentIds = ['1205']
    assertRationale(view.run([]), 'augment', '可切法伤变阵')
  })

  it('stays silent for ordinary core items without genuine contextual evidence', () => {
    expect(setup().run([step('常规核心'), step('流派定制', '4645')])).toBeNull()
  })
})
