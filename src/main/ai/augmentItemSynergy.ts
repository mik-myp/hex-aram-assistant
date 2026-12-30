import type { EffectiveBuildStyle, GameLiveState, SeedBundle } from '@shared/types'
import { smoothWinRate } from '@shared/statistics'
import { itemFitsStyle } from '../data/boundItemSelection'
import { canRecommendItem, ownsItemOrEvolution } from './itemConstraints'
import { heroItemScore } from './heroItemPool'
import { cnRate } from '../data/cnPriorCalibration'

interface Family {
  names: string[]
  reason: string
  items: Partial<Record<EffectiveBuildStyle, string[]>>
}

export interface AugmentItemSynergy {
  itemId: string
  augmentId: string
  reason: string
  origin?: 'hero-observed' | 'style-observed' | 'mechanic-family'
}

export const AUGMENT_ITEM_FAMILIES: Family[] = [
  {
    names: ['尖端发明家', '大师铸就'],
    reason: '装备急速缩短装备内置冷却，让触发收益更频繁',
    items: {
      TANK: ['3084', '6664', '2502'],
      AD_CASTER: ['6333', '3053', '3814', '3074'],
      AD_CRIT: ['6673', '3072'],
      AD_ONHIT: ['3153', '6333'],
      AP: ['6655', '3157', '3100', '3102'],
      SUPPORT: ['3107', '3190', '3222']
    }
  },
  {
    names: ['珠光护手', '珠光手镯'],
    reason: '技能暴击机制放大爆发，优先补强暴击或法穿收益',
    items: {
      AP: ['4645', '4646', '3135'],
      AD_CASTER: ['6676', '3031', '3508', '3036'],
      AD_CRIT: ['6676', '3031', '3508', '3036'],
      AD_ONHIT: ['6676', '3031']
    }
  },
  {
    names: ['关键暴击', '灵魂虹吸'],
    reason: '暴击几率放大普攻暴击收益，优先补强暴击核心或暴伤装',
    items: {
      AD_CASTER: ['6676', '3031', '3508', '3036'],
      AD_CRIT: ['3031', '6676', '3508', '3036'],
      AD_ONHIT: ['3031', '6676']
    }
  },
  {
    names: ['炼狱导管', '火上浇油', '双生火焰', '小蜜蜂！！！', '易损'],
    reason: '持续灼烧或装备持续特效叠加输出与减速，延长有效输出时间',
    items: {
      AP: ['6653', '2503', '3116'],
      TANK: ['3068', '6664']
    }
  },
  {
    names: ['溢流', '由心及物', '蓝色屏障', '注魔'],
    reason: '把法力池转成输出或防护；仅适用于有蓝条英雄',
    items: {
      AP: ['3003', '6657', '2503'],
      AD_CASTER: ['3004', '3110'],
      AD_CRIT: ['3004'],
      AD_ONHIT: ['3004'],
      TANK: ['3110', '3119'],
      SUPPORT: ['3003']
    }
  },
  {
    names: ['大法师'],
    reason: '按施放技能的基础冷却返还另一技能CD，堆高技能急速即可突破阈值实现双技能高频互刷',
    items: {
      AP: ['2503', '3118', '3089', '3100'],
      AD_CASTER: ['3161', '6696', '3071', '3508'],
      AD_CRIT: ['3508', '6675', '6696'],
      AD_ONHIT: ['6675', '3161', '3071'],
      TANK: ['3110', '3065', '2502', '3190'],
      SUPPORT: ['6617', '3107', '6616', '2065']
    }
  },
  {
    names: [
      '歌利亚巨人',
      '钢化你心',
      '坦克引擎',
      '巨像的勇气',
      '重量级打击手',
      '蛋白粉奶昔',
      '死亡之环'
    ],
    reason: '生命、治疗或护盾转化机制强化持续承伤与续航',
    items: {
      TANK: ['3084', '3083', '2501', '3748'],
      AD_CASTER: ['2501', '3748', '3084', '3083'],
      AD_ONHIT: ['3748', '2501'],
      AP: ['6653', '3116'],
      SUPPORT: ['6617', '3107', '6616', '3504']
    }
  },
  {
    names: ['双刀流', '虚幻武器', '台风', '嗡嗡怪兽', '点亮他们！', '双发快射'],
    reason: '多重普攻与特效触发，提高每次攻击的附加收益',
    items: {
      AD_ONHIT: ['3153', '6672', '3124', '3302', '3091', '3085'],
      AD_CRIT: ['3153', '6672', '3124', '3302', '3091', '3085'],
      AD_CASTER: ['3153', '6672', '3091'],
      AP: ['3115']
    }
  },
  {
    names: ['升级：耀光', '秘术冲拳', '吸元秘术', '面包和黄油'],
    reason: '短周期技能衔接普攻触发咒刃，同类耀光装备择一',
    items: {
      AD_CASTER: ['3078'],
      AD_CRIT: ['3078'],
      AD_ONHIT: ['3078'],
      AP: ['3100'],
      TANK: ['6662']
    }
  },
  {
    names: ['物理转魔法', '魔法转物理', '物法皆修', '亮出你的剑'],
    reason: '按转换后的属性与射程重排核心，避免保留失效的装备收益',
    items: {
      AP: ['4645', '3089', '3100'],
      AD_CASTER: ['3161', '6333', '3078'],
      AD_CRIT: ['3031', '6676', '3508'],
      AD_ONHIT: ['3153', '3124'],
      TANK: ['3084', '2502']
    }
  },
  {
    names: ['纯粹主义者 - 术师'],
    reason: '攻速转化为技能急速，高急速或法强攻速双收益装备放大技能循环',
    items: {
      AP: ['3115', '3100', '3118'],
      AD_CASTER: ['3508', '6696', '3032'],
      AD_CRIT: ['3508', '3032'],
      SUPPORT: ['3504', '6617']
    }
  },
  {
    names: ['大腕'],
    reason: '攻速转化为暴击伤害，暴击与攻速暴击核心收益放大',
    items: {
      AD_CRIT: ['3031', '3032', '6676', '3508'],
      AD_CASTER: ['3031', '6676', '3508']
    }
  }
]
const normalizeName = (name: string) => name.replace(/[\s！!：:]/g, '')

/** Conditional samples rank first; static mappings are mechanics, never a claimed joint win rate. */
export function augmentItemSynergy(
  bundle: SeedBundle,
  state: GameLiveState,
  style: EffectiveBuildStyle,
  planned: readonly string[] = []
): AugmentItemSynergy[] {
  const heroId = state.myHeroId
  if (!heroId) return []
  const observed = new Set([
    ...(bundle.heroItems[heroId] ?? []).map((row) => row[0]),
    ...(bundle.heroBuildPaths?.[heroId] ?? []).flatMap((path) => [
      ...path.coreItems,
      ...path.laterItems.map((row) => row.itemId)
    ])
  ])
  const candidates: Array<
    AugmentItemSynergy & {
      conditional: boolean
      observed: boolean
      flagship?: boolean
      score: number
    }
  > = []
  for (const augmentId of state.pickedAugmentIds) {
    const augment = bundle.augments[augmentId]
    if (!augment) continue
    const families = AUGMENT_ITEM_FAMILIES.filter((family) =>
      family.names.some((name) => normalizeName(name) === normalizeName(augment.name))
    )
    const conditional = (bundle.heroAugmentItems[heroId]?.[augmentId] ?? []).filter((row) => {
      if (row[2] < 20) return false
      const rowStyle = row[4]?.style
      return (
        !rowStyle ||
        rowStyle === '不拆' ||
        (rowStyle === 'AP' && style === 'AP') ||
        (rowStyle === 'AD' && style.startsWith('AD_')) ||
        (rowStyle === '坦克' && style === 'TANK')
      )
    })
    const compatible = (id: string): boolean =>
      itemFitsStyle(bundle, id, style, true) ||
      families.some((family) => family.items[style]?.includes(id))
    const legalConditional = conditional.filter(
      (row) => compatible(row[0]) && canRecommendItem(bundle, state, row[0])
    )
    for (const row of legalConditional) {
      const prior = bundle.heroes[heroId]?.smoothedWinRate ?? 0.5
      const evidenceWeight = row[2] / (row[2] + 80)
      const conditionalLift =
        cnRate(
          bundle,
          `augment-item:${heroId}:${augmentId}:${row[0]}`,
          smoothWinRate(row[3], row[2], prior, 80)
        ) - prior
      candidates.push({
        itemId: row[0],
        augmentId,
        origin: 'hero-observed',
        conditional: true,
        observed: observed.has(row[0]),
        score: heroItemScore(bundle, heroId, row[0]) + conditionalLift * evidenceWeight,
        reason: `【${augment.name}】同英雄条件装备观测（${row[2]}场${row[2] < 100 ? '，低样本' : ''}；非因果收益）`
      })
    }
    if (!legalConditional.length) {
      const styleRows = bundle.styleAugmentItems?.[style]?.[augmentId] ?? []
      const maximum = Math.max(1, ...styleRows.map((row) => row[1]))
      const prior = bundle.heroes[heroId]?.smoothedWinRate ?? 0.5
      const heroNegativeItems = new Set(
        (bundle.heroAugmentItems[heroId]?.[augmentId] ?? [])
          .filter((row) => {
            if (row[2] < 20) return false
            const wr = cnRate(
              bundle,
              `augment-item:${heroId}:${augmentId}:${row[0]}`,
              row[3] / row[2]
            )
            return wr < prior - 0.015
          })
          .map((row) => row[0])
      )
      for (const [itemId, games, wins] of styleRows) {
        if (
          games < 20 ||
          heroNegativeItems.has(itemId) ||
          (wins / games <= prior && games / maximum < 0.35) ||
          !itemFitsStyle(bundle, itemId, style, false) ||
          !canRecommendItem(bundle, state, itemId)
        )
          continue
        candidates.push({
          itemId,
          augmentId,
          origin: 'style-observed',
          conditional: true,
          observed: observed.has(itemId),
          score:
            heroItemScore(bundle, heroId, itemId) +
            (smoothWinRate(wins, games, prior, 200) - prior) * 0.5,
          reason: `【${augment.name}】国服同流派实测常见搭配（${games}场）`
        })
      }
    }
    for (const family of families) {
      for (const [index, itemId] of (family.items[style] ?? []).entries()) {
        if (!compatible(itemId)) continue
        candidates.push({
          itemId,
          augmentId,
          origin: 'mechanic-family',
          conditional: false,
          observed: observed.has(itemId),
          flagship: index === 0,
          score: observed.has(itemId) ? heroItemScore(bundle, heroId, itemId) : -index,
          reason: `【${augment.name}】${family.reason}（机制参考）`
        })
      }
    }
  }
  candidates.sort(
    (a, b) =>
      Number(b.conditional) - Number(a.conditional) ||
      Number(b.observed) - Number(a.observed) ||
      b.score - a.score
  )
  const result: AugmentItemSynergy[] = []
  const legalCandidates: typeof candidates = []
  for (const row of candidates) {
    if (
      planned.includes(row.itemId) ||
      legalCandidates.some((existing) => existing.itemId === row.itemId) ||
      ownsItemOrEvolution(bundle, state.currentItemIds, row.itemId) ||
      !canRecommendItem(bundle, state, row.itemId, [
        ...planned,
        ...legalCandidates.slice(0, 2).map((existing) => existing.itemId)
      ])
    )
      continue
    legalCandidates.push(row)
  }
  const hasEvidenceCandidate = legalCandidates.some((row) => row.conditional || row.observed)
  const poolForPick = hasEvidenceCandidate
    ? legalCandidates.filter((row) => row.conditional || row.observed)
    : legalCandidates
  const picked = poolForPick.slice(0, 2)
  // Keep an observed flagship mechanism item (e.g. 3003 Archangel's for Overflow) from being
  // crowded out of the 2-item cap by a lower-priority secondary item when 3+ family items are observed.
  const missedFlagship = poolForPick
    .slice(2)
    .find((row) => row.flagship && row.observed && !row.conditional)
  if (
    missedFlagship &&
    picked.length === 2 &&
    !picked[1].conditional &&
    !picked[1].flagship &&
    canRecommendItem(bundle, state, missedFlagship.itemId, [...planned, picked[0].itemId])
  ) {
    picked[1] = missedFlagship
  }
  for (const row of picked) {
    result.push({
      itemId: row.itemId,
      augmentId: row.augmentId,
      reason: row.reason,
      ...(row.origin ? { origin: row.origin } : {})
    })
  }
  return result
}
