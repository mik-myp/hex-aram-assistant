import type {
  FountainRationale,
  GameLiveState,
  HeroMeta,
  SeedBundle,
  DynamicBuildStep
} from '@shared/types'
import type { GlobalMatchContext } from './matchContext'
import type { ScoredItem } from './dynamicItemScorer'
import { augmentEffect } from './augmentItemRules'
import { playerCombatProfile, type PlayerCombatProfile } from './teamCompAnalyzer'
import { isBackToBasicsPicked, isDrownedGiftPicked, itemConstraint } from './itemConstraints'

function shortName(value: string, maxLength: number): string {
  return Array.from(value).slice(0, maxLength).join('')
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
        player.kills * 3 + player.assists + (combat.isFed ? 12 : 0) + player.itemIds.length
      return [{ name: shortName(hero.name, 4), activity, strength: threatStrength(hero, player) }]
    })
    .sort((left, right) => right.strength - left.strength || right.activity - left.activity)
  return conciseHeroNames(threats.map((threat) => threat.name))
}

function firstTwoUnowned(plan: readonly DynamicBuildStep[]): DynamicBuildStep[] {
  return plan.filter((step) => !step.owned).slice(0, 2)
}

export function computeFountainRationale(
  bundle: SeedBundle,
  state: GameLiveState,
  context: GlobalMatchContext,
  plan: readonly DynamicBuildStep[],
  scored: readonly ScoredItem[],
  required: readonly { itemId: string; reason: string }[],
  antiHealTransition?: string
): FountainRationale | null {
  const first = firstTwoUnowned(plan)
  const hasTag = (tag: DynamicBuildStep['sourceTag']): DynamicBuildStep | undefined =>
    first.find((step) => step.sourceTag === tag)
  const fed = context.fedBoss
  const killer = context.team.killer
  const dangerousHeroId = fed?.heroId ?? killer?.heroId
  const dangerousHero = dangerousHeroId ? bundle.heroes[dangerousHeroId] : undefined
  const dangerousKills =
    fed?.kills ??
    (killer
      ? state.enemyPlayers.find((player) => player.heroId === killer.heroId)?.kills
      : undefined)
  const dangerousStep = hasTag('专治大爹') ?? hasTag('防秒抗性')
  if (dangerousHero && dangerousKills !== undefined && dangerousStep) {
    const magic =
      (bundle.heroCombatProfiles?.[dangerousHero.id]?.magicDamageShare ??
        (dangerousHero.damageType === 'AP'
          ? 0.8
          : dangerousHero.damageType === 'AD'
            ? 0.2
            : 0.5)) >= 0.5
    const name = shortName(dangerousHero.name, 4)
    const defense = magic ? '魔抗防秒' : '护甲防秒'
    const text =
      '防' +
      Math.min(99, dangerousKills) +
      '杀' +
      name +
      (magic ? '法' : '物') +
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
  const hasAntiHeal = ['3033', '3165', '3075', '6609', '3123', '3916', '3076'].some((id) =>
    state.currentItemIds.includes(id)
  )
  if (
    context.threatRadar.enemyHealThreat >= 2 &&
    context.team.allyAntiHealNames.length === 0 &&
    !hasAntiHeal &&
    (healStep || antiHealTransition)
  ) {
    const count = context.threatRadar.enemyHealThreat
    const healers = enemyNamesFor(bundle, state, (_hero, combat) => combat.isHealer)
    const text = healers.length
      ? '针对' + healers.join('/') + '回血，优先补重伤'
      : '敌方' + count + '强回复无重伤，优先补重伤'
    const result = makeRationale(
      'counter',
      text,
      '敌方有' +
        count +
        '名强回复英雄，我方尚无重伤装备；' +
        (healStep?.reason ?? '建议转买' + antiHealTransition)
    )
    if (result) return result
  }

  const shieldStep = first.find((step) => step.itemId === '6695')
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
            const defense = itemConstraint(bundle, id)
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
  if (resistanceStep && (resistanceFocus.mr || resistanceFocus.armor)) {
    const share = Math.round(
      (resistanceFocus.mr
        ? context.threatRadar.enemyApRatio
        : 1 - context.threatRadar.enemyApRatio) * 100
    )
    const focus = resistanceFocus.mr ? '魔抗防秒' : '护甲防秒'
    const damage = resistanceFocus.mr ? '法伤' : '物伤'
    const result = makeRationale(
      'counter',
      '敌方' + damage + '占' + share + '%，优先补' + focus,
      '敌方' + damage + '估算占比' + share + '%；' + resistanceStep.reason
    )
    if (result) return result
  }

  const requiredStep = first.find((step) => required.some((row) => row.itemId === step.itemId))
  if (requiredStep) {
    const augmentId = state.pickedAugmentIds.find((id) => {
      const effect = augmentEffect(bundle, id)
      return [...(effect.requiredItems ?? []), ...(effect.anyOfItems ?? [])].includes(
        requiredStep.itemId
      )
    })
    const augmentName = bundle.augments[augmentId ?? '']?.name
    const itemName = bundle.items[requiredStep.itemId]?.name
    if (augmentName && itemName) {
      const text = '配合' + shortName(augmentName, 6) + '任务，优先补' + shortName(itemName, 6)
      const result = makeRationale(
        'augment',
        text,
        augmentName + '任务需要' + itemName + '；' + requiredStep.reason
      )
      if (result) return result
    }
  }

  const linkedItem = scored.find(
    (row) =>
      first.some((step) => step.itemId === row.itemId) &&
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
      const text = '配合' + shortName(augmentName, 6) + '，优先补' + shortName(itemName, 6) + '爆发'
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

  // Surface rule-rewriting augment overrides clearly when no urgent counter/combo rationale took precedence.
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
