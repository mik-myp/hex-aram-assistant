import type { AugmentMeta, GameLiveState, SeedBundle } from '@shared/types'
import { findGoldenAugmentCombo } from './augmentCombos'
import { augmentEffect } from './augmentItemRules'
import { classifyCardTraits } from './augmentTraits'
import { completedItemIds, ownsItemOrEvolution } from './itemConstraints'
import type { GlobalMatchContext } from './matchContext'
import { AUGMENT_UPGRADE_BASES } from './augmentUpgradeCatalog'

export interface FunSignal {
  level: 'high' | 'medium'
  label: string
  reason: string
  bonusPoints: number
}

/** Mechanism hints are separate from the measured single-card baseline. */
export function evaluateAugmentFunSignal(
  bundle: SeedBundle,
  state: GameLiveState,
  ctx: GlobalMatchContext,
  meta: AugmentMeta
): {
  signal?: FunSignal
  balancedBonus: number
  routeFitTag?: string
} {
  const effect = augmentEffect(bundle, meta.id)
  const traits = classifyCardTraits(meta, [...meta.tags, ...(effect.synergyTags ?? [])])
  const target =
    effect.shiftsStyleTo ??
    (/巫师式思考|超凡邪恶|沃格勒特的巫师帽/.test(meta.name) ? 'AP' : undefined)
  const targetLabel =
    target === 'AP'
      ? 'AP'
      : target?.startsWith('AD_')
        ? 'AD'
        : target === 'TANK'
          ? '坦克'
          : undefined
  const fits =
    ctx.effectiveStyle === 'TANK'
      ? traits.isTankCard
      : ctx.effectiveStyle === 'AP'
        ? traits.isApFriendly
        : ctx.effectiveStyle.startsWith('AD_')
          ? traits.isAdFriendly
          : meta.tags.some((tag) => ['heal', 'shield'].includes(tag))
  let routeFitTag =
    targetLabel && target !== ctx.effectiveStyle
      ? `可转 ${targetLabel}`
      : fits
        ? '契合当前路线'
        : undefined
  const upgradeBases = AUGMENT_UPGRADE_BASES[meta.name]
  if (upgradeBases) {
    const ownedBase = upgradeBases.find((id) =>
      ownsItemOrEvolution(bundle, state.currentItemIds, id)
    )
    if (ownedBase)
      return {
        routeFitTag: '已有底装·零成本升级',
        balancedBonus: 0,
        signal: {
          level: 'high',
          label: '⚡ 已有底装·即刻升级',
          reason: `已拥有【${bundle.items[ownedBase]?.name ?? ownedBase}】，选后立即解锁强化；非实测联合胜率`,
          bonusPoints: 2.6
        }
      }
    if (completedItemIds(bundle, state.currentItemIds).length >= 5)
      routeFitTag = '装备栏已满·升级需换格'
  }
  const golden = findGoldenAugmentCombo(ctx.pickedMetas, meta)
  if (golden)
    return {
      routeFitTag,
      balancedBonus: 0,
      signal: {
        level: 'high',
        label: '⚡ 黄金连招',
        reason: `${golden.reason}；机制推断，非实测联合胜率`,
        bonusPoints: 3
      }
    }
  const observed = bundle.heroAugmentCombos?.[ctx.myHero?.id ?? '']?.find(
    (row) =>
      row.games >= 100 &&
      row.augmentIds.length === 2 &&
      row.augmentIds.includes(meta.id) &&
      row.augmentIds.every((id) => id === meta.id || state.pickedAugmentIds.includes(id)) &&
      row.wins / row.games > (ctx.myHero?.smoothedWinRate ?? 0.5)
  )
  if (observed)
    return {
      routeFitTag,
      balancedBonus: 0,
      signal: {
        level: 'high',
        label: '⚡ 组合观测亮点',
        reason: '同英雄双卡组合存在正向观测，相关关系不代表选择收益',
        bonusPoints: 2.4
      }
    }
  const brawlCore =
    /歌利亚巨人|钢化你心|坦克引擎|高压锅|升级：献祭|巨像的勇气|重量级打击手|心之钢|叠角龙/.test(
      meta.name
    )
  const carryMeleeStyle =
    !ctx.myHero?.roles.includes('tank') &&
    ctx.effectiveStyle !== 'TANK' &&
    !state.currentItemIds.includes('3084') &&
    (ctx.myHero?.roles.includes('assassin') === true ||
      ctx.effectiveStyle === 'AD_CRIT' ||
      ctx.effectiveStyle === 'AP')
  if (ctx.meleeBrawlLobby && ctx.selfHpStackEligible && brawlCore && !carryMeleeStyle)
    return {
      routeFitTag: '短手肉搏·易叠血',
      balancedBonus: 1.2,
      signal: {
        level: 'high',
        label: '🥊 短手肉搏·易叠血',
        reason: '近身交战频繁，叠血与贴脸持续作战有机制空间；非实测收益',
        bonusPoints: 2.8
      }
    }
  if (
    ctx.heavyPokeLobby &&
    (ctx.selfShortRange || ctx.effectiveStyle === 'TANK') &&
    /史上最大雪球|下雪天|神圣雪球|海洋龙魂|坚不可破/.test(meta.name)
  ) {
    return {
      routeFitTag: '长手消耗·强开续航',
      balancedBonus: 0.8,
      signal: {
        level: 'high',
        label: '❄️ 长手消耗·强开续航',
        reason: '敌方远程消耗密集，强开或续航机制更易破局；非实测收益',
        bonusPoints: 2.2
      }
    }
  }
  if (
    ctx.meleeBrawlLobby &&
    !ctx.selfShortRange &&
    traits.isTankBuster &&
    ((ctx.threatRadar.enemyShortRangeCount ?? 0) >= 3 ||
      (ctx.threatRadar.enemyHeartsteelCount ?? 0) >= 1)
  ) {
    return {
      routeFitTag,
      balancedBonus: 0.8,
      signal: {
        level: 'high',
        label: '🎯 敌多短手/高血',
        reason: '敌多短手或堆血，持续打血机制可用于处理前排；非实测收益',
        bonusPoints: 2.4
      }
    }
  }
  const scaling = /超凡邪恶|叠角龙|无限叠加|层数|永久/.test(`${meta.name} ${meta.desc}`)
  const core =
    effect.shiftsStyleTo ||
    (target && !scaling) ||
    effect.rangeChange === 'melee' ||
    meta.tags.includes('spellcrit') ||
    /物法皆修|珠光|终极刷新|终极唤醒|无限循环|刷新|万用的?瞄准镜|双刀流|多重射击|双重打击/.test(
      meta.name
    )
  if (core)
    return {
      routeFitTag,
      balancedBonus: 0,
      signal: {
        level: 'high',
        label: '🔥 爽局质变',
        reason: '属性转换、技能暴击或多重触发提供机制上限；非实测收益',
        bonusPoints: 2.4
      }
    }
  if (scaling && state.currentLevel < 11)
    return {
      routeFitTag,
      balancedBonus: 0,
      signal: {
        level: 'medium',
        label: '🔥 成长上限',
        reason: '前两轮有更多叠层时间；机制推断，非联合胜率',
        bonusPoints: 1.4
      }
    }
  if (/全能龙魂|小丑学院|海牛阿福的勇士|飞升仪式|双人共舞|缩小射线/.test(meta.name)) {
    return {
      routeFitTag,
      balancedBonus: 0,
      signal: {
        level: 'medium',
        label: '🎲 整活高上限',
        reason: '高波动娱乐机制，爽局上限高但胜率易受节奏影响',
        bonusPoints: 1.8
      }
    }
  }
  return { routeFitTag, balancedBonus: 0 }
}
