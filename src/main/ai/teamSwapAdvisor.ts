import type { GameLiveState, HeroMeta, SeedBundle, TeamSwapCallout } from '@shared/types'
import {
  analyzeAllyTeamGaps,
  heroMatchesTeamGap,
  type AllyTeamGapKind
} from './allyTeamGapAnalyzer'
import { playerCombatProfile } from './teamCompAnalyzer'

type Roster = Pick<GameLiveState, 'allyHeroIds' | 'benchHeroIds'> &
  Partial<Pick<GameLiveState, 'allyPlayers'>>
const MIN_GAMES = 500
const UPGRADE_GAP = 0.035
const qualified = (hero: HeroMeta): boolean =>
  hero.games >= MIN_GAMES &&
  Number.isFinite(hero.smoothedWinRate) &&
  hero.smoothedWinRate >= 0 &&
  hero.smoothedWinRate <= 1
const strongestFirst = (a: HeroMeta, b: HeroMeta): number =>
  b.smoothedWinRate - a.smoothedWinRate ||
  b.games - a.games ||
  (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/** Team composition and catalog statistics only; this does not predict the result of a swap. */
export function adviseTeamSwap(bundle: SeedBundle, state: Roster): TeamSwapCallout | undefined {
  if (state.allyHeroIds.length < 2 || !Object.keys(bundle.heroes).length) return undefined
  const allies = state.allyHeroIds
    .map((id) => bundle.heroes[id])
    .filter((hero): hero is HeroMeta => Boolean(hero))
  if (allies.length < 2) return undefined
  const selected = new Set(state.allyHeroIds)
  const bench = [...new Set(state.benchHeroIds)]
    .filter((id) => !selected.has(id))
    .map((id) => bundle.heroes[id])
    .filter((hero): hero is HeroMeta => Boolean(hero) && qualified(hero))
    .sort(strongestFirst)
  const report = analyzeAllyTeamGaps(bundle, state.allyHeroIds, { allyPlayers: state.allyPlayers })
  const call = (
    kind: TeamSwapCallout['kind'],
    candidates: HeroMeta[],
    headline: (names: string) => string,
    fallback: string,
    gapKind?: AllyTeamGapKind
  ): TeamSwapCallout => {
    const picks = candidates.slice(0, 2)
    return {
      kind,
      headline: picks.length ? headline(picks.map((hero) => hero.name).join(' / ')) : fallback,
      candidateHeroIds: picks.map((hero) => hero.id),
      ...(gapKind === 'waveclear-range' ? { gapKind } : {})
    }
  }

  if (report.primaryGap === 'frontline' || report.primaryGap === 'engage') {
    const gap = report.primaryGap
    return call(
      'frontline',
      bench.filter((hero) => heroMatchesTeamGap(bundle, hero, gap)),
      (names) => '缺前排开团：替补席【' + names + '】优先换',
      gap === 'frontline'
        ? '我方偏脆无前排，替补席暂无样本达标前排，开局慎用脆皮海克斯'
        : '我方缺前排开团，替补席暂无样本达标补位，注意保留先手机会',
      gap
    )
  }

  if (report.primaryGap === 'ad' || report.primaryGap === 'ap') {
    const gap = report.primaryGap
    const bias = gap === 'ap' ? '物理' : '法伤'
    const missing = gap === 'ap' ? '法伤' : '物理'
    return call(
      'damage-balance',
      bench.filter((hero) => heroMatchesTeamGap(bundle, hero, gap)),
      (names) => '全队偏' + bias + '：替补席【' + names + '】补' + missing,
      '全队偏' + bias + '：替补席暂无样本达标' + missing + '英雄，后续优先补' + missing
    )
  }

  if (report.primaryGap === 'waveclear-range') {
    return call(
      'waveclear-range',
      bench.filter((hero) => heroMatchesTeamGap(bundle, hero, 'waveclear-range')),
      (names) => '缺手长清线：替补席【' + names + '】优先换',
      '全队偏短手缺清线，替补席暂无样本达标长手，注意果断开团',
      'waveclear-range'
    )
  }

  const adCount = report.capabilities.filter((profile) => profile.isAd).length
  const apCount = report.capabilities.filter((profile) => profile.isAp).length
  if (
    allies.length === state.allyHeroIds.length &&
    allies.every(qualified) &&
    adCount > 0 &&
    apCount > 0
  ) {
    const weakest = Math.min(...allies.map((hero) => hero.smoothedWinRate))
    const upgrades = bench
      .filter((hero) => hero.smoothedWinRate - weakest >= UPGRADE_GAP - 1e-10)
      .filter((hero) =>
        allies.some((old) => {
          if (hero.smoothedWinRate - old.smoothedWinRate < UPGRADE_GAP - 1e-10) return false
          const remaining = allies.filter((ally) => ally !== old).concat(hero)
          const comp = remaining.map((ally) => playerCombatProfile(bundle, ally))
          return (
            comp.some((profile) => profile.style === 'TANK') &&
            remaining.some((ally) => heroMatchesTeamGap(bundle, ally, 'engage')) &&
            comp.some((profile) => profile.style === 'AD') &&
            comp.some((profile) => profile.style === 'AP')
          )
        })
      )
    if (upgrades.length)
      return call(
        'power-upgrade',
        upgrades,
        (names) => '阵容均衡：替补席【' + names + '】强度突出可换，保留前排和物法搭配',
        ''
      )
  }
  return {
    kind: 'balanced',
    headline:
      adCount > 0 && apCount > 0
        ? '阵容均衡（AD/AP/坦齐全），当前组合可直接开打'
        : '当前未见明显偏科，按已锁定阵容配合开打',
    candidateHeroIds: []
  }
}
