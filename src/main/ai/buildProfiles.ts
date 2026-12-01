import type { EffectiveBuildStyle, HeroMeta } from '@shared/types'

/** Mechanism profiles, not measured build win rates. See docs/research/playstyle-implementation-2026-11-30.md. */
export const AP_ALTERNATIVE_HERO_IDS = new Set(['12', '54', '32', '31', '57', '111'])
const HYBRID_CARRY_IDS = new Set(['22', '110', '81', '145', '10'])
export const AD_CASTER_HERO_IDS = new Set(['22', '110', '81', '126'])

export function supportsApRoute(hero: HeroMeta): boolean {
  return hero.damageType === 'AP' || hero.damageType === 'MIXED' ||
    hero.roles.includes('mage') || AP_ALTERNATIVE_HERO_IDS.has(hero.id) || HYBRID_CARRY_IDS.has(hero.id)
}

export function defaultBuildStyle(hero: HeroMeta): EffectiveBuildStyle {
  if (hero.damageType === 'TANK' || (hero.roles.includes('tank') && !hero.roles.includes('marksman'))) return 'TANK'
  if (hero.id === '81') return 'AD_CASTER'
  if (hero.damageType === 'AD' || (hero.roles.includes('marksman') && !hero.roles.includes('mage'))) return 'AD_CRIT'
  if (hero.roles[0] === 'support' && !hero.roles.includes('marksman') && !hero.roles.includes('assassin')) return 'SUPPORT'
  return 'AP'
}

export function routeItems(style: EffectiveBuildStyle, hero: HeroMeta): string[] {
  switch (style) {
    case 'AD_CASTER': return ['3161', '6692', '3071', '6333', '3036']
    case 'AD_CRIT': return ['3031', '3094', '3036', '3085', '3072']
    case 'AD_ONHIT': return ['3153', '3124', '3302', '6672', '3091']
    case 'TANK': return ['3084', '2502', '3065', '3075', '3143']
    case 'SUPPORT': return ['6617', '3107', '3504', '3065']
    case 'AP':
      if (hero.id === '10') return ['3115', '3089', '3135', '3157']
      if (hero.id === '22' || hero.id === '145') return ['6655', '4628', '3089', '3135']
      return ['4645', '3089', '3135', '3157', '6653']
  }
}

export const ROUTE_LABELS: Record<EffectiveBuildStyle, string> = {
  AP: 'AP 技能输出', AD_CRIT: 'ADC 暴击普攻', AD_ONHIT: 'AD 攻速特效',
  AD_CASTER: 'AD 技能消耗', TANK: '坦克控制', SUPPORT: '辅助续航'
}

export function routePlaystyleTip(heroId: string, style: EffectiveBuildStyle): string {
  if (heroId === '22' && (style === 'AP' || style === 'AD_CASTER')) {
    return 'W 消耗、R 先手控制；E 用于侦查。技能流不代表所有技能都从法强获益'
  }
  if (heroId === '12' && style === 'AP') return '用 Q/W/E 连招寻找爆发机会，R 用于进场减伤；注意转 AP 后的生存取舍'
  if (style === 'TANK') return '以承伤和控制为主，结合队友位置选择开团或保护'
  if (style === 'AP') return '围绕技能输出与真空期拉扯；法强路线为机制参考，需按具体海克斯调整'
  if (style === 'AD_CASTER') return '以技能消耗为主，利用急速缩短真空期，避免按纯普攻路线分配属性'
  if (style === 'SUPPORT') return '优先保护队友并维持续航，治疗与护盾技能留给关键交战'
  return '保持安全普攻距离，优先处理能持续攻击的目标，避免为追后排丢失输出位置'
}

export function availableBuildStyles(hero: HeroMeta): EffectiveBuildStyle[] {
  const styles: EffectiveBuildStyle[] = [defaultBuildStyle(hero)]
  if (hero.roles.includes('support')) styles.push('SUPPORT')
  if (supportsApRoute(hero)) styles.push('AP')
  if (hero.roles.includes('marksman') || hero.damageType === 'AD') styles.push('AD_CRIT', 'AD_ONHIT')
  if (AD_CASTER_HERO_IDS.has(hero.id)) styles.push('AD_CASTER')
  return [...new Set(styles)]
}

export function routeId(heroId: string, style: EffectiveBuildStyle): string {
  return `${heroId}-route-${style.toLowerCase().replaceAll('_', '-')}`
}
