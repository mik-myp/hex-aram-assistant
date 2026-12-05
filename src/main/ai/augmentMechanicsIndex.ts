import type { AugmentMeta, SeedBundle } from '@shared/types'

export const AUGMENT_MECHANICS = [
  'itemHaste', 'spellCrit', 'critAttack', 'onHitAttackSpeed', 'burnDot', 'manaScale', 'healthScale',
  'healShield', 'abilityHaste', 'sheenWeave', 'resistScale', 'lethalityBurst', 'vampSustain',
  'statConversion'
] as const

export type AugmentMechanic = (typeof AUGMENT_MECHANICS)[number]
export type AugmentMechanicVector = Record<AugmentMechanic, number>

/** Exact names retain the established eight-family synergy anchors at full confidence. */
export const AUGMENT_MECHANIC_ANCHORS: Record<AugmentMechanic, readonly string[]> = {
  itemHaste: ['尖端发明家', '装备大师'],
  spellCrit: ['珠光护手', '易损', '关键暴击', '灵魂虹吸', '小丑学院'],
  critAttack: ['亮出你的剑', '万用瞄准镜', '更万用的瞄准镜', '最万用的瞄准镜', '瞄准镜系列', '杀戮时间'],
  onHitAttackSpeed: ['双刀流', '虚幻武器', '台风', '嗡嗡怪兽', '点亮他们！', '双发快射', '踢踏舞', '狂暴'],
  burnDot: ['炼狱导管', '火上浇油', '双生火焰', '小蜜蜂！！！', '冰川增幅'],
  manaScale: ['溢流', '大法师', '由心及物', '蓝色屏障', '注魔'],
  healthScale: ['歌利亚巨人', '钢化你心', '坦克引擎', '重量级打击手', '决心'],
  healShield: ['死亡之环', '蛋白粉奶昔', '急救用具', '圣杯系', '巨像的勇气', '吸血习性'],
  abilityHaste: ['加速巫术', '面包系列', '尤里卡', '循环往复', '终极刷新', '终极唤醒', '奥术公理'],
  sheenWeave: ['升级：耀光', '秘术冲拳', '吸元秘术', '全能灵魂', '面包和黄油'],
  resistScale: ['坚如磐石', '顽强', '坦克引擎', '勇气'],
  lethalityBurst: ['玻璃大炮', '斩杀', '暗影疾奔', '残忍', '夜狩'],
  vampSustain: ['吸血习性', '渴血', '不朽'],
  statConversion: ['物理转魔法', '魔法转物理', '物法皆修', '亮出你的剑', '沃格勒特的巫师帽']
}

const RULES: Record<AugmentMechanic, RegExp> = {
  itemHaste: /装备急速|装备冷却|主动装备|装备技能冷却|装备.{0,8}冷却缩减/,
  spellCrit: /技能.{0,8}暴击|法术.{0,8}暴击|暴击.{0,8}技能|技能可以造成暴击/,
  critAttack: /普通攻击.{0,8}暴击|普攻.{0,8}暴击|攻击.{0,8}暴击|暴击.{0,5}(?:普通攻击|普攻|攻击)|普通攻击|普攻|攻击速度|攻速|攻击距离|射程/,
  onHitAttackSpeed: /攻击特效|on.?hit|每.{0,5}次攻击|攻击速度|攻速|普攻|虚幻武器|双刀|台风|攻击命中|攻击附带/,
  burnDot: /灼烧|灼伤|燃烧|持续.{0,8}伤害|持续伤害|折磨|点燃|灼热|炼狱/,
  manaScale: /法力|蓝量|法力值|法力回复|法力消耗/,
  healthScale: /生命值|最大生命|生命上限|体型|体积|生命回复/,
  healShield: /治疗|护盾|回复|生命偷取|全能吸血/,
  abilityHaste: /技能急速|基础技能.{0,8}冷却|基本技能.{0,8}冷却|冷却.{0,8}技能|技能.{0,8}冷却|刷新.{0,5}冷却|冷却.{0,5}刷新|再次施放|重复施放|自动施放/,
  sheenWeave: /咒刃|耀光|技能.{0,8}普攻|普攻.{0,8}技能|攻击.{0,8}施法|施法.{0,8}攻击/,
  resistScale: /护甲|魔法抗性|魔抗|伤害减免|减伤|韧性|承受伤害|双抗|免疫伤害|不可被选取|复活/,
  lethalityBurst: /穿甲|护甲穿透|魔法穿透|突进|冲刺|斩杀|击杀.{0,5}刷新|移动速度|移速|爆发伤害|真实伤害|额外物理伤害/,
  vampSustain: /吸血|生命偷取|全能吸血|法术吸血|击中.{0,5}治疗|造成伤害.{0,5}回复|伤害.{0,5}治疗/,
  statConversion: /转化|转换|变为|转为|适应之力|混合伤害|射程.{0,5}改变|攻击力.{0,5}法术强度/
}

const TAG_SIGNALS: Record<string, AugmentMechanic[]> = {
  tank: ['healthScale', 'resistScale'], haste: ['abilityHaste'], heal: ['healShield', 'vampSustain'],
  shield: ['healShield', 'resistScale'], mobility: ['lethalityBurst'], onhit: ['onHitAttackSpeed'],
  burn: ['burnDot'], crit: ['critAttack']
}
const normalized = (value: string): string => value.replace(/[\s！!：:、，,。]/g, '')
const emptyVector = (): AugmentMechanicVector =>
  Object.fromEntries(AUGMENT_MECHANICS.map(mechanic => [mechanic, 0])) as AugmentMechanicVector

/** Indexes the name, description, and maintained seed tags without inferring win-rate effects. */
export function deriveAugmentMechanics(augment: AugmentMeta): AugmentMechanicVector {
  const result = emptyVector()
  const named = normalized(augment.name)
  const description = `${augment.name} ${augment.desc}`
  const itemCooldownOnly = /装备急速|装备技能.{0,8}冷却|装备技能冷却/.test(description) &&
    !/技能急速|基础技能.{0,8}冷却|基本技能.{0,8}冷却/.test(description)
  for (const mechanic of AUGMENT_MECHANICS) {
    if (AUGMENT_MECHANIC_ANCHORS[mechanic].some(anchor => normalized(anchor) === named)) result[mechanic] = 1
    else if (RULES[mechanic].test(description) && !(mechanic === 'abilityHaste' && itemCooldownOnly)) result[mechanic] = 0.8
  }
  for (const tag of augment.tags) for (const mechanic of TAG_SIGNALS[tag] ?? []) {
    result[mechanic] = Math.max(result[mechanic], 0.5)
  }
  return result
}

export type AugmentMechanicsIndex = Readonly<Record<string, AugmentMechanicVector>>

export function buildAugmentMechanicsIndex(
  augments: Record<string, AugmentMeta> | SeedBundle['augments']
): AugmentMechanicsIndex {
  return Object.fromEntries(Object.entries(augments).map(([id, augment]) => [id, deriveAugmentMechanics(augment)]))
}

export function measureMechanicsCoverage(index: AugmentMechanicsIndex): {
  total: number; indexed: number; minimum: number; ratio: number; unindexedIds: string[]
} {
  const rows = Object.entries(index)
  const unindexedIds = rows.filter(([, vector]) => AUGMENT_MECHANICS.every(key => vector[key] === 0))
    .map(([id]) => id)
  const total = rows.length
  return { total, indexed: total - unindexedIds.length, minimum: Math.ceil(total * 0.78),
    ratio: total ? (total - unindexedIds.length) / total : 0, unindexedIds }
}
