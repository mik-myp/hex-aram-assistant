import type { EffectiveBuildStyle, SeedBundle } from '@shared/types'
import { resolveBaseItemId } from '@shared/seedMechanics'

/** The counter category describes the incoming damage, not the item's effect. */
export function defenseBenefit(bundle: SeedBundle, rawId: string, incoming: 'armor' | 'mr') {
  const id = resolveBaseItemId(rawId)
  if (id === '6673' || id === '3053') return '低血护盾'
  if (id === '3157') return '主动凝滞'
  if (id === '3102') return '魔抗和法术护盾'
  if (id === '3814') return '法术护盾'
  if (id === '6333') return '护甲和延迟承伤'
  if (id === '3190') return '双抗和团队护盾'
  if (id === '3107') return '延迟群体治疗'
  if (id === '3302') return '普攻叠加双抗'
  if (id === '3156' && incoming === 'mr') return '魔抗和低血魔法护盾'
  const rule = bundle.itemConstraints?.[id]
  const types = bundle.items[id]?.types ?? []
  if (incoming === 'armor' && (rule?.armor || types.includes('Armor'))) return '护甲'
  if (
    incoming === 'mr' &&
    (rule?.mr || types.includes('SpellBlock') || types.includes('MagicResist'))
  )
    return '魔抗'
  return undefined
}

type CounterCategory =
  | 'antiHeal'
  | 'antiShield'
  | 'penetration'
  | 'health'
  | 'armor'
  | 'mr'
  | 'peel'
  | 'qss'
type StyleCandidates = Record<EffectiveBuildStyle, readonly string[]>

/** Functional exceptions are scoped to each route; order is used only without hero observations. */
export const COUNTER_ITEMS: Record<CounterCategory, StyleCandidates> = {
  antiHeal: {
    AP: ['3165'],
    AD_CRIT: ['3033'],
    AD_ONHIT: ['3033', '6609'],
    AD_CASTER: ['6609', '3033'],
    TANK: ['3075'],
    SUPPORT: ['3165']
  },
  antiShield: {
    AP: [],
    AD_CRIT: ['6695'],
    AD_ONHIT: ['6695'],
    AD_CASTER: ['6695'],
    TANK: [],
    SUPPORT: []
  },
  penetration: {
    AP: ['3135', '3137', '8010'],
    AD_CRIT: ['3036', '3033'],
    AD_ONHIT: ['3302', '3036', '3071'],
    AD_CASTER: ['6694', '3071', '3036'],
    TANK: [],
    SUPPORT: []
  },
  health: {
    AP: ['6653'],
    AD_CRIT: ['3153', '3036'],
    AD_ONHIT: ['3153', '6672'],
    AD_CASTER: ['3153', '3071'],
    TANK: [],
    SUPPORT: []
  },
  armor: {
    AP: ['3157'],
    AD_CRIT: ['6673', '6333'],
    AD_ONHIT: ['6333', '6673'],
    AD_CASTER: ['6333', '3053', '3814'],
    TANK: ['3143', '3075', '3110', '2502'],
    SUPPORT: ['3190', '3157']
  },
  mr: {
    AP: ['3102'],
    AD_CRIT: ['3091', '3139', '3156'],
    AD_ONHIT: ['3091', '3156'],
    AD_CASTER: ['3814', '3156'],
    TANK: ['2504', '3065', '4401', '8020'],
    SUPPORT: ['3190', '3107']
  },
  peel: {
    AP: [],
    AD_CRIT: [],
    AD_ONHIT: [],
    AD_CASTER: [],
    TANK: ['3109', '3190'],
    SUPPORT: ['3190', '3107']
  },
  qss: {
    AP: [],
    AD_CRIT: ['3139'],
    AD_ONHIT: ['3139'],
    AD_CASTER: ['3139'],
    TANK: [],
    SUPPORT: []
  }
}
