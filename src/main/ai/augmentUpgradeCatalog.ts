import type { AugmentEffect } from '@shared/seedExtensions'
import { SHEEN_COMPLETE_ITEM_IDS } from '@shared/seedMechanics'

/** Seed-verified base IDs shared by requirements, scoring, and previews. */
export const AUGMENT_UPGRADE_BASES: Readonly<Record<string, readonly string[]>> = {
  '升级：中娅': ['3157'],
  '升级：中娅沙漏': ['3157'],
  '升级：收集者': ['6676'],
  '升级：无尽之刃': ['3031'],
  '升级：花晓之剑': ['124011'],
  '升级：耀光': SHEEN_COMPLETE_ITEM_IDS,
  '升级：贪欲九头蛇': ['3074'],
  '升级：焚天': ['6610'],
  '升级：死亡之舞': ['6333'],
  '升级：风暴狂涌': ['4646'],
  '升级：献祭': ['3068', '6664'],
  '升级：狂妄': ['126697']
}

export function upgradeItemEffect(name: string): AugmentEffect | undefined {
  const bases = AUGMENT_UPGRADE_BASES[name]
  return bases
    ? bases.length > 1
      ? { anyOfItems: [...bases] }
      : { requiredItems: [...bases] }
    : undefined
}
