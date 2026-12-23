import type {
  ChampSelectBrief,
  EffectiveBuildStyle,
  GameLiveState,
  HeroDetailGuide,
  SeedBundle
} from '@shared/types'
import type { GlobalMatchContext } from './matchContext'
import { defaultBuildStyle, ROUTE_LABELS } from './buildProfiles'
import { effectiveBuildPathStyle, isDerivedBuildPath } from './heroItemPool'
import { itemFitsStyle } from '../data/boundItemSelection'
import { adviseTeamSwap } from './teamSwapAdvisor'
import { analyzeAllyTeamGaps } from './allyTeamGapAnalyzer'

function orderedSkills(value: string | undefined): string | undefined {
  if (!value) return undefined
  const match = /主\s*([QWE])\s*[·/、]\s*副\s*([QWE])/.exec(value)
  if (!match) return value
  const third = ['Q', 'W', 'E'].find((skill) => skill !== match[1] && skill !== match[2])
  return third ? `${match[1]} > ${match[2]} > ${third}` : value
}

export function formatModeModifierNotice(
  modifiers: NonNullable<SeedBundle['heroModeModifiers']>[string]
): string | undefined {
  const fields = [
    ['damageDealt', '输出', 1, 100, '%'],
    ['damageTaken', '承伤', 1, 100, '%'],
    ['healing', '治疗', 1, 100, '%'],
    ['shielding', '护盾', 1, 100, '%'],
    ['abilityHaste', '急速', 0, 1, ''],
    ['tenacity', '韧性', 0, 100, '%']
  ] as const
  const notices = fields.flatMap(([field, label, baseline, scale, unit]) => {
    const value = modifiers[field]
    if (value === undefined || !Number.isFinite(value)) return []
    const delta = Number(((value - baseline) * scale).toFixed(2))
    return delta === 0 ? [] : [`${label} ${delta > 0 ? '+' : ''}${delta}${unit}`]
  })
  if (notices.length) return notices.join(' · ')
  return fields.some(([field]) => Number.isFinite(modifiers[field]))
    ? '本版本无额外模式修正'
    : undefined
}

export function isModeModifierSourceVerified(bundle: SeedBundle): boolean {
  return Boolean(
    bundle.extensionSources?.some(
      (source) =>
        (source.version === bundle.meta.patch ||
          source.version.startsWith(`${bundle.meta.patch}.`)) &&
        /mode modifier|balance modifier|ARAM balance/i.test(source.scope)
    )
  )
}

export function selectChaseAugments(
  bundle: SeedBundle,
  guide: HeroDetailGuide,
  rarity: 'prismatic' | 'gold' | 'silver',
  limit = 2
) {
  const rows = guide.augments.filter(
    (row) =>
      bundle.augments[row.augmentId]?.rarity === rarity &&
      !bundle.excludedAugmentIds?.includes(row.augmentId) &&
      row.deltaWinRate > 0.005 &&
      row.verdict !== 'TRAP'
  )
  const cutoff = rows.some((row) => row.games >= 500) ? 500 : 200
  return rows
    .filter((row) => row.games >= cutoff)
    .sort((a, b) => b.smoothedWinRate - a.smoothedWinRate)
    .slice(0, limit)
    .flatMap((row) => {
      const meta = bundle.augments[row.augmentId]
      return meta
        ? [
            {
              augmentId: row.augmentId,
              name: meta.name,
              rarity,
              iconUrl: meta.iconUrl,
              deltaWinRate: row.deltaWinRate,
              games: row.games
            }
          ]
        : []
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
  const primaryStyle = defaultBuildStyle(hero, bundle)
  const realTotals = new Map<EffectiveBuildStyle, number>()
  for (const path of bundle.heroBuildPaths?.[hero.id] ?? []) {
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
  const primaryStyleLabel = ROUTE_LABELS[primaryStyle]
  const secondaryStyleLabel = secondaryStyle ? ROUTE_LABELS[secondaryStyle] : undefined
  const modifiers = bundle.heroModeModifiers?.[hero.id]
  const modifierSourceVerified = isModeModifierSourceVerified(bundle)
  const teamCallout =
    state?.connectionMode === 'lcu-champ-select' ? adviseTeamSwap(bundle, state) : undefined
  const gaps = analyzeAllyTeamGaps(
    bundle,
    state?.allyHeroIds ?? ctx.team.allies.map((ally) => ally.heroId),
    { allyPlayers: state?.allyPlayers }
  )
  const warning = teamCallout
    ? undefined
    : gaps.primaryGap === 'frontline'
      ? '我方偏脆，缺少前排'
      : gaps.primaryGap === 'engage'
        ? '我方有前排但缺少开团'
        : gaps.primaryGap === 'ad'
          ? '我方偏法伤，补充物理输出'
          : gaps.primaryGap === 'ap'
            ? '我方偏物理，补充法术输出'
            : gaps.primaryGap === 'waveclear-range'
              ? '我方缺少手长清线能力'
              : (ctx.threatRadar.allyDamageWarning ?? undefined)
  return {
    ...(state?.connectionMode === 'lcu-champ-select' ? { teamCallout } : {}),
    heroId: hero.id,
    heroName: hero.name,
    heroTier: hero.tier,
    primaryStyleLabel,
    secondaryStyleLabel,
    skillOrder: orderedSkills(hero.skillOrder),
    skillOrderNotice: hero.skillOrderSource?.includes('通用模式兜底') ? '通用模式兜底' : undefined,
    recommendedSpells: guide?.bestSpells[0]?.label,
    chaseAugments: {
      prismatic: guide ? selectChaseAugments(bundle, guide, 'prismatic') : [],
      gold: guide ? selectChaseAugments(bundle, guide, 'gold') : [],
      silver: guide ? selectChaseAugments(bundle, guide, 'silver') : []
    },
    compSummary: {
      adCount: ctx.threatRadar.allyAdCount ?? ctx.allyAdCount,
      apCount: ctx.threatRadar.allyApCount ?? ctx.allyApCount,
      tankCount: ctx.threatRadar.allyTankCount ?? ctx.allyTankCount,
      warning
    },
    ...(modifiers && modifierSourceVerified
      ? { modeModifierNotice: formatModeModifierNotice(modifiers) }
      : {})
  }
}
