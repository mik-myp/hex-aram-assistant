import type { EffectiveBuildStyle } from '@shared/buildTypes'
import type { AugmentEffect } from '@shared/seedExtensions'
import type { SeedBundle } from '@shared/types'
import { upgradeItemEffect } from './augmentUpgradeCatalog'

/** Exact mechanism names are a compatibility fallback, never fabricated match statistics. */
const EXACT_EFFECTS: Record<string, AugmentEffect> = {
  亮出你的剑: { rangeChange: 'melee' },
  死之舞: { grantsSummonerSpells: ['与死亡共舞一曲', 'DanceWithDeath'] },
  沃格勒特的巫师帽: {
    requiredItems: ['3089', '3157'],
    givesItems: ['1058'],
    combinesInto: '228002',
    shiftsStyleTo: 'AP'
  },
  终极九头蛇: {
    requiredItems: ['3074', '3748', '6698'],
    givesItems: ['3077'],
    combinesInto: '226668',
    allowsExclusiveGroups: ['hydra']
  },
  超级九头蛇: { requiredItems: ['3074', '3748', '6698'], allowsExclusiveGroups: ['hydra'] },
  艾卡西亚的陷落: {
    requiredItems: ['3068', '6664'],
    givesItems: ['6660'],
    combinesInto: '223069',
    allowsExclusiveGroups: ['immolate']
  },
  钢化你心: { requiredItems: ['3084'] },
  珠光护手: { synergyTags: ['spellcrit'] },
  物理转魔法: { shiftsStyleTo: 'AP' },
  魔法转物理: { shiftsStyleTo: 'AD_CASTER' },
  万用瞄准镜: { rangeBonus: 100 },
  更万用的瞄准镜: { rangeBonus: 150 },
  最万用的瞄准镜: { rangeBonus: 90, rangeBonusMelee: 150 }
}
export function augmentEffect(bundle: SeedBundle, id: string): AugmentEffect {
  const name = bundle.augments[id]?.name
  const fallback = name ? EXACT_EFFECTS[name] : undefined
  const stored = bundle.augmentEffects?.[id]
  const effect = fallback && stored ? { ...fallback, ...stored } : (stored ?? fallback ?? {})
  const upgrade = upgradeItemEffect(name)
  return upgrade
    ? { ...effect, requiredItems: undefined, anyOfItems: undefined, ...upgrade }
    : effect
}
const SHEEN_BY_STYLE: Record<EffectiveBuildStyle, readonly string[]> = {
  AD_CRIT: ['3508', '3078', '2510'],
  AD_CASTER: ['3078', '3508', '2510'],
  AD_ONHIT: ['3078', '3508', '2510'],
  TANK: ['6662', '3078', '2510'],
  AP: ['3100', '2510'],
  SUPPORT: ['3100', '2510']
}

function preferredSheenItems(
  bundle: SeedBundle,
  heroId: string | undefined,
  style: EffectiveBuildStyle | undefined,
  candidates: readonly string[]
): string[] {
  const styleOrder = style ? [...SHEEN_BY_STYLE[style]] : []
  if (!heroId) return styleOrder
  const observed = (bundle.heroItems[heroId] ?? [])
    .filter(([itemId, games]) => candidates.includes(itemId) && games >= 5000)
    .sort((a, b) => b[1] - a[1])
  if (!observed.length) return styleOrder
  // When explicitly on AP/AD_CRIT/TANK and a style-native Sheen item is heavily built, prefer it;
  // otherwise follow the champion's own #1 observed Sheen item (e.g., Dusk & Dawn 2510 on Xin Zhao/Voli/Jax/Ekko).
  const stylePreferred =
    style === 'AP' || style === 'SUPPORT'
      ? observed.filter(([id]) => id === '3100' || id === '2510')
      : style === 'AD_CRIT'
        ? observed.filter(([id]) => id === '3508')
        : []
  const ranked = [...stylePreferred, ...observed].map(([id]) => id)
  return [...new Set([...ranked, ...styleOrder])]
}

export function pickedItemRequirements(
  bundle: SeedBundle,
  picked: string[],
  owned: Set<string>,
  enemyMagicShare = 0.5,
  style?: EffectiveBuildStyle,
  heroId?: string
) {
  const required: Array<{ itemId: string; reason: string }> = []
  const free = new Set<string>()
  for (const id of picked) {
    const effect = augmentEffect(bundle, id)
    const augName = bundle.augments[id]?.name ?? ''
    for (const item of effect.laterFreeItems ?? []) free.add(item)
    if (effect.combinesInto && owned.has(effect.combinesInto)) continue
    for (const item of effect.requiredItems ?? []) {
      if (augName.startsWith('升级：中娅') && item === '3157' && owned.has('228002')) continue
      required.push({ itemId: item, reason: `【${augName}】必需装（机制）` })
    }
    if (effect.anyOfItems?.length && !effect.anyOfItems.some((item) => owned.has(item))) {
      const preferredList =
        augName === '升级：献祭'
          ? [enemyMagicShare >= 0.55 ? '6664' : '3068']
          : augName === '升级：耀光'
            ? preferredSheenItems(bundle, heroId, style, effect.anyOfItems)
            : []
      const itemId = [...preferredList, ...effect.anyOfItems].find((item): item is string =>
        Boolean(item && bundle.items[item])
      )
      if (itemId) required.push({ itemId, reason: `【${augName}】任选升级装（机制）` })
    }
  }
  return { required, free }
}
