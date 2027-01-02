import type {
  AugmentMeta,
  FountainRationale,
  GameLiveState,
  HeroMeta,
  SeedBundle,
  DynamicBuildStep
} from '@shared/types'
import { resolveBaseItemId } from '@shared/seedMechanics'
import type { GlobalMatchContext } from './matchContext'
import type { ScoredItem } from './dynamicItemScorer'
import type { CounterSuggestion } from './counterItemPlanner'
import { computeEffectiveItemCost } from './subItemPlanner'
import { defenseBenefit } from './counterItemCategories'
import { allyAntiHealCoverage } from './counterTiming'
import { augmentEffect } from './augmentItemRules'
import { playerCombatProfile, type PlayerCombatProfile } from './teamCompAnalyzer'
import {
  completedItemIds,
  isBackToBasicsPicked,
  isDrownedGiftPicked,
  itemConstraint
} from './itemConstraints'

const DESTINY_WEAPON_NAME_RE = /^命[运定]之武器$/

export function isDestinyWeaponPicked(
  bundle: SeedBundle,
  pickedAugmentIds: readonly string[]
): boolean {
  return pickedAugmentIds.some((id) => DESTINY_WEAPON_NAME_RE.test(bundle.augments[id]?.name ?? ''))
}

function shortName(value: string, maxLength: number): string {
  return Array.from(value).slice(0, maxLength).join('')
}

function steelYourHeartStacks(augment: AugmentMeta): number | null {
  if (augment.name !== '钢化你心') return null
  const matched = /(\d+)\s*层/.exec(augment.desc ?? '')
  return matched ? Number(matched[1]) : 300
}

function makeRationale(
  kind: FountainRationale['kind'],
  text: string,
  detail: string
): FountainRationale | null {
  const trimmed = text.trim()
  if (trimmed.length < 8) return null
  const normalized =
    trimmed.length <= 28 ? trimmed : `${Array.from(trimmed).slice(0, 27).join('')}…`
  return { kind, text: normalized, detail }
}

function warmogCondition(bundle: SeedBundle, state: GameLiveState) {
  const description = bundle.items['3083']?.fullDesc ?? ''
  const required = Number(/拥有(\d+)额外生命值/.exec(description)?.[1])
  const bonus = Number(/(\d+)%的装备生命值/.exec(description)?.[1])
  if (!required || !Number.isFinite(bonus) || !bundle.itemRecipes?.['3083']?.from.length)
    return makeRationale(
      'condition',
      '狂徒脱战回血需达到额外生命门槛',
      '以游戏内额外生命值与狂徒之心条件为准。'
    )
  const sumHp = (ids: readonly string[]) =>
    ids.reduce((hp, id) => hp + (itemConstraint(bundle, resolveBaseItemId(id)).hp ?? 0), 0)
  const cost = computeEffectiveItemCost(bundle, '3083', state.currentItemIds)
  const hp = sumHp([...state.currentItemIds, '3083']) - sumHp(cost.matchedOwnedIds)
  const after = Math.floor((hp * (100 + bonus)) / 100)
  return makeRationale(
    'condition',
    after >= required
      ? '合成后装备生命可达门槛，脱战才回血'
      : '狂徒回血需' + required + '额外生命，请核对面板',
    '合成后仅按装备估算约' +
      after +
      '额外生命。狂徒之心需' +
      required +
      '额外生命且脱战，以游戏内面板为准。'
  )
}

function conciseHeroNames(values: readonly string[]): string[] {
  return [...new Set(values)].slice(0, 2)
}

function enemyNamesFor(
  bundle: SeedBundle,
  state: GameLiveState,
  matches: (hero: HeroMeta, combat: PlayerCombatProfile) => boolean,
  threatStrength: (hero: HeroMeta, player: GameLiveState['enemyPlayers'][number]) => number = () =>
    0
): string[] {
  const threats = state.enemyPlayers
    .flatMap((player) => {
      const hero = bundle.heroes[player.heroId]
      if (!hero) return []
      const combat = playerCombatProfile(bundle, hero, player)
      if (!matches(hero, combat)) return []
      const activity =
        player.kills * 3 + player.assists + (combat.isFed ? 12 : 0) + (player.itemIds?.length ?? 0)
      return [{ name: shortName(hero.name, 4), activity, strength: threatStrength(hero, player) }]
    })
    .sort((left, right) => right.strength - left.strength || right.activity - left.activity)
  return conciseHeroNames(threats.map((threat) => threat.name))
}

export function computeFountainRationale(
  bundle: SeedBundle,
  state: GameLiveState,
  context: GlobalMatchContext,
  plan: readonly DynamicBuildStep[],
  scored: readonly ScoredItem[],
  required: readonly { itemId: string; reason: string }[],
  antiHealTransition?: string,
  defenseTarget?: CounterSuggestion['defense']
): FountainRationale | null {
  const first = plan.find((step) => !step.owned)
  const hasTag = (tag: DynamicBuildStep['sourceTag']): DynamicBuildStep | undefined =>
    first?.sourceTag === tag ? first : undefined
  const fed = hasTag('专治大爹') ? context.fedBoss : undefined
  const dangerousHeroId = defenseTarget?.heroId ?? fed?.heroId
  const dangerousHero = dangerousHeroId ? bundle.heroes[dangerousHeroId] : undefined
  const dangerousKills = dangerousHeroId
    ? (state.enemyPlayers.find((player) => player.heroId === dangerousHeroId)?.kills ?? fed?.kills)
    : undefined
  const dangerousStep = hasTag('专治大爹') ?? hasTag('防秒抗性')
  if (dangerousHero && dangerousKills !== undefined && dangerousStep) {
    const magic = defenseTarget
      ? defenseTarget.resistance === 'mr'
      : playerCombatProfile(bundle, dangerousHero, fed ?? undefined).magicShare >= 0.5
    const name = shortName(dangerousHero.name, 4)
    const defense = defenseBenefit(bundle, dangerousStep.itemId, magic ? 'mr' : 'armor')
    if (!defense) return null
    const text =
      '防' +
      Math.min(99, dangerousKills) +
      '杀' +
      name +
      (magic ? '法术' : '物理') +
      '爆发，优先补' +
      defense
    const result = makeRationale(
      'counter',
      text,
      dangerousKills + '杀' + dangerousHero.name + '正在形成击杀威胁；' + dangerousStep.reason
    )
    if (result) return result
  }

  const healStep = hasTag('重伤克制')
  const coverage = allyAntiHealCoverage(state, context)
  const hasAntiHeal = ['3033', '3165', '3075', '6609', '3123', '3916', '3076'].some((id) =>
    state.currentItemIds.some((owned) => resolveBaseItemId(owned) === id)
  )
  if (
    context.threatRadar.enemyHealThreat >= 2 &&
    !coverage.ally &&
    !hasAntiHeal &&
    (healStep || antiHealTransition)
  ) {
    const count = context.threatRadar.enemyHealThreat
    const healers = enemyNamesFor(bundle, state, (_hero, combat) => combat.isHealer)
    const text = coverage.reflected
      ? '敌方强回复，队友反伤覆盖有限，优先补重伤'
      : healers.length
        ? '针对' + healers.join('/') + '回血，优先补重伤'
        : '敌方' + count + '强回复无重伤，优先补重伤'
    const result = makeRationale(
      'counter',
      text,
      '敌方有' +
        count +
        (coverage.reflected
          ? '名强回复英雄，队友反伤需挨打才能触发。'
          : '名强回复英雄，我方尚无重伤装备。') +
        (healStep?.reason ?? '建议转买' + antiHealTransition)
    )
    if (result) return result
  }

  if (first?.itemId === '3083') return warmogCondition(bundle, state)
  if (first?.itemId === '3109' && context.team.allyFedCarry) {
    const carry = context.team.allyFedCarry.name
    return makeRationale(
      'condition',
      '骑士之誓保护' + carry + '，立誓后保持靠近',
      '与我方核心' + carry + '立誓，靠近誓约者时才能分担伤害。'
    )
  }
  const shieldStep = first?.itemId === '6695' ? first : undefined
  if (
    (context.threatRadar.enemyShieldThreat ?? 0) >= 2 &&
    context.team.allyAntiShieldNames.length === 0 &&
    shieldStep
  ) {
    const shielders = enemyNamesFor(bundle, state, (_hero, combat) => combat.isShielder)
    const text = shielders.length
      ? '针对' + shielders.join('/') + '护盾，优先补巨蛇'
      : '敌方' + context.threatRadar.enemyShieldThreat + '护盾无破盾，优先补巨蛇破盾'
    const result = makeRationale(
      'counter',
      text,
      '敌方护盾威胁较高，我方暂无破盾覆盖；' + shieldStep.reason
    )
    if (result) return result
  }

  const tankStep = hasTag('打坦穿透')
  const tankCount = Math.max(
    context.threatRadar.enemyTankCount,
    context.threatRadar.enemyHealthStackers ?? 0,
    (context.threatRadar.enemyArmorStackers ?? 0) + (context.threatRadar.enemyMrStackers ?? 0)
  )
  if (tankCount >= 2 && tankStep) {
    const tanks = enemyNamesFor(
      bundle,
      state,
      (_hero, combat) =>
        combat.style === 'TANK' || combat.healthStacker || combat.armorStacker || combat.mrStacker,
      (hero, player) =>
        player.itemIds.reduce(
          (strength, id) => {
            const defense = itemConstraint(bundle, resolveBaseItemId(id))
            return strength + (defense.hp ?? 0) + ((defense.armor ?? 0) + (defense.mr ?? 0)) * 10
          },
          hero.roles.includes('tank') ? 1000 : 0
        )
    )
    const text = tanks.length
      ? '针对' + tanks.join('/') + '前排，优先补穿透'
      : '敌方' + tankCount + '前排较肉，优先补百分比穿透'
    const result = makeRationale(
      'counter',
      text,
      '敌方至少' + tankCount + '名英雄堆叠生命或抗性；' + tankStep.reason
    )
    if (result) return result
  }

  const resistanceStep = hasTag('防秒抗性')
  const resistanceFocus = context.team.resistanceFocus
  if (resistanceStep && (defenseTarget || resistanceFocus.mr || resistanceFocus.armor)) {
    const magic = defenseTarget ? defenseTarget.resistance === 'mr' : resistanceFocus.mr
    const share = Math.round(
      (magic ? context.threatRadar.enemyApRatio : 1 - context.threatRadar.enemyApRatio) * 100
    )
    const focus = defenseBenefit(bundle, resistanceStep.itemId, magic ? 'mr' : 'armor')
    if (!focus) return null
    const damage = magic ? '法伤' : '物伤'
    const result = makeRationale(
      'counter',
      '敌方' + damage + '占' + share + '%，优先补' + focus,
      '敌方' + damage + '估算占比' + share + '%；' + resistanceStep.reason
    )
    if (result) return result
  }

  if (
    first &&
    isDestinyWeaponPicked(bundle, state.pickedAugmentIds) &&
    completedItemIds(bundle, state.currentItemIds).length === 0
  ) {
    const itemName = bundle.items[first.itemId]?.name
    if (itemName) {
      const result = makeRationale(
        'augment',
        '命运之武器首件：先合成' + shortName(itemName, 8),
        '已选【命运之武器】，第一件传说装会随参与击杀成长，建议优先合成【' +
          itemName +
          '】尽早滚雪球。'
      )
      if (result) return result
    }
  }

  const requiredStep = required.some((row) => row.itemId === first?.itemId) ? first : undefined
  if (requiredStep) {
    const augmentId = state.pickedAugmentIds.find((id) => {
      const effect = augmentEffect(bundle, id)
      return [...(effect.requiredItems ?? []), ...(effect.anyOfItems ?? [])].includes(
        requiredStep.itemId
      )
    })
    const augment = bundle.augments[augmentId ?? '']
    const itemName = bundle.items[requiredStep.itemId]?.name
    if (augment && itemName) {
      const stacks = steelYourHeartStacks(augment)
      const goal = stacks
        ? augment.name + '需' + stacks + '层'
        : augment.name.startsWith('升级：')
          ? '升级需要底装'
          : '配合' + shortName(augment.name, 10) + '任务'
      const text = goal + '，优先补' + shortName(itemName, 9)
      const result = makeRationale('augment', text, text + ' · ' + requiredStep.reason)
      if (result) return result
    }
  }

  const linkedItem = scored.find(
    (row) =>
      first?.itemId === row.itemId &&
      row.sourceTag === '海克斯变阵' &&
      row.weights.augment >= 10 &&
      row.topAugmentId &&
      state.pickedAugmentIds.includes(row.topAugmentId) &&
      bundle.augments[row.topAugmentId]
  )
  if (linkedItem?.topAugmentId) {
    const augmentName = bundle.augments[linkedItem.topAugmentId].name
    const itemName = bundle.items[linkedItem.itemId]?.name
    if (itemName) {
      const text = '配合' + shortName(augmentName, 10) + '，优先补' + shortName(itemName, 9)
      const result = makeRationale(
        'augment',
        text,
        augmentName + '与' + itemName + '有高权重机制联动；' + linkedItem.reason
      )
      if (result) return result
    }
  }

  const pivot = context.route.pivotSuggestion
  const pivotAugment =
    pivot &&
    state.pickedAugmentIds
      .map((id) => bundle.augments[id])
      .find((augment) => augment && pivot.reason.includes(augment.name))
  if (pivot && pivotAugment) {
    const target = pivot.targetStyle.startsWith('AD_') ? '物理' : '法伤'
    const text = '已拿' + shortName(pivotAugment.name, 6) + '，可切' + target + '变阵'
    const result = makeRationale(
      'augment',
      text,
      pivotAugment.name + '支持切换' + pivot.title + '；' + pivot.reason
    )
    if (result) return result
  }

  if (isBackToBasicsPicked(bundle, state.pickedAugmentIds)) {
    const result = makeRationale(
      'augment',
      '回归基本功已封R，自动避开大招装',
      '已选【回归基本功】禁用大招，出装已自动跳过残疫、公理圆弧等依赖大招的装备'
    )
    if (result) return result
  }
  if (
    state.pickedAugmentIds.some((id) => id === '1134' || bundle.augments[id]?.name === '亮出你的剑')
  ) {
    const result = makeRationale(
      'augment',
      '亮出你的剑转近战，已按近战重排',
      '已选【亮出你的剑】转为近战形态，已禁用远程专属装并适配近战出装'
    )
    if (result) return result
  }
  if (isDrownedGiftPicked(bundle, state.pickedAugmentIds)) {
    const result = makeRationale(
      'augment',
      '溺水之赠礼转穿甲，已避开叠血装',
      '已选【溺水之赠礼】转化额外生命，已自动跳过心之钢与狂徒铠甲'
    )
    if (result) return result
  }
  return null
}
