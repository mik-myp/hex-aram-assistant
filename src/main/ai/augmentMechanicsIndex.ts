import type { AugmentMeta, SeedBundle } from '@shared/types'

export const AUGMENT_MECHANICS = [
  'itemHaste',
  'spellCrit',
  'critAttack',
  'onHitAttackSpeed',
  'burnDot',
  'manaScale',
  'healthScale',
  'healShield',
  'abilityHaste',
  'sheenWeave',
  'resistScale',
  'lethalityBurst',
  'vampSustain',
  'statConversion',
  'apScale',
  'adScale'
] as const

export type AugmentMechanic = (typeof AUGMENT_MECHANICS)[number]
export type AugmentMechanicVector = Record<AugmentMechanic, number>

/** Exact names retain the established eight-family synergy anchors at full confidence. */
export const AUGMENT_MECHANIC_ANCHORS: Record<AugmentMechanic, readonly string[]> = {
  itemHaste: ['尖端发明家', '大师铸就'],
  spellCrit: ['珠光护手', '珠光手镯', '易损'],
  critAttack: [
    '关键暴击',
    '灵魂虹吸',
    '亮出你的剑',
    '万用瞄准镜',
    '更万用的瞄准镜',
    '最万用的瞄准镜',
    '杀戮时间到了',
    '升级：收集者',
    '狂热者',
    '大腕'
  ],
  onHitAttackSpeed: [
    '双刀流',
    '虚幻武器',
    '台风',
    '嗡嗡怪兽',
    '点亮他们！',
    '双发快射',
    '踢踏舞',
    '战争交响乐',
    '狂热者',
    '海克斯科技龙魂'
  ],
  burnDot: ['炼狱导管', '易损', '火上浇油', '双生火焰', '小蜜蜂！！！', '升级：献祭'],
  manaScale: ['溢流', '由心及物', '蓝色屏障', '注魔'],
  healthScale: [
    '歌利亚巨人',
    '钢化你心',
    '坦克引擎',
    '重量级打击手',
    '不动如山',
    '升级：献祭',
    '艾卡西亚的陷落',
    '豪猪',
    '终极九头蛇',
    '升级：焚天'
  ],
  healShield: ['死亡之环', '蛋白粉奶昔', '急救用具', '巨像的勇气'],
  // Skill-triggered effects benefit from cast frequency; this does not claim that haste reduces a proc's own cooldown.
  abilityHaste: [
    '大法师',
    '尤里卡',
    '循环往复',
    '无限循环往复',
    '终极刷新',
    '终极唤醒',
    '奥术公理',
    '面包和黄油',
    '面包和果酱',
    '面包和奶酪',
    '全凭身法',
    '缩小引擎',
    '急速之追求',
    '叠角龙',
    '炽烈黎明',
    '三重射击',
    '地形专家',
    '精怪魔法',
    '惊惧',
    '连锁反应',
    '反冲',
    '纯粹主义者 - 术师'
  ],
  sheenWeave: ['升级：耀光', '秘术冲拳', '吸元秘术', '面包和黄油', '邦！'],
  resistScale: ['坦克引擎', '狂徒豪气', '不动如山', '升级：献祭', '豪猪', '装甲冲击', '超坚定风采'],
  lethalityBurst: ['玻璃大炮', '暗影疾奔', '残忍', '夜狩', '有始有终', '升级：收集者', '小丑学院'],
  vampSustain: ['渴血', '灵魂虹吸', '战争交响乐', '升级：贪欲九头蛇', '终极九头蛇', '升级：焚天'],
  statConversion: [
    '物理转魔法',
    '魔法转物理',
    '物法皆修',
    '纯粹主义者 - 术师',
    '大腕',
    '亮出你的剑',
    '沃格勒特的巫师帽',
    '艾卡西亚的陷落'
  ],
  apScale: ['巫师式思考', '巫妖大脑', '超凡邪恶'],
  adScale: ['大力']
}

/** Explicit exclusions outrank text rules/tags: no fixed equipment direction can be inferred. */
export const NEUTRAL_MECHANIC_AUGMENT_REASONS: Readonly<Record<string, string>> = {
  全能龙魂: '随机龙魂，无法预判具体属性',
  '质变：黄金阶': '随机替换强化符文',
  '质变：棱彩阶': '随机替换强化符文',
  '质变：混沌': '随机强化符文',
  潘朵拉的盒子: '随机重掷全部强化符文，转化措辞不代表属性转换',
  捐赠: '纯金币奖励',
  '属性！': '随机属性铁砧',
  '属性叠属性！': '随机属性铁砧',
  '属性叠属性叠属性！': '随机属性铁砧',
  海牛阿福的勇士: '任务奖励混合属性金铲铲，不绑定固定属性路线',
  命运之武器: '强化玩家自行选择的首件装备，不指定属性路线',
  过量延伸者: '回城加农炮机制，与商店装备无固定联动',
  鲨鱼诱饵: '阵亡后的鲨鱼机制，无固定装备方向',
  吵闹鬼: '替换召唤师技能',
  转得我眩晕了: '替换召唤师技能',
  '罪恶快感！': '替换召唤师技能',
  黄铜爆音: '替换召唤师技能',
  死之舞: '替换召唤师技能',
  '王中王，靴中靴': '随机升级靴子任务，不绑定固定属性路线',
  '升级：兹若特传送门': '新上线海斗强化，暂不假定固定出装联动',
  黑切联盟: '新上线海斗强化，暂不假定固定出装联动',
  或杀或死: '新上线海斗强化，暂不假定固定出装联动',
  一饮而尽: '新上线海斗强化，暂不假定固定出装联动',
  欲速则不达: '新上线海斗强化，暂不假定固定出装联动',
  又快又狠: '新上线海斗强化，暂不假定固定出装联动',
  '升级：冥火之拥': '新上线海斗强化，暂不假定固定出装联动',
  多兰的最铁粉丝: '新上线海斗强化，暂不假定固定出装联动',
  '升级：激发之匣': '新上线海斗强化，暂不假定固定出装联动',
  真正的永恒: '新上线海斗强化，暂不假定固定出装联动',
  海克斯核心: '新上线海斗强化，暂不假定固定出装联动',
  主玩打野之精魄: '新上线海斗强化，暂不假定固定出装联动',
  拱火诱饵: '新上线海斗强化，暂不假定固定出装联动',
  召唤师的游猎: '新上线海斗强化，暂不假定固定出装联动'
}
export const NEUTRAL_MECHANIC_AUGMENT_NAMES: ReadonlySet<string> = new Set(
  Object.keys(NEUTRAL_MECHANIC_AUGMENT_REASONS)
)

const RULES: Record<AugmentMechanic, RegExp> = {
  itemHaste: /装备急速|装备冷却|主动装备|装备技能冷却|装备.{0,8}冷却缩减/,
  spellCrit: /技能.{0,8}暴击|法术.{0,8}暴击|暴击.{0,8}技能|技能可以造成暴击/,
  critAttack:
    /普通攻击.{0,8}暴击|普攻.{0,8}暴击|攻击.{0,8}暴击|暴击.{0,5}(?:普通攻击|普攻|攻击)|普通攻击|普攻|攻击速度|攻速|攻击距离|射程/,
  onHitAttackSpeed:
    /攻击特效|on.?hit|每.{0,5}次攻击|攻击速度|攻速|普攻|虚幻武器|双刀|台风|攻击命中|攻击附带/,
  burnDot: /灼烧|灼伤|燃烧|持续.{0,8}伤害|持续伤害|折磨|点燃|灼热|炼狱/,
  manaScale: /法力|蓝量|法力值|法力回复|法力消耗/,
  healthScale: /生命值|最大生命|生命上限|体型|体积|生命回复/,
  healShield: /治疗|护盾|回复|生命偷取|全能吸血/,
  abilityHaste:
    /技能急速|基础技能.{0,8}冷却|基本技能.{0,8}冷却|冷却.{0,8}技能|技能.{0,8}冷却|刷新.{0,5}冷却|冷却.{0,5}刷新|再次施放|重复施放|自动施放/,
  sheenWeave: /咒刃|耀光|技能.{0,8}普攻|普攻.{0,8}技能|攻击.{0,8}施法|施法.{0,8}攻击/,
  resistScale: /护甲|魔法抗性|魔抗|伤害减免|减伤|韧性|承受伤害|双抗|免疫伤害|不可被选取|复活/,
  lethalityBurst:
    /穿甲|护甲穿透|魔法穿透|突进|冲刺|斩杀|击杀.{0,5}刷新|移动速度|移速|爆发伤害|真实伤害|额外物理伤害/,
  vampSustain: /吸血|生命偷取|全能吸血|法术吸血|击中.{0,5}治疗|造成伤害.{0,5}回复|伤害.{0,5}治疗/,
  statConversion: /转化|转换|变为|转为|适应之力|混合伤害|射程.{0,5}改变|攻击力.{0,5}法术强度/,
  apScale: /(?:获得|提供|叠加).{0,12}(?:法术强度|法强)/,
  adScale: /(?:获得|提供|叠加).{0,12}攻击力/
}

const TAG_SIGNALS: Record<string, AugmentMechanic[]> = {
  tank: ['healthScale', 'resistScale'],
  haste: ['abilityHaste'],
  heal: ['healShield', 'vampSustain'],
  shield: ['healShield', 'resistScale'],
  mobility: ['lethalityBurst'],
  onhit: ['onHitAttackSpeed'],
  burn: ['burnDot'],
  crit: ['critAttack']
}
const normalized = (value: string): string => value.replace(/[\s！!：:、，,。]/g, '')
const emptyVector = (): AugmentMechanicVector =>
  Object.fromEntries(AUGMENT_MECHANICS.map((mechanic) => [mechanic, 0])) as AugmentMechanicVector

/** Indexes the name, description, and maintained seed tags without inferring win-rate effects. */
const derivedMechanicCache = new WeakMap<AugmentMeta, AugmentMechanicVector>()

export function deriveAugmentMechanics(augment: AugmentMeta): AugmentMechanicVector {
  const cached = derivedMechanicCache.get(augment)
  if (cached) return cached
  const result = emptyVector()
  if (NEUTRAL_MECHANIC_AUGMENT_NAMES.has(augment.name)) return result
  const named = normalized(augment.name)
  const description = `${augment.name} ${augment.desc}`
  const itemCooldownOnly =
    /装备急速|装备技能.{0,8}冷却|装备技能冷却/.test(description) &&
    !/技能急速|基础技能.{0,8}冷却|基本技能.{0,8}冷却/.test(description)
  for (const mechanic of AUGMENT_MECHANICS) {
    if (AUGMENT_MECHANIC_ANCHORS[mechanic].some((anchor) => normalized(anchor) === named))
      result[mechanic] = 1
    else if (
      RULES[mechanic].test(description) &&
      !(mechanic === 'abilityHaste' && itemCooldownOnly)
    )
      result[mechanic] = 0.8
  }
  for (const tag of augment.tags)
    for (const mechanic of TAG_SIGNALS[tag] ?? []) {
      result[mechanic] = Math.max(result[mechanic], 0.5)
    }
  derivedMechanicCache.set(augment, result)
  return result
}

export type AugmentMechanicsIndex = Readonly<Record<string, AugmentMechanicVector>>
const neutralIdsByIndex = new WeakMap<AugmentMechanicsIndex, ReadonlySet<string>>()
const indexCache = new WeakMap<
  Record<string, AugmentMeta>,
  { size: number; index: AugmentMechanicsIndex }
>()

export function buildAugmentMechanicsIndex(
  augments: Record<string, AugmentMeta> | SeedBundle['augments']
): AugmentMechanicsIndex {
  const entries = Object.entries(augments)
  const cached = indexCache.get(augments)
  if (cached && cached.size === entries.length) return cached.index
  const index = Object.fromEntries(
    entries.map(([id, augment]) => [id, deriveAugmentMechanics(augment)])
  )
  neutralIdsByIndex.set(
    index,
    new Set(
      entries
        .filter(([, augment]) => NEUTRAL_MECHANIC_AUGMENT_NAMES.has(augment.name))
        .map(([id]) => id)
    )
  )
  indexCache.set(augments, { size: entries.length, index })
  return index
}

export function measureMechanicsCoverage(index: AugmentMechanicsIndex): {
  total: number
  indexed: number
  minimum: number
  ratio: number
  unindexedIds: string[]
  neutral: number
  actionableTotal: number
  actionableRatio: number
  unindexedActionableIds: string[]
} {
  const rows = Object.entries(index)
  const unindexedIds = rows
    .filter(([, vector]) => AUGMENT_MECHANICS.every((key) => vector[key] === 0))
    .map(([id]) => id)
  const total = rows.length
  // Hand-built indexes without catalog metadata conservatively treat every row as actionable.
  const neutralIds = neutralIdsByIndex.get(index) ?? new Set<string>()
  const neutral = neutralIds.size,
    actionableTotal = total - neutral
  const unindexedActionableIds = unindexedIds.filter((id) => !neutralIds.has(id))
  return {
    total,
    indexed: total - unindexedIds.length,
    minimum: Math.ceil(total * 0.78),
    ratio: total ? (total - unindexedIds.length) / total : 0,
    unindexedIds,
    neutral,
    actionableTotal,
    actionableRatio: actionableTotal
      ? (actionableTotal - unindexedActionableIds.length) / actionableTotal
      : 0,
    unindexedActionableIds
  }
}
