import type { ChampSelectBrief, GameLiveState, HeroDetailGuide, SeedBundle } from '@shared/types'
import type { GlobalMatchContext } from './matchContext'
import { defaultBuildStyle, ROUTE_LABELS } from './buildProfiles'
import { adviseTeamSwap } from './teamSwapAdvisor'

function orderedSkills(value: string | undefined): string | undefined {
  if (!value) return undefined
  const match = /主\s*([QWE])\s*[·/、]\s*副\s*([QWE])/.exec(value)
  if (!match) return value
  const third = ['Q', 'W', 'E'].find(skill => skill !== match[1] && skill !== match[2])
  return third ? `${match[1]} > ${match[2]} > ${third}` : value
}

function chasePicks(bundle: SeedBundle, guide: HeroDetailGuide, rarity: 'prismatic' | 'gold' | 'silver') {
  const rows = guide.augments.filter(row => bundle.augments[row.augmentId]?.rarity === rarity &&
    !bundle.excludedAugmentIds?.includes(row.augmentId) && row.deltaWinRate > 0.005 && row.verdict !== 'TRAP')
  const cutoff = rows.some(row => row.games >= 500) ? 500 : 200
  return rows.filter(row => row.games >= cutoff).sort((a, b) => b.smoothedWinRate - a.smoothedWinRate)
    .slice(0, 2).flatMap(row => {
      const meta = bundle.augments[row.augmentId]
      return meta ? [{ augmentId: row.augmentId, name: meta.name, rarity, iconUrl: meta.iconUrl,
        deltaWinRate: row.deltaWinRate, games: row.games }] : []
    })
}

export function buildChampSelectBrief(
  bundle: SeedBundle,
  guide: HeroDetailGuide | null,
  ctx: GlobalMatchContext,
  state?: GameLiveState
): ChampSelectBrief | undefined {
  const hero = ctx.myHero
  if (!hero) return undefined
  const paths = (bundle.heroBuildPaths?.[hero.id] ?? []).slice().sort((a, b) => b.games - a.games)
  const styles = [...new Set(paths.map(path => path.style))]
  const primaryStyleLabel = ROUTE_LABELS[styles[0] ?? defaultBuildStyle(hero, bundle)]
  const secondaryStyleLabel = styles[1] ? ROUTE_LABELS[styles[1]] : undefined
  const modifiers = bundle.heroModeModifiers?.[hero.id]
  const modifierSourceVerified = bundle.extensionSources?.some(source =>
    (source.version === bundle.meta.patch || source.version.startsWith(`${bundle.meta.patch}.`)) &&
    /mode modifier|balance modifier|ARAM balance/i.test(source.scope))
  const warning = ctx.threatRadar.allyDamageWarning ??
    (ctx.allyTankCount === 0 ? '我方偏脆，缺少前排' : undefined)
  return {
    ...(state?.connectionMode === 'lcu-champ-select' ? { teamCallout: adviseTeamSwap(bundle, state) } : {}),
    heroId: hero.id,
    heroName: hero.name,
    heroTier: hero.tier,
    primaryStyleLabel,
    secondaryStyleLabel,
    skillOrder: orderedSkills(hero.skillOrder),
    skillOrderNotice: hero.skillOrderSource?.includes('通用模式兜底') ? '通用模式兜底' : undefined,
    recommendedSpells: guide?.bestSpells[0]?.label,
    chaseAugments: {
      prismatic: guide ? chasePicks(bundle, guide, 'prismatic') : [],
      gold: guide ? chasePicks(bundle, guide, 'gold') : [],
      silver: guide ? chasePicks(bundle, guide, 'silver') : []
    },
    compSummary: {
      adCount: ctx.threatRadar.allyAdCount ?? ctx.allyAdCount,
      apCount: ctx.threatRadar.allyApCount ?? ctx.allyApCount,
      tankCount: ctx.threatRadar.allyTankCount ?? ctx.allyTankCount,
      warning
    },
    ...(modifiers && modifierSourceVerified ? { modeModifierNotice: '本版本已核验模式修正' } : {})
  }
}
