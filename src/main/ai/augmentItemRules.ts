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
  珠光护手: { synergyTags: ['spellcrit'] },
  物理转魔法: { shiftsStyleTo: 'AP' },
  魔法转物理: { shiftsStyleTo: 'AD_CASTER' },
  万用瞄准镜: { rangeBonus: 100 },
  更万用的瞄准镜: { rangeBonus: 150 },
  最万用的瞄准镜: { rangeBonus: 90, rangeBonusMelee: 150 }
}
export function augmentEffect(bundle: SeedBundle, id: string): AugmentEffect {
  const name = bundle.augments[id]?.name
  const effect = bundle.augmentEffects?.[id] ?? EXACT_EFFECTS[name] ?? {}
  const upgrade = upgradeItemEffect(name)
  return upgrade
    ? { ...effect, requiredItems: undefined, anyOfItems: undefined, ...upgrade }
    : effect
}
export function pickedItemRequirements(
  bundle: SeedBundle,
  picked: string[],
  owned: Set<string>,
  enemyMagicShare = 0.5
) {
  const required: Array<{ itemId: string; reason: string }> = []
  const free = new Set<string>()
  for (const id of picked) {
    const effect = augmentEffect(bundle, id)
    for (const item of effect.laterFreeItems ?? []) free.add(item)
    if (effect.combinesInto && owned.has(effect.combinesInto)) continue
    for (const item of effect.requiredItems ?? [])
      required.push({ itemId: item, reason: `【${bundle.augments[id]?.name}】必需装（机制）` })
    if (effect.anyOfItems?.length && !effect.anyOfItems.some((item) => owned.has(item))) {
      const preferred =
        bundle.augments[id]?.name === '升级：献祭'
          ? enemyMagicShare >= 0.55
            ? '6664'
            : '3068'
          : undefined
      const itemId = [preferred, ...effect.anyOfItems].find((item): item is string =>
        Boolean(item && bundle.items[item])
      )
      if (itemId)
        required.push({ itemId, reason: `【${bundle.augments[id]?.name}】任选升级装（机制）` })
    }
  }
  return { required, free }
}
