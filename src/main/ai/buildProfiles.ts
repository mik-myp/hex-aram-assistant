import { effectiveBuildPathStyle, isDerivedBuildPath, rankHeroStyleItems } from './heroItemPool'
import type { EffectiveBuildStyle, HeroMeta, SeedBundle } from '@shared/types'
import { itemFitsStyle } from '../data/boundItemSelection'

/** Mechanism profiles, not measured build win rates. */
export const AP_ALTERNATIVE_HERO_IDS = new Set(['12', '54', '32', '31', '57', '111'])
const HYBRID_CARRY_IDS = new Set(['22', '110', '81', '145', '10'])
export const AD_CASTER_HERO_IDS = new Set(['22', '110', '81', '126'])

export function supportsApRoute(hero: HeroMeta, bundle?: SeedBundle): boolean {
  if (bundle)
    return (
      defaultBuildStyle(hero, bundle) === 'AP' ||
      Boolean(
        bundle.heroBuildPaths?.[hero.id]?.some(
          (path) => effectiveBuildPathStyle(bundle, path) === 'AP'
        )
      )
    )
  return (
    hero.damageType === 'AP' ||
    hero.damageType === 'MIXED' ||
    hero.roles.includes('mage') ||
    AP_ALTERNATIVE_HERO_IDS.has(hero.id) ||
    HYBRID_CARRY_IDS.has(hero.id)
  )
}

const STYLE_INFERENCE_ORDER: EffectiveBuildStyle[] = [
  'SUPPORT',
  'AP',
  'TANK',
  'AD_ONHIT',
  'AD_CRIT',
  'AD_CASTER'
]

function inferDominantStyleFromTopItems(
  hero: HeroMeta,
  bundle: SeedBundle
): EffectiveBuildStyle | null {
  const topCompleted = (bundle.heroItems[hero.id] ?? [])
    .filter((row) => {
      const item = bundle.items[row[0]]
      return Boolean(item && item.totalGold >= 2000 && !item.types.includes('Boots'))
    })
    .slice(0, 6)
  if (topCompleted.length < 2) return null
  const scores = new Map<EffectiveBuildStyle, number>()
  for (const [itemId, games] of topCompleted) {
    for (const style of STYLE_INFERENCE_ORDER) {
      if (itemFitsStyle(bundle, itemId, style, false)) {
        scores.set(style, (scores.get(style) ?? 0) + games)
      }
    }
  }
  const best = [...scores].sort((a, b) => b[1] - a[1])[0]
  return best && best[1] > 0 ? best[0] : null
}

export function defaultBuildStyle(hero: HeroMeta, bundle?: SeedBundle): EffectiveBuildStyle {
  const totals = new Map<EffectiveBuildStyle, { games: number; wins: number }>()
  if (bundle)
    for (const path of bundle.heroBuildPaths?.[hero.id] ?? []) {
      if (
        isDerivedBuildPath(path) ||
        !path.coreItems.some((id) => bundle.items[id]?.totalGold >= 2000)
      )
        continue
      const style = effectiveBuildPathStyle(bundle, path)
      if (path.coreItems.some((id) => itemFitsStyle(bundle, id, style))) {
        const prev = totals.get(style) ?? { games: 0, wins: 0 }
        totals.set(style, { games: prev.games + path.games, wins: prev.wins + path.wins })
      }
    }
  const byGames = [...totals.entries()].sort((a, b) => b[1].games - a[1].games)
  if (byGames.length > 0) {
    const totalRealGames = byGames.reduce((sum, [, stat]) => sum + stat.games, 0)
    const prior = hero.smoothedWinRate || 0.5
    const smooth = (stat: { games: number; wins: number }) =>
      (stat.wins + prior * 400) / (stat.games + 400)
    let chosen = byGames[0]
    const topWr = smooth(chosen[1])
    // Promote a high-confidence alternative real style when the most popular route is
    // substantially weaker (e.g. AP Ashe 41.7% vs AD Crit 47.9%, AP Malphite 45.8% vs Tank 51.5%).
    const strongerAlt = byGames
      .slice(1)
      .filter(([, stat]) => stat.games >= 2000 && stat.games >= totalRealGames * 0.065)
      .sort((a, b) => smooth(b[1]) - smooth(a[1]))[0]
    if (strongerAlt && smooth(strongerAlt[1]) - topWr >= 0.025) {
      chosen = strongerAlt
    }
    if (bundle && hero.damageType !== 'MIXED') {
      const topThree = (bundle.heroItems[hero.id] ?? [])
        .filter((row) => {
          const item = bundle.items[row[0]]
          return Boolean(
            item && item.totalGold >= 2000 && !item.types.includes('Boots') && row[1] >= 10_000
          )
        })
        .slice(0, 3)
      if (
        topThree.length >= 2 &&
        topThree.every(([itemId]) => !itemFitsStyle(bundle, itemId, chosen[0], true)) &&
        chosen === byGames[0]
      ) {
        const dominant = inferDominantStyleFromTopItems(hero, bundle)
        if (dominant) return dominant
      }
    }
    return chosen[0]
  }
  if (
    hero.damageType === 'TANK' ||
    (hero.roles.includes('tank') && !hero.roles.includes('marksman'))
  )
    return 'TANK'
  if (
    hero.roles[0] === 'support' &&
    !hero.roles.includes('marksman') &&
    !hero.roles.includes('assassin')
  )
    return 'SUPPORT'
  if (hero.damageType === 'AD' && !hero.roles.includes('marksman')) return 'AD_CASTER'
  if (hero.damageType === 'AD' || (hero.roles.includes('marksman') && !hero.roles.includes('mage')))
    return 'AD_CRIT'
  return 'AP'
}

/** Without an authorized path dataset, filter this hero's observed pool; never invent a universal build. */
export function routeItems(
  style: EffectiveBuildStyle,
  hero: HeroMeta,
  bundle: SeedBundle
): string[] {
  return rankHeroStyleItems(bundle, hero.id, style)
}

export const ROUTE_LABELS: Record<EffectiveBuildStyle, string> = {
  AP: 'AP 技能输出',
  AD_CRIT: 'ADC 暴击普攻',
  AD_ONHIT: 'AD 攻速特效',
  AD_CASTER: 'AD 技能消耗',
  TANK: '坦克控制',
  SUPPORT: '辅助续航'
}

export function routePlaystyleTip(heroId: string, style: EffectiveBuildStyle): string {
  if (heroId === '22' && (style === 'AP' || style === 'AD_CASTER')) {
    return 'W 消耗、R 先手控制；E 用于侦查。技能流不代表所有技能都从法强获益'
  }
  if (heroId === '12' && style === 'AP')
    return '用 Q/W/E 连招寻找爆发机会，R 用于进场减伤；注意转 AP 后的生存取舍'
  if (style === 'TANK') return '以承伤和控制为主，结合队友位置选择开团或保护'
  if (style === 'AP') return '围绕技能输出与真空期拉扯；法强路线为机制参考，需按具体海克斯调整'
  if (style === 'AD_CASTER') return '以技能消耗为主，利用急速缩短真空期，避免按纯普攻路线分配属性'
  if (style === 'SUPPORT') return '优先保护队友并维持续航，治疗与护盾技能留给关键交战'
  return '保持安全普攻距离，优先处理能持续攻击的目标，避免为追后排丢失输出位置'
}

export function availableBuildStyles(hero: HeroMeta, bundle?: SeedBundle): EffectiveBuildStyle[] {
  const styles: EffectiveBuildStyle[] = [defaultBuildStyle(hero, bundle)]
  if (bundle)
    return [
      ...new Set([
        ...styles,
        ...(bundle.heroBuildPaths?.[hero.id] ?? []).map((path) =>
          effectiveBuildPathStyle(bundle, path)
        )
      ])
    ]
  if (hero.roles.includes('support')) styles.push('SUPPORT')
  if (supportsApRoute(hero)) styles.push('AP')
  if (hero.roles.includes('marksman') || hero.damageType === 'AD')
    styles.push('AD_CRIT', 'AD_ONHIT')
  if (AD_CASTER_HERO_IDS.has(hero.id)) styles.push('AD_CASTER')
  return [...new Set(styles)]
}

/** Card generation and manual selection must resolve a legacy card ID to the same route. */
export function archetypeBuildStyle(
  hero: HeroMeta,
  bundle: SeedBundle,
  tag: string
): EffectiveBuildStyle {
  const styles = availableBuildStyles(hero, bundle)
  if (tag === 'tank') return 'TANK'
  if (tag === 'onhit') return 'AD_ONHIT'
  if (tag === 'heal') return styles.includes('SUPPORT') ? 'SUPPORT' : 'TANK'
  if (tag === 'haste' && styles.includes('AD_CASTER')) return 'AD_CASTER'
  if (styles.includes('AP') && (hero.damageType === 'AP' || hero.roles.includes('mage')))
    return 'AP'
  return defaultBuildStyle(hero, bundle)
}

export function routeId(heroId: string, style: EffectiveBuildStyle): string {
  return `${heroId}-route-${style.toLowerCase().replaceAll('_', '-')}`
}
