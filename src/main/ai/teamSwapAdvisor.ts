import type { GameLiveState, HeroMeta, SeedBundle, TeamSwapCallout } from '@shared/types'
import { playerCombatProfile } from './teamCompAnalyzer'

type Roster = Pick<GameLiveState, 'allyHeroIds' | 'benchHeroIds'>
const MIN_GAMES = 500
const UPGRADE_GAP = 0.035
const qualified = (hero: HeroMeta): boolean => hero.games >= MIN_GAMES &&
  Number.isFinite(hero.smoothedWinRate) && hero.smoothedWinRate >= 0 && hero.smoothedWinRate <= 1
const strongestFirst = (a: HeroMeta, b: HeroMeta): number =>
  b.smoothedWinRate - a.smoothedWinRate || b.games - a.games || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/** Team composition and catalog statistics only; this does not predict the result of a swap. */
export function adviseTeamSwap(bundle: SeedBundle, state: Roster): TeamSwapCallout | undefined {
  if (state.allyHeroIds.length < 2 || !Object.keys(bundle.heroes).length) return undefined
  const allies = state.allyHeroIds.map(id => bundle.heroes[id]).filter((hero): hero is HeroMeta => Boolean(hero))
  if (allies.length < 2) return undefined
  const selected = new Set(state.allyHeroIds)
  const bench = [...new Set(state.benchHeroIds)].filter(id => !selected.has(id))
    .map(id => bundle.heroes[id]).filter((hero): hero is HeroMeta => Boolean(hero) && qualified(hero)).sort(strongestFirst)
  const profiles = allies.map(hero => playerCombatProfile(bundle, hero))
  const frontline = (hero: HeroMeta): boolean => hero.damageType === 'TANK' || hero.roles.includes('tank') ||
    hero.roles.includes('fighter') && (playerCombatProfile(bundle, hero).hasEngage || bundle.heroCombatProfiles?.[hero.id]?.hasHardCc === true)
  const engages = (hero: HeroMeta): boolean => frontline(hero) &&
    (playerCombatProfile(bundle, hero).hasEngage || bundle.heroCombatProfiles?.[hero.id]?.hasHardCc === true)
  const call = (kind: TeamSwapCallout['kind'], candidates: HeroMeta[], headline: (names: string) => string,
    fallback: string): TeamSwapCallout => {
    const picks = candidates.slice(0, 2)
    return { kind, headline: picks.length ? headline(picks.map(hero => hero.name).join(' / ')) : fallback,
      candidateHeroIds: picks.map(hero => hero.id) }
  }
  const noTank = !profiles.some(profile => profile.style === 'TANK')
  if (noTank || !allies.some(engages)) {
    return call('frontline', bench.filter(noTank ? frontline : engages), names => `缺前排开团：替补席【${names}】优先换`,
      noTank ? '我方偏脆无前排，替补席暂无样本达标前排，开局慎用脆皮海克斯'
        : '我方缺前排开团，替补席暂无样本达标补位，注意保留先手机会')
  }
  const adCount = profiles.filter(profile => profile.style === 'AD').length
  const apCount = profiles.filter(profile => profile.style === 'AP').length
  const needAp = adCount >= 4 || adCount >= 3 && apCount === 0
  const needAd = apCount >= 4 || apCount >= 3 && adCount === 0
  if (needAp || needAd) {
    const type = needAp ? 'AP' : 'AD'
    const bias = needAp ? '物理' : '法伤', missing = needAp ? '法伤' : '物理'
    return call('damage-balance', bench.filter(hero => playerCombatProfile(bundle, hero).style === type),
      names => `全队偏${bias}：替补席【${names}】补${missing}`,
      `全队偏${bias}：替补席暂无样本达标${missing}英雄，后续优先补${missing}`)
  }
  // Incomplete rosters or weak current samples cannot establish a balanced team upgrade.
  if (allies.length === state.allyHeroIds.length && allies.every(qualified) && adCount > 0 && apCount > 0) {
    const weakest = Math.min(...allies.map(hero => hero.smoothedWinRate))
    const upgrades = bench.filter(hero => hero.smoothedWinRate - weakest >= UPGRADE_GAP - 1e-10)
      .filter(hero => allies.some(old => {
        if (hero.smoothedWinRate - old.smoothedWinRate < UPGRADE_GAP - 1e-10) return false
        const remaining = allies.filter(ally => ally !== old).concat(hero)
        const comp = remaining.map(ally => playerCombatProfile(bundle, ally))
        return remaining.some(engages) && comp.some(p => p.style === 'TANK') &&
          comp.some(p => p.style === 'AD') && comp.some(p => p.style === 'AP')
      }))
    if (upgrades.length) return call('power-upgrade', upgrades,
      names => `阵容均衡：替补席【${names}】强度突出可换，保留前排和物法搭配`, '')
  }
  return { kind: 'balanced', headline: adCount > 0 && apCount > 0 ? '阵容均衡（AD/AP/坦齐全），当前组合可直接开打'
    : '当前未见明显偏科，按已锁定阵容配合开打', candidateHeroIds: [] }
}
