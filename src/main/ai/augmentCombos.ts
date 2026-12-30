import type { AugmentMeta, HeroMeta } from '@shared/types'
import type { GlobalMatchContext } from './matchContext'
import { adviseStatAnvil, type StatAnvilInputs } from './statAnvilAdvisor'

export interface GoldenComboHit {
  comboName: string
  partnerName: string
  bonusPoints: number
  reason: string
}

export interface SpecialConflictHit {
  hardConflict: boolean
  penaltyPoints: number
  tag: string
  reason: string
}

interface ComboArchetypeRule {
  comboName: string
  bonusPoints: number
  desc: string
  /** Names belonging to side A and side B (or same pool when symmetric) */
  groupA: RegExp
  groupB: RegExp
  specificity?: number
}

/**
 * Mechanism-based pair rules. Bonuses are ranking points, not measured win-rate gains.
 */
const GOLDEN_COMBO_RULES: ComboArchetypeRule[] = [
  {
    comboName: '技能暴击核弹',
    bonusPoints: 2.8,
    desc: '技能暴击+暴击倍率/续航形成毁灭级伤害质变',
    groupA: /珠光护手|珠光手镯/,
    groupB:
      /关键暴击|灵魂虹吸|易损|会心治疗|会心防御|暴击律动|升级：无尽之刃|升级：收集者|升级：风暴狂涌|注魔/
  },
  {
    comboName: '炼狱无限火链',
    bonusPoints: 2.7,
    desc: '高频技能刷新叠加无限灼烧，团战持续融化全队',
    groupA: /炼狱导管/,
    groupB:
      /魔法飞弹|尤里卡|秘术冲拳|(?<!终极)循环往复|面包和黄油|面包和果酱|面包和奶酪|回响施放|咒语裂变|火上浇油|升级：献祭|超负荷|双生火焰|火狐|高压锅|大法师|急速之追求|翻倍时间/
  },
  {
    comboName: '巨神叠血战神',
    bonusPoints: 2.6,
    desc: '最大生命与护盾/伤害转化滚雪球，后期肉度无解',
    groupA: /歌利亚巨人|钢化你心|坦克引擎/,
    groupB:
      /巨像的勇气|重量级打击手|死亡之环|升级：献祭|尖端发明家|蛋白粉奶昔|海洋龙魂|不动如山|泰坦的坚决|星界躯体|高压锅|史莱姆时间|热舞怪兽|坚不可破|秘术卫士|超坚定风采/
  },
  {
    comboName: '超远特效机关枪',
    bonusPoints: 2.6,
    desc: '射程/攻速与双重特效叠加，安全距离极速融化前排',
    groupA: /双刀流|虚幻武器|台风|三重射击|多重射击|双发快射|嗡嗡怪兽|点亮他们！|伤不过三|狂热者/,
    groupB: /万用瞄准镜|更万用的瞄准镜|最万用的瞄准镜|战争交响乐|踢踏舞|穿针引线|神射法师|远射天资/
  },
  {
    comboName: '永动机奶盾折磨',
    bonusPoints: 2.4,
    desc: '治疗护盾相互放大或转化为范围真伤，拉扯打不死',
    groupA: /死亡之环|风语者的祝福|急救用具|全心为你|生机迸发|一起抱抱|升级：花晓之剑/,
    groupB:
      /强力护盾|加固护盾|会心治疗|自然即是治愈|海洋龙魂|活力焕发|喂呜喂呜|拯救|迷人蝴蝶|音之屏障|蓝色屏障/
  },
  {
    comboName: '大招毁天灭地',
    bonusPoints: 2.4,
    desc: '终极技能连发或爆发增伤，一波团战直接清屏',
    groupA: /终极刷新|终极唤醒|奥术公理|终极循环往复/,
    groupB:
      /终极不可阻挡|艾卡西亚的陷落|你摸不到|老练狙神|珠光护手|炼狱导管|杀戮时间到了|登峰造极境|最终形态|精怪魔法/
  },
  {
    comboName: '雪球飞雷神进场',
    bonusPoints: 2.2,
    desc: '强化雪球无缝衔接进场控制或爆发，后排无处可逃',
    groupA: /史上最大雪球|神圣雪球|下雪天|弹球/,
    groupB: /利刃华尔兹|俯冲轰炸|大地苏醒|和我一起困在这里|闪闪现现/
  },
  {
    comboName: '法术暴走转换',
    bonusPoints: 2.8,
    desc: '高法强/急速/属性转换互相放大，爆发与循环同步质变',
    groupA: /物理转魔法|物法皆修|沃格勒特的巫师帽/,
    groupB: /尤里卡|超凡邪恶|珠光护手|巫师式思考|大法师|无限循环往复/
  },
  {
    comboName: '魔转物爆发乘区',
    bonusPoints: 2.6,
    desc: '法强转攻击力后与基础法强/暴击乘区叠加，物理爆发拉满',
    groupA: /魔法转物理/,
    groupB: /超凡邪恶|巫师式思考|珠光护手|大腕|关键暴击/
  },
  {
    comboName: '攻速爆伤大腕核',
    bonusPoints: 2.6,
    desc: '高攻速直接转化为暴击伤害并与暴击乘区互相放大',
    groupA: /大腕/,
    groupB: /关键暴击|暴击律动|升级：无尽之刃|灵魂虹吸|战争交响乐|踢踏舞|双刀流|珠光护手/,
    specificity: 1
  },
  {
    comboName: '极速引擎转化',
    bonusPoints: 2.4,
    desc: '高额技能急速直接转化为移速或技能增伤，越快越痛',
    groupA: /单曲红人|急急小子/,
    groupB: /尤里卡|无限循环往复|缩小引擎|大法师/,
    specificity: 1
  },
  {
    comboName: '硬控连环处刑',
    bonusPoints: 2.4,
    desc: '定身与缚地连续触发彗星、回血或护盾，控制即团灭',
    groupA: /残忍|贪欲束缚/,
    groupB: /巨像的勇气|大地苏醒|残忍|贪欲束缚/,
    specificity: 1
  },
  {
    comboName: '叠属性后期大核',
    bonusPoints: 2.6,
    desc: '经济与确定性叠层双引擎驱动，中后期数值碾压',
    groupA: /叠角龙|海牛阿福的勇士|超凡邪恶/,
    groupB: /夺金|捐赠|牙仙子|飞升仪式/
  },
  {
    comboName: '大法师极速互刷',
    bonusPoints: 2.8,
    desc: '高技能急速压低实际CD后配合大法师按基础CD返还，双技能突破阈值近似零CD互刷',
    groupA: /大法师/,
    groupB:
      /(?<!终极)循环往复|终极循环往复|尤里卡|面包和黄油|面包和果酱|面包和奶酪|全凭身法|缩小引擎|急速之追求|秘术冲拳|终极唤醒/,
    specificity: 1
  },
  {
    comboName: '无限法力引擎',
    bonusPoints: 2.7,
    desc: '高蓝量与蓝耗转化互相放大，法强护盾伤害滚雪球',
    groupA: /溢流/,
    groupB: /蓝色屏障|由心及物|注魔|翻倍时间|超强大脑|巫妖大脑|尤里卡/,
    specificity: 1
  },
  {
    comboName: '双抗肉山反伤',
    bonusPoints: 2.5,
    desc: '百分比双抗乘区叠加，中后期承伤更稳',
    groupA: /坚不可破|秘术卫士|超坚定风采|蛋白粉奶昔/,
    groupB: /保持坚定|自适应防护|巨像的勇气|不动如山|山脉龙魂|装甲冲击|歌利亚巨人/,
    specificity: 1
  },
  {
    comboName: '贴脸无限火炉',
    bonusPoints: 2.5,
    desc: '贴身灼烧与坦度刷新联动，近身持续融化',
    groupA: /高压锅|升级：献祭/,
    groupB: /炼狱导管|坦克引擎|史莱姆时间|歌利亚巨人|钢化你心|热舞怪兽|和我一起困在这里/,
    specificity: 1
  },
  {
    comboName: '暴击特效双修桥',
    bonusPoints: 2.6,
    desc: '暴击触发额外攻击特效，普攻双重乘区爆发',
    groupA: /双发快射|注魔/,
    groupB: /关键暴击|升级：无尽之刃|灵魂虹吸|暴击律动|嗡嗡怪兽|双刀流|伤不过三|点亮他们！/,
    specificity: 1
  },
  {
    comboName: '耀光技能穿插流',
    bonusPoints: 2.3,
    desc: '短冷却技能高频触发强化普攻，兼顾爆发与续航',
    groupA: /升级：耀光|吸元秘术|装甲冲击|鼓声暴起 低音轰鸣/,
    groupB: /仁慈打击|深红钴蓝闪光|秘术冲拳|面包和黄油|(?<!终极)循环往复|大法师/,
    specificity: 1
  },
  {
    comboName: '蜜蜂召唤灼烧流',
    bonusPoints: 2.3,
    desc: '技能与弹跳特效高频召唤灼烧，团战拉扯压制',
    groupA: /小蜜蜂！！！|弹跳蜜蜂|仆从大师/,
    groupB: /嗡嗡怪兽|双生火焰|魔法飞弹|炼狱导管|火狐|迷人蝴蝶/,
    specificity: 1
  },
  {
    comboName: '超视距狙击特效',
    bonusPoints: 2.4,
    desc: '超远射程搭配远距增伤，安全位持续压制',
    groupA: /远射天资|老练狙神|狙神飞星/,
    groupB: /万用瞄准镜|更万用的瞄准镜|最万用的瞄准镜|神射法师|穿针引线|双刀流/,
    specificity: 1
  }
]

export function findGoldenAugmentCombo(
  pickedMetas: AugmentMeta[],
  candidateMeta: AugmentMeta
): GoldenComboHit | null {
  if (pickedMetas.length === 0) return null
  const cName = candidateMeta.name

  const hasBackToBasics = pickedMetas.some((m) => m.id === '1004' || m.name.includes('回归基本功'))
  let best: GoldenComboHit | null = null
  for (const pm of pickedMetas) {
    if (pm.id === candidateMeta.id) continue
    const pName = pm.name
    for (const rule of GOLDEN_COMBO_RULES) {
      if (hasBackToBasics && rule.comboName === '大招毁天灭地') continue
      const hugDeathRing =
        rule.comboName === '永动机奶盾折磨' &&
        ((/死亡之环/.test(pName) && /一起抱抱/.test(cName)) ||
          (/一起抱抱/.test(pName) && /死亡之环/.test(cName)))
      const hitAB = (rule.groupA.test(pName) && rule.groupB.test(cName)) || hugDeathRing
      const hitBA = (rule.groupB.test(pName) && rule.groupA.test(cName)) || hugDeathRing
      if (!hitAB && !hitBA) continue
      const currentRule =
        best && GOLDEN_COMBO_RULES.find((row) => row.comboName === best?.comboName)
      if (
        !best ||
        (rule.specificity ?? 0) > (currentRule?.specificity ?? 0) ||
        ((rule.specificity ?? 0) === (currentRule?.specificity ?? 0) &&
          rule.bonusPoints > best.bonusPoints)
      ) {
        best = {
          comboName: rule.comboName,
          partnerName: pName,
          bonusPoints: rule.bonusPoints,
          reason: `黄金组合【${rule.comboName}】：与已拿【${pName}】${rule.desc}`
        }
      }
    }
  }
  return best
}

export interface GoldenAugmentPartner {
  augmentId: string
  comboName: string
  desc: string
  bonusPoints: number
}

/**
 * Finds all curated golden mechanic combo partners for a target augment across the catalog.
 */
export function findGoldenPartnersForAugment(
  target: AugmentMeta,
  allAugments: Record<string, AugmentMeta>
): GoldenAugmentPartner[] {
  const tName = target.name
  const bestByPartner = new Map<string, GoldenAugmentPartner>()
  for (const rule of GOLDEN_COMBO_RULES) {
    const inA = rule.groupA.test(tName)
    const inB = rule.groupB.test(tName)
    if (!inA && !inB) continue
    for (const candidate of Object.values(allAugments)) {
      if (candidate.id === target.id) continue
      const cName = candidate.name
      const matches = (inA && rule.groupB.test(cName)) || (inB && rule.groupA.test(cName))
      if (!matches) continue
      const prev = bestByPartner.get(candidate.id)
      if (!prev || rule.bonusPoints > prev.bonusPoints) {
        bestByPartner.set(candidate.id, {
          augmentId: candidate.id,
          comboName: rule.comboName,
          desc: rule.desc,
          bonusPoints: rule.bonusPoints
        })
      }
    }
  }
  return [...bestByPartner.values()].sort(
    (a, b) => b.bonusPoints - a.bonusPoints || a.augmentId.localeCompare(b.augmentId)
  )
}

const NON_ULT_EXCLUSION_RE = /回归基本功|终极九头蛇|舞会女王/
const ULT_DEPENDENT_AUGMENT_IDS = new Set([
  '1011',
  '1088',
  '1112',
  '1194',
  '1211',
  '1344',
  '1349',
  '1413',
  '2134',
  '3055',
  '3118'
])
const ULT_DEPENDENT_AUGMENT_RE =
  /(?<!非)终极技能|施放终极|大招|终极刷新|终极唤醒|终极循环|终极不可阻挡|奥术公理|你摸不到|精怪魔法|杀戮时间到了|最终形态|和我一起困在这里|电涌力场/

export function isUltDependentAugment(meta: AugmentMeta): boolean {
  if (NON_ULT_EXCLUSION_RE.test(meta.name)) return false
  if (ULT_DEPENDENT_AUGMENT_IDS.has(meta.id)) return true
  const text = `${meta.name} ${meta.desc}`
  return ULT_DEPENDENT_AUGMENT_RE.test(text)
}

export interface OwnedItemConflictSignals {
  ownedRangedOnlyItemNames?: readonly string[]
  requiredExclusiveConflict?: { requiredItemName: string; ownedItemName: string } | null
}

export function evaluateSpecialConflicts(
  pickedMetas: AugmentMeta[],
  candidateMeta: AugmentMeta,
  hero: HeroMeta,
  isManalessHero: boolean,
  _hasHardCc?: boolean,
  ownedUltimateItemNames: readonly string[] = [],
  itemConflicts?: OwnedItemConflictSignals
): SpecialConflictHit | null {
  const text = `${candidateMeta.name} ${candidateMeta.desc}`
  const isCandidateBackToBasics =
    candidateMeta.id === '1004' || candidateMeta.name.includes('回归基本功')
  const hasBackToBasics = pickedMetas.some((m) => m.id === '1004' || m.name.includes('回归基本功'))
  const hasUltAugment = pickedMetas.some(isUltDependentAugment)

  // Hard conflict 1: Back to Basics physically disables ultimate-triggered augments.
  if (
    (hasBackToBasics && isUltDependentAugment(candidateMeta)) ||
    (hasUltAugment && isCandidateBackToBasics)
  ) {
    return {
      hardConflict: true,
      penaltyPoints: -20,
      tag: '⚠️ 机制冲突别选',
      reason: '与本局已选大招/封大招海克斯直接冲突！'
    }
  }

  // Hard conflict 2: mutually inverse stat conversions cancel each other out.
  const hasAdToAp = pickedMetas.some((m) => m.id === '1205' || m.name.includes('物理转魔法'))
  const hasApToAd = pickedMetas.some((m) => m.id === '1206' || m.name.includes('魔法转物理'))
  const isCandidateAdToAp = candidateMeta.id === '1205' || candidateMeta.name.includes('物理转魔法')
  const isCandidateApToAd = candidateMeta.id === '1206' || candidateMeta.name.includes('魔法转物理')
  if ((hasAdToAp && isCandidateApToAd) || (hasApToAd && isCandidateAdToAp)) {
    return {
      hardConflict: true,
      penaltyPoints: -20,
      tag: '⚠️ 属性转换冲突',
      reason: '物理转魔法与魔法转物理方向相反，同时拿取会严重浪费属性与强化位'
    }
  }

  // Soft warning 1: Back to Basics with already-owned ultimate-dependent items (mild penalty; let data lead).
  if (isCandidateBackToBasics && ownedUltimateItemNames.length > 0) {
    return {
      hardConflict: false,
      penaltyPoints: -2.5,
      tag: '⚠️ 与已出大招装冲突',
      reason: `已出【${ownedUltimateItemNames.slice(0, 2).join('+')}】，选回归基本功后其大招被动将失效`
    }
  }

  // Soft warning 2: Draw Your Sword with already-owned ranged-only items (mild reminder; never buries high-WR card).
  if (
    (candidateMeta.id === '1134' || candidateMeta.name.includes('亮出你的剑')) &&
    (itemConflicts?.ownedRangedOnlyItemNames?.length ?? 0) > 0
  ) {
    const names = itemConflicts!.ownedRangedOnlyItemNames!.slice(0, 2).join('+')
    return {
      hardConflict: false,
      penaltyPoints: -1.5,
      tag: '⚠️ 已出远程装需换格',
      reason: `已出【${names}】，选亮出你的剑变近战后其远程被动失效，可酌情卖掉换装`
    }
  }

  // Soft warning 3: Upgrade/quest required base item is blocked by an owned exclusive-group item.
  if (itemConflicts?.requiredExclusiveConflict) {
    const { ownedItemName, requiredItemName } = itemConflicts.requiredExclusiveConflict
    return {
      hardConflict: false,
      penaltyPoints: -3.5,
      tag: '⚠️ 与已有装备互斥',
      reason: `已出【${ownedItemName}】，与必需装【${requiredItemName}】唯一互斥，需换装才能升级`
    }
  }

  // Soft warning 4: No Mana No Problem converts item mana to AP, reducing Mind to Matter max-mana HP.
  const hasNoManaNoProblem = pickedMetas.some(
    (m) => m.id === '3059' || m.name.includes('没法力，没问题')
  )
  const hasMindToMatter = pickedMetas.some((m) => m.id === '1056' || m.name.includes('由心及物'))
  const isCandidateNoMana =
    candidateMeta.id === '3059' || candidateMeta.name.includes('没法力，没问题')
  const isCandidateMindToMatter =
    candidateMeta.id === '1056' || candidateMeta.name.includes('由心及物')
  if ((hasNoManaNoProblem && isCandidateMindToMatter) || (hasMindToMatter && isCandidateNoMana)) {
    return {
      hardConflict: false,
      penaltyPoints: -2,
      tag: '⚠️ 装备法力转化冲突',
      reason: '没法力，没问题会把装备法力转为法强，削弱由心及物的最大法力转血收益'
    }
  }

  // Soft warning 5: Pure mana augments on manaless champions (exclude 没法力，没问题 which grants % total AP).
  const isExplicitPureManaAugment = /溢流|由心及物|蓝色屏障|注魔/.test(candidateMeta.name)
  const isManaOnly =
    !isCandidateNoMana &&
    (isExplicitPureManaAugment ||
      (/法力值|法力回复|最大法力|回蓝/.test(text) && !/生命|护盾|暴击|法术强度/.test(text)))
  if (isManalessHero && isManaOnly) {
    return {
      hardConflict: false,
      penaltyPoints: -5,
      tag: '⚠️ 无蓝条词条浪费',
      reason: `${hero.name}无蓝条，纯法力类海克斯收益极低`
    }
  }

  return null
}

/** Legacy one-argument entry point; optional live inputs enrich the same contract. */
export function computeStatAnvilFocus(
  ctx: GlobalMatchContext,
  inputs: StatAnvilInputs = {}
): ReturnType<typeof adviseStatAnvil> {
  return adviseStatAnvil(ctx, inputs)
}
