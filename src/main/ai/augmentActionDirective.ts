import type {
  GameLiveState,
  HeroDetailGuide,
  SeedBundle,
  SituationalAugmentEval
} from '@shared/types'
import { SHEEN_COMPLETE_ITEM_IDS } from '@shared/seedMechanics'
import { selectBoundFirstItem } from '../data/boundItemSelection'
import { ROUTE_LABELS } from './buildProfiles'
import type { GlobalMatchContext } from './matchContext'
import { augmentEffect, pickedItemRequirements } from './augmentItemRules'
import { augmentItemSynergy } from './augmentItemSynergy'
import { itemToAugmentSynergy } from './itemToAugmentSynergy'
import { canRecommendItem, ownsItemOrEvolution } from './itemConstraints'

const compact = (text: string): string => Array.from(text.trim()).slice(0, 22).join('')

function conflictText(bundle: SeedBundle, id: string, ctx: GlobalMatchContext): string {
  const candidate = bundle.augments[id]?.name ?? ''
  const picked = ctx.pickedMetas.map((row) => row.name)
  if (candidate.includes('纯粹主义者') || picked.some((name) => name.includes('纯粹主义者'))) {
    return '冲突别选：攻速转化冲突'
  }
  if (candidate.includes('亮出你的剑') || picked.some((name) => name.includes('亮出你的剑'))) {
    return '冲突别选：近战与射程冲突'
  }
  if (candidate.includes('回归基本功') || picked.some((name) => name.includes('回归基本功'))) {
    return '冲突别选：终极技能互斥'
  }
  return '冲突别选：与已选海克斯互斥'
}

function situationalText(ev: SituationalAugmentEval): string | undefined {
  const reason = ev.situationReasons[0]
  if (!reason || /暂无有效|样本过少|基于同英雄/.test(reason)) return undefined
  if (/敌方.*前排/.test(reason)) return '针对敌方前排'
  if (/缺少坦克|无坦克前排|前排/.test(reason)) return '补全队伍前排'
  if (/开团|先手/.test(reason)) return '补足团队开团能力'
  if (/回复|治疗|重伤/.test(reason)) return '针对敌方强回复'
  if (/突进|突脸/.test(reason)) return '防敌方突进切入'
  if (/保护我方/.test(reason)) return '保护队内发育大核'
  if (/消耗英雄/.test(reason)) return '补足拉扯续航'
  if (/前排/.test(reason)) return '针对敌方前排'
  return compact(reason)
}

export function buildAugmentActionDirective(
  bundle: SeedBundle,
  ev: SituationalAugmentEval,
  ctx: GlobalMatchContext,
  guide: HeroDetailGuide | null,
  state?: GameLiveState
): string {
  if (ev.excluded) {
    return '结算失真暂不评分，按实际机制自定'
  }
  if (ev.hasConflict) {
    return compact(conflictText(bundle, ev.augmentId, ctx))
  }
  if (ev.primaryTag.startsWith('⚠️') && /冲突|互斥|浪费/.test(ev.primaryTag)) {
    return compact(`慎选：${ev.primaryTag.replace(/^⚠️\s*/, '')}`)
  }
  if (state) {
    const candidateAugment = bundle.augments[ev.augmentId]
    const owned = candidateAugment
      ? itemToAugmentSynergy(bundle, state, candidateAugment)
      : undefined
    if (owned) return owned.reason
    const before = augmentItemSynergy(bundle, state, ctx.effectiveStyle).map((row) => row.itemId)
    const afterState = {
      ...state,
      pickedAugmentIds: [...new Set([...state.pickedAugmentIds, ev.augmentId])]
    }
    const style = ev.routePreview?.style ?? ctx.effectiveStyle
    const required = pickedItemRequirements(
      bundle,
      [ev.augmentId],
      new Set(state.currentItemIds),
      ctx.threatRadar.enemyApRatio,
      style,
      ctx.myHero?.id ?? state.myHeroId ?? undefined
    ).required
    const increments: string[] = []
    for (const row of [
      ...required,
      ...augmentItemSynergy(bundle, { ...afterState, pickedAugmentIds: [ev.augmentId] }, style)
    ]) {
      const id = row.itemId
      if (
        increments.includes(id) ||
        before.includes(id) ||
        ownsItemOrEvolution(bundle, state.currentItemIds, id) ||
        !canRecommendItem(bundle, afterState, id, increments)
      ) {
        continue
      }
      increments.push(id)
      if (increments.length >= 2) break
    }
    if (increments.length) {
      const names = increments.map((id) => bundle.items[id]?.name ?? id).join('+')
      const comboPrefix = ev.comboName ? `连招【${ev.comboName}】· ` : ''
      return `${comboPrefix}选后补【${names}】`
    }
  }
  if (ev.comboName) {
    const partner = ev.comboPartnerName
      ? `配已拿【${ev.comboPartnerName}】质变`
      : '已成型，放大联动'
    return compact(`连招【${ev.comboName}】：${partner}`)
  }

  const augment = bundle.augments[ev.augmentId]
  const effect = augmentEffect(bundle, ev.augmentId)
  if (effect.combinesInto) {
    const required = [...(effect.requiredItems ?? []), ...(effect.anyOfItems ?? [])]
      .map((id) => bundle.items[id]?.name)
      .filter((name): name is string => Boolean(name))
    const task = bundle.items[effect.combinesInto]?.name ?? '任务神装'
    if (required.length) return compact(`拿后凑齐【${required.join('+')}】合成【${task}】`)
    return compact(`拿后合成任务神装【${task}】`)
  }
  if (augment?.name === '升级：献祭') {
    const itemId = ctx.threatRadar.enemyApRatio >= 0.55 ? '6664' : '3068'
    const fallbackName = itemId === '6664' ? '璀璨虚空' : '日炎圣盾'
    const itemName = bundle.items[itemId]?.name ?? fallbackName
    return compact(`拿后直奔【${itemName}】`)
  }
  if (augment?.name === '升级：耀光') {
    const names = SHEEN_COMPLETE_ITEM_IDS.map((id) => bundle.items[id]?.name).filter(
      (name): name is string => Boolean(name)
    )
    return compact(`拿后必出【${names.join('/')}】任一件`)
  }
  const requiredItems = effect.requiredItems ?? []
  if (requiredItems.length) {
    const name = bundle.items[requiredItems[0]]?.name
    if (name) return compact(`拿后直奔【${name}】解锁效果`)
  }

  const routeStyle = ev.routePreview?.style
  const previewStyle = routeStyle && routeStyle !== ctx.effectiveStyle ? routeStyle : undefined
  const targetStyle = effect.shiftsStyleTo ?? previewStyle
  if (targetStyle && targetStyle !== ctx.effectiveStyle)
    return compact(`拿后转【${ROUTE_LABELS[targetStyle]}】路线`)
  const afterBoundState = state
    ? { ...state, pickedAugmentIds: [...new Set([...state.pickedAugmentIds, ev.augmentId])] }
    : null
  const boundRows = [
    ...(guide?.augments.find((row) => row.augmentId === ev.augmentId)?.boundItems ?? [])
  ]
    .filter(
      (row) =>
        row.games >= 500 &&
        (!afterBoundState || canRecommendItem(bundle, afterBoundState, row.itemId))
    )
    .sort((a, b) => b.games - a.games)
  const bound = selectBoundFirstItem(boundRows, ctx.effectiveStyle, bundle)
  if (bound) return compact(`拿后首件优先【${bound.name}】`)

  const situation = situationalText(ev)
  if (situation) return situation
  if (ev.referenceOnly || ev.lowSampleRelative) return '样本偏少，按英雄机制酌情决定'
  if (ev.isRecommendedPick) return '本英雄高胜率单卡，顺现有出装拿'
  return '平稳过渡卡，优先看首选或留刷新'
}
