import type { AugmentMeta, GameLiveState, SeedBundle } from '@shared/types'
import { AUGMENT_UPGRADE_BASES } from './augmentUpgradeCatalog'
import { completedItemIds, ownsItemOrEvolution } from './itemConstraints'

export interface OwnedItemSynergy {
  score: number
  label: string
  reason: string
  itemIds: string[]
}

const RULES = [
  {
    names: /尖端发明家|大师铸就/,
    ids: ['3084', '2502', '6692', '6610', '6655', '3107', '3190'],
    label: '⚡ 已有触发装联动',
    effect: '缩短装备冷却'
  },
  {
    names: /炼狱导管|易损|火上浇油/,
    ids: ['6653', '2503', '3068', '6664'],
    label: '⚡ 已有灼烧装联动',
    effect: '放大持续伤害'
  },
  {
    names: /溢流|由心及物|蓝色屏障/,
    ids: ['3003', '3040', '6657', '3004', '3042', '3119', '3121', '2526', '2530'],
    label: '⚡ 已有蓝量装联动',
    effect: '联动现有法力池'
  }
]

export function itemToAugmentSynergy(
  bundle: SeedBundle,
  state: GameLiveState,
  meta: AugmentMeta
): OwnedItemSynergy | undefined {
  const completed = completedItemIds(bundle, state.currentItemIds)
  const upgrade = AUGMENT_UPGRADE_BASES[meta.name]
  const upgradeCandidates =
    meta.name.startsWith('升级：中娅') && upgrade
      ? [...upgrade, '228002']
      : meta.name === '钢化你心' || meta.name === '时光发条：心之钢'
        ? ['3084']
        : upgrade
  const rule = RULES.find((row) => row.names.test(meta.name))
  const itemIds = (upgradeCandidates ?? rule?.ids ?? []).filter((id) =>
    ownsItemOrEvolution(bundle, completed, id)
  )
  if (!itemIds.length) return undefined
  const names = itemIds
    .slice(0, 2)
    .map((id) => bundle.items[id]?.name ?? id)
    .join('+')
  const label = upgradeCandidates ? '⚡ 已有底装·即刻升级' : rule!.label
  const effect = upgradeCandidates ? '即刻升级' : rule!.effect

  return {
    score: Math.min(1.6, 1 + itemIds.length * 0.3),
    itemIds,
    label,
    reason: `配已有【${names}】${effect}`
  }
}
