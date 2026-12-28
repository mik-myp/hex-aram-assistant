import type { GameLiveState, SeedBundle } from '@shared/types'
import { resolveBaseItemId } from '@shared/seedMechanics'
import type { GlobalMatchContext } from './matchContext'
import { ANTI_HEAL_COMPONENT_IDS, completedItemIds, ownsItemOrEvolution } from './itemConstraints'

const FULL_ANTI_HEAL_IDS = new Set(['3075', '3165', '3033', '6609'])
const PHYSICAL_PROTECTION_IDS = new Set(['3157', '228002', '6333', '3026', '6673', '3053'])
const MAGIC_PROTECTION_IDS = new Set([
  '3102',
  '3156',
  '2504',
  '3814',
  '6673',
  '3053',
  '3157',
  '228002'
])

export function allyAntiHealCoverage(state: GameLiveState, ctx: GlobalMatchContext) {
  const { team, threatRadar: radar } = ctx
  const equipped = (items: readonly string[]) =>
    team.otherAllies.find(
      (a) =>
        a.hasAntiHeal &&
        state.allyPlayers?.some(
          (p) =>
            p.heroId === a.heroId && p.itemIds.some((id) => items.includes(resolveBaseItemId(id)))
        )
    )?.name
  const direct = equipped(['3123', '3916', '3033', '3165', '6609'])
  const reflected = equipped(['3075', '3076'])
  const ally =
    direct ?? (reflected && radar.enemyHealThreat >= 3 ? undefined : team.allyAntiHealNames[0])
  return { ally, reflected }
}

export function counterTiming(bundle: SeedBundle, state: GameLiveState, ctx: GlobalMatchContext) {
  const { team, threatRadar: radar } = ctx
  const core = completedItemIds(bundle, state.currentItemIds).length
  const baseOwned = state.currentItemIds.map(resolveBaseItemId)
  const hasComponent = baseOwned.some((id) => ANTI_HEAL_COMPONENT_IDS.has(id))
  const hasFull = baseOwned.some((id) => FULL_ANTI_HEAL_IDS.has(id))
  const { ally, reflected } = allyAntiHealCoverage(state, ctx)
  const heal =
    hasFull || ally
      ? 'covered'
      : radar.enemyHealThreat < 2
        ? 'core'
        : hasComponent && core < 2
          ? 'hold'
          : core < 1
            ? radar.enemyHealThreat >= 3
              ? 'component'
              : 'core'
            : 'finish'
  const frontline = team.enemies.filter(
    (p) =>
      p.isShortRange ||
      p.isDive ||
      bundle.heroes[p.heroId]?.roles.includes('tank') ||
      (p.style === 'TANK' && p.attackRange <= 450)
  )
  const reachable = frontline.length ? frontline : team.enemies
  const resistance = ctx.effectiveStyle === 'AP' ? 'mrItemCount' : 'armorItemCount'
  const heavy = reachable.filter((p) => p[resistance] >= 2)
  const stacked = reachable.filter((p) => p[resistance] > 0)
  const tanks = reachable.filter((p) => p.style === 'TANK')
  const projectedFrontline = tanks.length >= 2 && ctx.effectiveStyle !== 'AP'
  const penetration = heavy.length > 0 || stacked.length >= 2 || projectedFrontline
  const urgentPenetration =
    core > 0 && (heavy.length > 0 || (projectedFrontline && tanks.length >= 3))
  // Even before the second core, the held component completes this urgent purchase.
  const combineAntiHeal =
    urgentPenetration && (heal === 'hold' || heal === 'finish') && baseOwned.includes('3123')
  const canShieldBreak =
    ctx.effectiveStyle.startsWith('AD_') &&
    !team.allyAntiShieldNames.length &&
    ctx.enemyShieldThreat >= 2 &&
    core > 0
  const hasAny = (ids: ReadonlySet<string>) =>
    baseOwned.some((id) => ids.has(id)) ||
    [...ids].some((id) => ownsItemOrEvolution(bundle, state.currentItemIds, id))
  const protectedVsPhysical = hasAny(PHYSICAL_PROTECTION_IDS)
  const protectedVsMagic = hasAny(MAGIC_PROTECTION_IDS)
  const protectedFor = (incoming: 'armor' | 'mr') =>
    incoming === 'armor' ? protectedVsPhysical : protectedVsMagic
  const protectedNow = protectedVsPhysical && protectedVsMagic
  // Conditional immunity reduces speculative urgency. A repeated death is evidence it did not suffice.
  const immunity = ctx.pickedMetas.some((meta) => ['你摸不到', '神圣干预'].includes(meta.name))
  const hasDefenseThreat =
    (!immunity || state.repeatedKiller === true) &&
    core > 0 &&
    Boolean(ctx.fedBoss || (state.isDead && team.killer && state.repeatedKiller))
  const defenseFor = (incoming: 'armor' | 'mr') => !protectedFor(incoming) && hasDefenseThreat
  return {
    core,
    heal,
    ally,
    reflected,
    heavy,
    stacked,
    tanks,
    penetration,
    urgentPenetration,
    combineAntiHeal,
    canShieldBreak,
    protectedNow,
    protectedVsPhysical,
    protectedVsMagic,
    protectedFor,
    defense: hasDefenseThreat && !protectedNow,
    defenseFor
  }
}
