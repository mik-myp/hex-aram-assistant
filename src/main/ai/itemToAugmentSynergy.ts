import type { AugmentMeta, GameLiveState, SeedBundle } from '@shared/types'
import {
  deriveAugmentMechanics,
  NEUTRAL_MECHANIC_AUGMENT_REASONS,
  type AugmentMechanic
} from './augmentMechanicsIndex'
import { AUGMENT_UPGRADE_BASES } from './augmentUpgradeCatalog'
import { buildItemFeatureIndex, type ItemFeature } from './itemFeatureIndex'
import { completedItemIds, ownsItemOrEvolution } from './itemConstraints'

export interface OwnedItemSynergy {
  score: number
  label: string
  reason: string
  itemIds: string[]
  immediateUpgrade?: boolean
}

const RULES = [
  {
    names: /尖端发明家|大师铸就/,
    ids: [
      '3084',
      '2502',
      '6692',
      '6610',
      '6655',
      '3107',
      '3190',
      '3157',
      '3102',
      '3814',
      '3222',
      '3083',
      '6662',
      '3078',
      '3100'
    ],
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
    ids: ['3003', '3040', '6657', '3004', '3042', '3119', '3121', '2526', '2530', '3118', '6655'],
    label: '⚡ 已有蓝量装联动',
    effect: '联动现有法力池'
  },
  {
    names: /大法师/,
    ids: ['4628', '4629', '2503', '3118', '3161', '6696', '3071', '3508', '6675', '3110', '6617'],
    label: '⚡ 已有高急速装联动',
    effect: '堆高技能急速触发双技能互刷'
  }
]

interface ReverseVectorChannel {
  mechanic: AugmentMechanic
  features: readonly ItemFeature[]
  label: string
  effect: string
}

const REVERSE_VECTOR_CHANNELS: readonly ReverseVectorChannel[] = [
  {
    mechanic: 'critAttack',
    features: ['crit'],
    label: '⚡ 已有暴击装放大',
    effect: '放大暴击收益'
  },
  {
    mechanic: 'spellCrit',
    features: ['crit', 'ap'],
    label: '⚡ 已有爆发装放大',
    effect: '放大技能暴击爆发'
  },
  {
    mechanic: 'onHitAttackSpeed',
    features: ['onHit', 'attackSpeed'],
    label: '⚡ 已有特效攻速联动',
    effect: '高频触发普攻特效'
  },
  {
    mechanic: 'healthScale',
    features: ['health'],
    label: '⚡ 已有高血装联动',
    effect: '吃满当前生命值基数'
  },
  {
    mechanic: 'resistScale',
    features: ['armor', 'mr'],
    label: '⚡ 已有双抗装联动',
    effect: '放大当前抗性收益'
  },
  {
    mechanic: 'healShield',
    features: ['healShieldPower'],
    label: '⚡ 已有疗盾装放大',
    effect: '放大治疗与护盾强度'
  },
  {
    mechanic: 'burnDot',
    features: ['burn'],
    label: '⚡ 已有灼烧装联动',
    effect: '叠加持续灼烧伤害'
  },
  {
    mechanic: 'manaScale',
    features: ['mana'],
    label: '⚡ 已有蓝量装联动',
    effect: '转化现有法力池'
  },
  {
    mechanic: 'lethalityBurst',
    features: ['lethality'],
    label: '⚡ 已有穿甲装放大',
    effect: '放大物理爆发斩杀'
  },
  {
    mechanic: 'sheenWeave',
    features: ['sheen'],
    label: '⚡ 已有咒刃装联动',
    effect: '高频衔接咒刃触发'
  }
]

const STARTER_FEATURE_HINTS: Readonly<
  Record<string, { mechanic: AugmentMechanic; label: string }>
> = {
  '3802': { mechanic: 'manaScale', label: '⚡ 契合遗失的章节' },
  '3112': { mechanic: 'apScale', label: '⚡ 契合守护者法球' },
  '1038': { mechanic: 'critAttack', label: '⚡ 契合暴风之剑' },
  '1018': { mechanic: 'critAttack', label: '⚡ 契合暴击散件' },
  '1043': { mechanic: 'onHitAttackSpeed', label: '⚡ 契合攻速散件' },
  '3134': { mechanic: 'lethalityBurst', label: '⚡ 契合锯齿短匕' },
  '2051': { mechanic: 'healthScale', label: '⚡ 契合守护者号角' },
  '1011': { mechanic: 'healthScale', label: '⚡ 契合巨人腰带' },
  '3114': { mechanic: 'healShield', label: '⚡ 契合禁忌雕像' }
}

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
  const exactItemIds = (upgradeCandidates ?? rule?.ids ?? []).filter((id) =>
    ownsItemOrEvolution(bundle, completed, id)
  )
  if (exactItemIds.length) {
    const names = exactItemIds
      .slice(0, 2)
      .map((id) => bundle.items[id]?.name ?? id)
      .join('+')
    if (meta.name === '钢化你心') {
      const stacks = Number(/(\d+)\s*层/.exec(meta.desc ?? '')?.[1]) || 300
      return {
        score: 0.95,
        itemIds: exactItemIds,
        label: '⚡ 已有心之钢·层数未知',
        reason: `已有【${names}】，任务需 ${stacks} 层（层数未知）`
      }
    }
    const isImmediateUpgrade = Boolean(upgradeCandidates)
    const label = isImmediateUpgrade ? '⚡ 已有底装·即刻升级' : rule!.label
    const effect = isImmediateUpgrade ? '即刻升级' : rule!.effect
    return {
      score: isImmediateUpgrade
        ? Math.min(2.2, 1.5 + exactItemIds.length * 0.4)
        : Math.min(1.6, 1 + exactItemIds.length * 0.3),
      itemIds: exactItemIds,
      label,
      reason: `配已有【${names}】${effect}`,
      ...(isImmediateUpgrade ? { immediateUpgrade: true } : {})
    }
  }

  // Neutral / random-box augments have no fixed equipment synergy.
  if (NEUTRAL_MECHANIC_AUGMENT_REASONS[meta.name]) return undefined

  const mechanics = deriveAugmentMechanics(meta)

  // General reverse vector synergy across all completed items (Option B: calibrated moderate weight).
  if (completed.length > 0) {
    const features = buildItemFeatureIndex(bundle)
    let best: { channel: ReverseVectorChannel; strength: number; matchingIds: string[] } | undefined
    for (const channel of REVERSE_VECTOR_CHANNELS) {
      const augWeight = mechanics[channel.mechanic] ?? 0
      if (augWeight < 0.7) continue
      const matchingIds: string[] = []
      let itemStrength = 0
      for (const id of completed) {
        const vec = features[id]
        if (!vec) continue
        // Avoid matching pure AP items to spellCrit unless the augment itself is strong spellCrit + >=2 items,
        // and require explicit crit/feature presence on owned items.
        const featVal =
          channel.mechanic === 'spellCrit'
            ? Math.max(vec.crit, vec.ap * 0.65)
            : Math.max(...channel.features.map((f) => vec[f] ?? 0))
        if (featVal >= 0.75) {
          matchingIds.push(id)
          itemStrength += featVal
        }
      }
      if (matchingIds.length === 0) continue
      const scoreStrength = augWeight * Math.min(2.2, itemStrength)
      if (scoreStrength >= 0.85 && (!best || scoreStrength > best.strength)) {
        best = { channel, strength: scoreStrength, matchingIds }
      }
    }
    if (best) {
      const names = best.matchingIds
        .slice(0, 2)
        .map((id) => bundle.items[id]?.name ?? id)
        .join('+')
      // Calibrated moderate bonus (0.7..1.3) so strong cross-style pivots in 1-3 items stay competitive
      const bonus = Number(Math.min(1.3, 0.55 + best.matchingIds.length * 0.35).toFixed(2))
      return {
        score: bonus,
        itemIds: best.matchingIds,
        label: best.channel.label,
        reason: `配已有【${names}】${best.channel.effect}`
      }
    }
    return undefined
  }

  // At 0 completed items, recognize unambiguous directional starter components gently (+0.5).
  for (const id of state.currentItemIds) {
    const hint = STARTER_FEATURE_HINTS[id]
    if (!hint) continue
    if ((mechanics[hint.mechanic] ?? 0) >= 0.75) {
      const itemName = bundle.items[id]?.name ?? id
      return {
        score: 0.5,
        itemIds: [id],
        label: hint.label,
        reason: `与开局散件【${itemName}】方向契合`
      }
    }
  }
  return undefined
}
