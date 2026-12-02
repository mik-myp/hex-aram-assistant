import type { AugmentMeta, HeroMeta } from '@shared/types'
import type { GlobalMatchContext } from './matchContext'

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
    groupB: /关键暴击|灵魂虹吸|易损|会心治疗|会心防御|暴击律动|升级：无尽之刃|升级：收集者|升级：风暴狂涌|注魔/
  },
  {
    comboName: '炼狱无限火链',
    bonusPoints: 2.7,
    desc: '高频技能刷新叠加无限灼烧，团战持续融化全队',
    groupA: /炼狱导管/,
    groupB: /魔法飞弹|尤里卡|秘术冲拳|循环往复|无限循环往复|面包和黄油|面包和果酱|面包和奶酪|回响施放|咒语裂变|火上浇油|升级：献祭|超负荷|双生火焰|火狐|高压锅|大法师|急速之追求|翻倍时间/
  },
  {
    comboName: '巨神叠血战神',
    bonusPoints: 2.6,
    desc: '最大生命与护盾/伤害转化滚雪球，后期肉度无解',
    groupA: /歌利亚巨人|钢化你心|坦克引擎/,
    groupB: /巨像的勇气|重量级打击手|死亡之环|升级：献祭|尖端发明家|蛋白粉奶昔|海洋龙魂|不动如山|泰坦的坚决|星界躯体|高压锅|史莱姆时间|热舞怪兽|坚不可破|秘术卫士|超坚定风采/
  },
  {
    comboName: '超远特效机关枪',
    bonusPoints: 2.6,
    desc: '射程/攻速与双重特效叠加，安全距离极速融化前排',
    groupA: /双刀流|虚幻武器|台风|三重射击|多重射击|双发快射|嗡嗡怪兽|点亮他们！|伤不过三|狂热者|小蜜蜂！！！|弹跳蜜蜂/,
    groupB: /万用瞄准镜|更万用的瞄准镜|最万用的瞄准镜|战争交响乐|踢踏舞|穿针引线|巨人杀手|神射法师|亮出你的剑|远射天资/
  },
  {
    comboName: '永动机奶盾折磨',
    bonusPoints: 2.4,
    desc: '治疗护盾相互放大或转化为范围真伤，拉扯打不死',
    groupA: /死亡之环|风语者的祝福|急救用具|全心为你|生机迸发|一起抱抱|升级：花晓之剑/,
    groupB: /强力护盾|加固护盾|会心治疗|自然即是治愈|海洋龙魂|活力焕发|喂呜喂呜|拯救|迷人蝴蝶|音之屏障|蓝色屏障/
  },
  {
    comboName: '大招毁天灭地',
    bonusPoints: 2.4,
    desc: '终极技能连发或爆发增伤，一波团战直接清屏',
    groupA: /终极刷新|终极唤醒|奥术公理|终极循环往复/,
    groupB: /终极不可阻挡|艾卡西亚的陷落|你摸不到|老练狙神|珠光护手|炼狱导管|杀戮时间到了|登峰造极境/
  },
  {
    comboName: '雪球飞雷神进场',
    bonusPoints: 2.2,
    desc: '强化雪球无缝衔接进场控制或爆发，后排无处可逃',
    groupA: /史上最大雪球|神圣雪球|下雪天/,
    groupB: /利刃华尔兹|俯冲轰炸|小丑学院|大地苏醒|和我一起困在这里|闪闪现现/
  },
  {
    comboName: '法术暴走转换',
    bonusPoints: 2.8,
    desc: '高法强/属性转换互相放大，属性面板突破天际',
    groupA: /物理转魔法|魔法转物理|物法皆修|沃格勒特的巫师帽/,
    groupB: /尤里卡|超凡邪恶|珠光护手|属性叠属性|全能龙魂|巫师式思考/
  },
  {
    comboName: '叠属性后期大核',
    bonusPoints: 2.6,
    desc: '经济/属性叠加双引擎驱动，中后期数值碾压',
    groupA: /属性叠属性|属性！|叠角龙|海牛阿福的勇士|超凡邪恶/,
    groupB: /夺金|捐赠|牙仙子|飞升仪式|属性叠属性|属性！/
  },
  {
    comboName: '无限法力引擎', bonusPoints: 2.7,
    desc: '高蓝量与蓝耗转化互相放大，法强护盾伤害滚雪球',
    groupA: /溢流|大法师|没法力，没问题/,
    groupB: /蓝色屏障|由心及物|注魔|翻倍时间|超强大脑|巫妖大脑|尤里卡/,
    specificity: 1
  },
  {
    comboName: '双抗肉山反伤', bonusPoints: 2.5,
    desc: '百分比双抗乘区叠加，中后期承伤更稳',
    groupA: /坚不可破|秘术卫士|超坚定风采|蛋白粉奶昔/,
    groupB: /保持坚定|自适应防护|巨像的勇气|不动如山|山脉龙魂|装甲冲击|歌利亚巨人/,
    specificity: 1
  },
  {
    comboName: '贴脸无限火炉', bonusPoints: 2.5,
    desc: '贴身灼烧与坦度刷新联动，近身持续融化',
    groupA: /高压锅|升级：献祭/,
    groupB: /炼狱导管|坦克引擎|史莱姆时间|歌利亚巨人|钢化你心|热舞怪兽|和我一起困在这里/,
    specificity: 1
  },
  {
    comboName: '暴击特效双修桥', bonusPoints: 2.6,
    desc: '暴击触发额外攻击特效，普攻双重乘区爆发',
    groupA: /双发快射|注魔/,
    groupB: /关键暴击|升级：无尽之刃|灵魂虹吸|暴击律动|嗡嗡怪兽|双刀流|伤不过三|点亮他们！/,
    specificity: 1
  },
  {
    comboName: '耀光技能穿插流', bonusPoints: 2.3,
    desc: '短冷却技能高频触发强化普攻，兼顾爆发与续航',
    groupA: /升级：耀光|吸元秘术|装甲冲击/,
    groupB: /仁慈打击|深红钴蓝闪光|秘术冲拳|面包和黄油|循环往复|大法师/,
    specificity: 1
  },
  {
    comboName: '蜜蜂召唤灼烧流', bonusPoints: 2.3,
    desc: '技能与弹跳特效高频召唤灼烧，团战拉扯压制',
    groupA: /小蜜蜂！！！|弹跳蜜蜂|仆从大师/,
    groupB: /嗡嗡怪兽|双生火焰|魔法飞弹|炼狱导管|火狐|迷人蝴蝶/,
    specificity: 1
  },
  {
    comboName: '超视距狙击特效', bonusPoints: 2.4,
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

  let best: GoldenComboHit | null = null
  for (const pm of pickedMetas) {
    if (pm.id === candidateMeta.id) continue
    const pName = pm.name
    for (const rule of GOLDEN_COMBO_RULES) {
      const hugDeathRing = rule.comboName === '永动机奶盾折磨' &&
        ((/死亡之环/.test(pName) && /一起抱抱/.test(cName)) || (/一起抱抱/.test(pName) && /死亡之环/.test(cName)))
      const hitAB = rule.groupA.test(pName) && rule.groupB.test(cName) || hugDeathRing
      const hitBA = rule.groupB.test(pName) && rule.groupA.test(cName) || hugDeathRing
      if (!hitAB && !hitBA) continue
      const currentRule = best && GOLDEN_COMBO_RULES.find(row => row.comboName === best?.comboName)
      if (!best || (rule.specificity ?? 0) > (currentRule?.specificity ?? 0) ||
          ((rule.specificity ?? 0) === (currentRule?.specificity ?? 0) && rule.bonusPoints > best.bonusPoints)) {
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

const NON_ULT_EXCLUSION_RE = /回归基本功|终极九头蛇|舞会女王/

function isUltDependentAugment(meta: AugmentMeta): boolean {
  if (NON_ULT_EXCLUSION_RE.test(meta.name)) return false
  const text = `${meta.name} ${meta.desc}`
  return /(?<!非)终极技能|施放终极|大招|终极刷新|终极唤醒|终极循环|终极不可阻挡/.test(text)
}

export function evaluateSpecialConflicts(
  pickedMetas: AugmentMeta[],
  candidateMeta: AugmentMeta,
  hero: HeroMeta,
  isManalessHero: boolean
): SpecialConflictHit | null {
  const text = `${candidateMeta.name} ${candidateMeta.desc}`
  const hasBackToBasics = pickedMetas.some((m) => m.name.includes('回归基本功'))
  const hasUltAugment = pickedMetas.some(isUltDependentAugment)

  if (
    (hasBackToBasics && isUltDependentAugment(candidateMeta)) ||
    (hasUltAugment && candidateMeta.name.includes('回归基本功'))
  ) {
    return {
      hardConflict: true,
      penaltyPoints: -20,
      tag: '⚠️ 机制冲突别选',
      reason: '与本局已选大招/封大招海克斯直接冲突！'
    }
  }

  const hasDrawSword = pickedMetas.some((m) => m.name.includes('亮出你的剑'))
  const hasScope = pickedMetas.some((m) => /瞄准镜|远射/.test(m.name))
  if (
    (hasDrawSword && /瞄准镜|远射/.test(candidateMeta.name)) ||
    (hasScope && candidateMeta.name.includes('亮出你的剑'))
  ) {
    return {
      hardConflict: true,
      penaltyPoints: -20,
      tag: '⚠️ 近战/射程冲突',
      reason: '【亮出你的剑】会变为近战，与射程类瞄准镜互相浪费！'
    }
  }

  const isPureSpellblade = (augment: AugmentMeta): boolean =>
    augment.id === '2018' || /纯粹主义者\s*[-－]\s*术师/.test(augment.name)
  const attackSpeedCore = /战争交响乐|踢踏舞|双刀流|嗡嗡怪兽|狂热者|台风|双发快射/
  if ((isPureSpellblade(candidateMeta) && pickedMetas.some(meta => attackSpeedCore.test(meta.name))) ||
      (attackSpeedCore.test(candidateMeta.name) && pickedMetas.some(isPureSpellblade))) {
    return { hardConflict: true, penaltyPoints: -20, tag: '⚠️ 攻速转化冲突',
      reason: '纯粹主义者 - 术师将攻速转为技能急速，与攻速特效普攻核心冲突' }
  }

  const isExplicitManaAugment = /溢流|由心及物|没法力|蓝色屏障|注魔/.test(candidateMeta.name)
  const isManaOnly =
    isExplicitManaAugment ||
    (/法力值|法力回复|最大法力|回蓝/.test(text) && !/生命|护盾|暴击/.test(text))
  if (isManalessHero && isManaOnly) {
    return {
      hardConflict: false,
      penaltyPoints: -5,
      tag: '⚠️ 无蓝条词条浪费',
      reason: `${hero.name}无蓝条，法力类海克斯收益极低`
    }
  }

  return null
}

/**
 * Recommends Stat Anvil (属性铁砧) priority tailored to live build trajectory & enemy comp.
 */
export function computeStatAnvilFocus(
  ctx: GlobalMatchContext
): { primary: string; secondary: string; reason: string } {
  const { threatRadar, effectiveStyle } = ctx

  if (effectiveStyle === 'AD_CASTER') {
    return { primary: '技能急速 / 攻击力', secondary: '穿甲 / 移速',
      reason: '技能与大招控制路线优先压缩技能真空期，不按暴击普攻流分配属性' }
  }

  if (effectiveStyle === 'TANK') {
    if (threatRadar.mrFocus ?? threatRadar.enemyApRatio >= 0.65) {
      return {
        primary: '魔法抗性 / 生命值',
        secondary: '技能急速 / 韧性',
        reason: `敌方 ${Math.round(threatRadar.enemyApRatio * 100)}% 法伤，优先补魔抗与血量`
      }
    }
    if ((threatRadar.armorFocus ?? threatRadar.enemyAdRatio >= 0.68) || ctx.enemyCritThreats >= 2) {
      return {
        primary: '护甲 / 生命值',
        secondary: '技能急速 / 韧性',
        reason: '敌方物理/暴击火力强，铁砧优先护甲与最大生命'
      }
    }
    return {
      primary: '双抗 / 最大生命',
      secondary: '技能急速 / 移速',
      reason: '前排均衡抗伤，配合急速提高控制与留人频率'
    }
  }

  if (effectiveStyle === 'AD_ONHIT') {
    return {
      primary: ctx.enemyArmorStackers >= 2 ? '护甲穿透 / 攻速' : '攻击速度 / 攻击力',
      secondary: '全能吸血 / 移速',
      reason:
        ctx.enemyArmorStackers >= 2
          ? `敌方 ${ctx.enemyArmorStackers} 人堆护甲，铁砧优先破甲+攻速`
          : '特效流攻速收益最高，补吸血与移速拉扯前排'
    }
  }

  if (effectiveStyle === 'AD_CRIT') {
    return {
      primary: ctx.enemyArmorStackers >= 2 ? '暴击 / 穿甲' : '攻击力 / 暴击',
      secondary: '攻速 / 移速',
      reason:
        ctx.enemyArmorStackers >= 2
          ? '针对敌方护甲装，暴击配穿甲保证中期打肉效率'
          : '标准暴击 AD 面板最大化，补移速防突脸'
    }
  }

  if (effectiveStyle === 'SUPPORT') {
    return {
      primary: '治疗护盾强度 / 技能急速',
      secondary: '法强 / 移速',
      reason: '大乱斗辅助护盾回血与短 CD 收益远高于纯输出'
    }
  }

  // Default AP
  return {
    primary: ctx.enemyMrStackers >= 2 ? '法术穿透 / 法强' : '法术强度 / 技能急速',
    secondary: ctx.enemyPokeThreat >= 2 ? '移速 / 全能吸血' : '法穿 / 移速',
    reason:
      ctx.enemyMrStackers >= 2
        ? `敌方 ${ctx.enemyMrStackers} 人堆魔抗，法穿铁砧性价比极高`
        : '高法强配合技能急速，团战多打一套消耗与收割'
  }
}
