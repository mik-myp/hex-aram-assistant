import type {
  ChaseAugmentPick,
  EffectiveBuildStyle,
  SeedBundle,
  SubsetCardCandidate,
  UserPreferences
} from '@shared/types'
import { computeBenchSuggestions } from '../data/benchScoring'
import { buildHeroDetailGuide } from '../data/synergyEngine'
import { itemFitsStyle } from '../data/boundItemSelection'
import { defaultBuildStyle, ROUTE_LABELS } from './buildProfiles'
import { effectiveBuildPathStyle, isDerivedBuildPath } from './heroItemPool'
import {
  formatModeModifierNotice,
  isModeModifierSourceVerified,
  selectChaseAugments
} from './champSelectBrief'

function resolveSecondaryStyleLabel(
  bundle: SeedBundle,
  heroId: string,
  primaryStyle: EffectiveBuildStyle
): string | undefined {
  const realTotals = new Map<EffectiveBuildStyle, number>()
  for (const path of bundle.heroBuildPaths?.[heroId] ?? []) {
    if (isDerivedBuildPath(path) || path.games <= 0) continue
    const style = effectiveBuildPathStyle(bundle, path)
    if (
      !path.coreItems.some(
        (id) => bundle.items[id]?.totalGold >= 2000 && itemFitsStyle(bundle, id, style)
      )
    )
      continue
    realTotals.set(style, (realTotals.get(style) ?? 0) + path.games)
  }
  const secondaryStyle = [...realTotals]
    .sort((a, b) => b[1] - a[1])
    .map(([style]) => style)
    .find((style) => style !== primaryStyle)
  return secondaryStyle ? ROUTE_LABELS[secondaryStyle] : undefined
}

function collectTopSubsetAugments(bundle: SeedBundle, heroId: string): ChaseAugmentPick[] {
  const guide = buildHeroDetailGuide(bundle, heroId)
  if (!guide) return []
  const picks = [
    ...selectChaseAugments(bundle, guide, 'prismatic', 2),
    ...selectChaseAugments(bundle, guide, 'gold', 2),
    ...selectChaseAugments(bundle, guide, 'silver', 1)
  ]
  return picks.sort((a, b) => b.deltaWinRate - a.deltaWinRate).slice(0, 3)
}

/**
 * Builds side-by-side comparison cards for ARAM Mayhem opening subset hero choices (2, 3, or more cards).
 * Preserves the client's original card order so players can visually map cards left-to-right without confusion.
 */
export function buildSubsetCardComparison(
  bundle: SeedBundle,
  subsetHeroIds: string[],
  allyHeroIds: string[],
  prefs?: UserPreferences
): SubsetCardCandidate[] {
  const uniqueIds: string[] = []
  const seen = new Set<string>()
  for (const raw of subsetHeroIds) {
    if (typeof raw !== 'string' || !raw || seen.has(raw) || !bundle.heroes[raw]) continue
    seen.add(raw)
    uniqueIds.push(raw)
    if (uniqueIds.length >= 6) break
  }
  if (uniqueIds.length === 0) return []

  const scored = computeBenchSuggestions(bundle, null, allyHeroIds, uniqueIds, prefs)
  const scoreById = new Map(scored.map((row) => [row.heroId, row]))
  const modifierVerified = isModeModifierSourceVerified(bundle)

  const candidates: SubsetCardCandidate[] = uniqueIds.flatMap((heroId) => {
    const hero = bundle.heroes[heroId]
    const benchRow = scoreById.get(heroId)
    if (!hero || !benchRow) return []
    const guide = buildHeroDetailGuide(bundle, heroId)
    const primaryStyle = defaultBuildStyle(hero, bundle)
    const primaryStyleLabel = ROUTE_LABELS[primaryStyle]
    const secondaryStyleLabel = resolveSecondaryStyleLabel(bundle, heroId, primaryStyle)
    const modifiers = bundle.heroModeModifiers?.[heroId]
    const modeModifierNotice =
      modifiers && modifierVerified ? formatModeModifierNotice(modifiers) : undefined

    return [
      {
        heroId,
        heroName: hero.name,
        tier: hero.tier,
        winRate: hero.smoothedWinRate,
        isFavorite: benchRow.isFavorite,
        isMayhemBonusHero: benchRow.isMayhemBonusHero,
        score: benchRow.score,
        shortTag: hero.games > 0 ? benchRow.shortTag : '新英雄·暂无样本',
        primaryStyleLabel,
        ...(secondaryStyleLabel ? { secondaryStyleLabel } : {}),
        ...(guide?.bestSpells[0]?.label ? { recommendedSpells: guide.bestSpells[0].label } : {}),
        ...(modeModifierNotice ? { modeModifierNotice } : {}),
        ...(benchRow.matchedGap ? { matchedGap: benchRow.matchedGap } : {}),
        topAugments: collectTopSubsetAugments(bundle, heroId),
        recommended: false
      }
    ]
  })

  if (candidates.length >= 2) {
    const sampled = candidates.filter((c) => (bundle.heroes[c.heroId]?.games ?? 0) > 0)
    const pool = sampled.length > 0 ? sampled : candidates
    const best = [...pool].sort((a, b) => b.score - a.score)[0]
    if (best) best.recommended = true
  }

  return candidates
}
