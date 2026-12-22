import type { ItemMeta, SeedBundle } from '@shared/types'
import type { ItemConstraint } from '@shared/seedExtensions'

export const ITEM_FEATURES = [
  'ap',
  'ad',
  'crit',
  'attackSpeed',
  'onHit',
  'haste',
  'health',
  'armor',
  'mr',
  'mana',
  'lifesteal',
  'spellvamp',
  'healShieldPower',
  'burn',
  'sheen',
  'lethality',
  'armorPenPct',
  'magicPenPct',
  'maxHpDamage',
  'antiHeal',
  'antiShield',
  'activeOrProcCd',
  'standaloneStarter',
  'multiplierCap'
] as const

export type ItemFeature = (typeof ITEM_FEATURES)[number]
export type ItemFeatureVector = Record<ItemFeature, number>

const TYPE_FEATURES: Partial<Record<string, ItemFeature[]>> = {
  SpellDamage: ['ap'],
  Damage: ['ad'],
  CriticalStrike: ['crit'],
  AttackSpeed: ['attackSpeed'],
  OnHit: ['onHit'],
  AbilityHaste: ['haste'],
  CooldownReduction: ['haste'],
  Health: ['health'],
  Armor: ['armor'],
  SpellBlock: ['mr'],
  MagicResist: ['mr'],
  Mana: ['mana'],
  ManaRegen: ['mana'],
  LifeSteal: ['lifesteal'],
  SpellVamp: ['spellvamp'],
  Active: ['activeOrProcCd'],
  ArmorPenetration: ['lethality']
}

const TEXT_FEATURES: Array<[ItemFeature, RegExp]> = [
  ['ap', /法术强度|法强/],
  ['ad', /攻击力/],
  ['crit', /暴击几率|暴击伤害|暴击/],
  ['attackSpeed', /攻击速度|攻速/],
  ['onHit', /攻击特效|附带.{0,8}伤害|攻击命中/],
  ['haste', /技能急速|装备急速|冷却缩减|技能冷却/],
  ['health', /生命值|最大生命|生命回复/],
  ['armor', /护甲/],
  ['mr', /魔法抗性|魔抗/],
  ['mana', /法力值|法力回复|最大法力|蓝量/],
  ['lifesteal', /生命偷取|生命窃取|全能吸血|lifesteal/i],
  ['spellvamp', /法术吸血|spell.?vamp/i],
  ['healShieldPower', /治疗和护盾强度|治疗效果.{0,8}提升|护盾强度.{0,8}提升/],
  ['burn', /灼烧|灼伤|燃烧|每秒.{0,8}伤害/],
  ['sheen', /咒刃|耀光/],
  ['lethality', /穿甲|护甲穿透|物理穿透/],
  ['armorPenPct', /(?:护甲穿透|穿甲).{0,8}\d+\s*%|\d+\s*%.{0,8}(?:护甲穿透|穿甲)/],
  ['magicPenPct', /(?:法术穿透|魔法穿透).{0,8}\d+\s*%|\d+\s*%.{0,8}(?:法术穿透|魔法穿透)/],
  ['maxHpDamage', /(?:最大|当前)生命值.{0,12}(?:伤害|百分比)|\d+\s*%.{0,8}最大生命值.{0,8}伤害/],
  ['antiHeal', /重伤|降低治疗效果|降低生命回复|grievous wounds/i],
  [
    'antiShield',
    /破盾|破除护盾|护盾.{0,8}(?:穿透|摧毁|移除|削减|降低)|(?:穿透|摧毁|移除|削减|降低).{0,8}护盾/
  ],
  ['activeOrProcCd', /主动.{0,8}冷却|装备技能|触发.{0,8}冷却|内置冷却/],
  [
    'multiplierCap',
    /额外(?:攻击力|生命值|法力值|法术强度|护甲).{0,18}(?:技能急速|攻击力|法强|护甲)|相当于.{0,12}%额外|(?:至多|提升|提高)\s*\d+\s*%(?:攻击力|法术强度)|法术强度.{0,8}提升\s*\d+\s*%|暴击伤害.{0,8}提升\s*\d+\s*%|每\s*1\s*%暴击/
  ]
]

const text = (item: ItemMeta): string =>
  `${item.name} ${item.brief} ${item.fullDesc}`.replace(/<[^>]*>/g, ' ')

function emptyVector(): ItemFeatureVector {
  return Object.fromEntries(ITEM_FEATURES.map((feature) => [feature, 0])) as ItemFeatureVector
}

/** Extracts bounded 0..1 signals from bundled item tags, text, and measured constraints. */
export function deriveItemFeatures(item: ItemMeta, constraint?: ItemConstraint): ItemFeatureVector {
  const result = emptyVector()
  const set = (feature: ItemFeature, weight: number): void => {
    result[feature] = Math.max(result[feature], weight)
  }
  const description = text(item)
  for (const type of item.types) for (const feature of TYPE_FEATURES[type] ?? []) set(feature, 0.55)
  for (const [feature, pattern] of TEXT_FEATURES) if (pattern.test(description)) set(feature, 0.85)
  const measured: Array<[ItemFeature, number | undefined]> = [
    ['ap', constraint?.ap],
    ['ad', constraint?.ad],
    ['health', constraint?.hp],
    ['armor', constraint?.armor],
    ['mr', constraint?.mr]
  ]
  for (const [feature, value] of measured) if (value && value > 0) set(feature, 1)
  if (constraint?.hasCrit) set('crit', 1)
  if (constraint?.hasOnHit) set('onHit', 1)
  if (constraint?.hasHeal) set('lifesteal', 0.8)
  if (constraint?.hasAntiHeal) set('antiHeal', 1)
  if (['3084', '2502', '6692', '6610', '6655', '3107', '3190'].includes(item.id))
    set('activeOrProcCd', 1)
  const coreSignals = [
    'ap',
    'ad',
    'crit',
    'attackSpeed',
    'onHit',
    'haste',
    'health',
    'armor',
    'mr',
    'mana'
  ].filter((feature) => result[feature as ItemFeature] > 0).length
  if (['2517', '2501', '3089', '3031'].includes(item.id)) set('multiplierCap', 0.9)
  if (
    item.totalGold >= 2000 &&
    item.totalGold <= 3450 &&
    coreSignals >= 2 &&
    result.multiplierCap < 0.85
  )
    set('standaloneStarter', 0.65)
  if (result.multiplierCap > 0) set('multiplierCap', Math.max(result.multiplierCap, 0.9))
  return result
}

interface CacheEntry {
  items: SeedBundle['items']
  constraints: SeedBundle['itemConstraints']
  index: Readonly<Record<string, ItemFeatureVector>>
}
const cache = new WeakMap<SeedBundle, CacheEntry>()

/** One indexed vector per item; replacement of either source table invalidates the bundle cache. */
export function buildItemFeatureIndex(
  bundle: SeedBundle
): Readonly<Record<string, ItemFeatureVector>> {
  const previous = cache.get(bundle)
  if (previous?.items === bundle.items && previous.constraints === bundle.itemConstraints)
    return previous.index
  const index: Record<string, ItemFeatureVector> = {}
  for (const [id, item] of Object.entries(bundle.items)) {
    index[id] = deriveItemFeatures(item, bundle.itemConstraints?.[id])
  }
  cache.set(bundle, { items: bundle.items, constraints: bundle.itemConstraints, index })
  return index
}
