import type { DynamicBuildStep, GameLiveState, SeedBundle } from '@shared/types'
import { resolveBaseItemId } from '@shared/seedMechanics'
import type { GlobalMatchContext } from './matchContext'
import { itemConstraint } from './itemConstraints'

const ENEMY_SHIELD_ITEMS = new Set(['6692', '3053', '6673', '3190', '3156', '3119', '3121', '3040'])
const ENEMY_HEAL_ITEMS = new Set(['3072', '6610', '2502', '6617', '3074', '3146', '3107', '3153'])
const ANTI_HEAL_ITEMS = new Set(['3033', '3165', '3075', '6609', '3123', '3916', '3076'])
const CRIT_CORE_ITEMS = new Set(['3031', '3032', '3085', '3094', '3046', '6676'])

function formatMatchClock(atSec: number): string {
  const safe = Math.max(0, Math.floor(atSec))
  const min = Math.floor(safe / 60)
  const sec = safe % 60
  return `${min}:${String(sec).padStart(2, '0')}`
}

/**
 * Generates a concise real-time counter callout when an enemy recently completes
 * a key resistance, crit, Heartsteel, shield, or sustain item.
 */
export function buildEnemyPurchaseNote(
  bundle: SeedBundle,
  state: GameLiveState,
  ctx: GlobalMatchContext,
  plan: readonly DynamicBuildStep[]
): string | undefined {
  if (state.connectionMode !== 'live-in-game' && state.connectionMode !== 'simulator') return
  const purchases = state.enemyPurchases
  if (!purchases?.length) return

  const style = ctx.effectiveStyle
  const pending = plan.filter((step) => !step.owned)

  for (const entry of purchases) {
    const baseId = resolveBaseItemId(entry.itemId)
    const item = bundle.items[baseId] ?? bundle.items[entry.itemId]
    const hero = bundle.heroes[entry.heroId]
    if (!item || !hero || item.totalGold < 2000 || item.types.includes('Boots')) continue
    const stillHeld = state.enemyPlayers.some(
      (p) =>
        p.heroId === entry.heroId &&
        p.itemIds.some((owned) => resolveBaseItemId(owned) === baseId || owned === entry.itemId)
    )
    if (!stillHeld) continue

    const clock = formatMatchClock(entry.atSec)
    const prefix = `${clock} ${hero.name}新出【${item.name}】`
    const c = itemConstraint(bundle, baseId)

    // 1. Enemy completed armor/MR item -> suggest matching penetration item in plan
    const penGroup =
      style === 'AP' && (c.mr ?? 0) >= 35
        ? 'voidpen'
        : style.startsWith('AD_') && (c.armor ?? 0) >= 35
          ? 'lastwhisper'
          : null
    if (penGroup) {
      const penStep = pending.find((step) =>
        itemConstraint(bundle, step.itemId).exclusiveGroups?.includes(penGroup)
      )
      if (penStep && bundle.items[penStep.itemId]) {
        return `${prefix} → 应对【${bundle.items[penStep.itemId].name}】（${penGroup === 'voidpen' ? '穿魔抗' : '穿护甲'}）`
      }
    }

    // 2. Enemy completed Heartsteel -> suggest %HP shred item
    if (baseId === '3084') {
      const hpShred = pending.find((step) => ['3153', '6653'].includes(step.itemId))
      if (hpShred && bundle.items[hpShred.itemId]) {
        return `${prefix} → 应对【${bundle.items[hpShred.itemId].name}】（百分比生命伤害）`
      }
    }

    // 3. Enemy completed Crit core while we are tank -> highlight Randuin's Omen
    if (style === 'TANK' && (CRIT_CORE_ITEMS.has(baseId) || c.hasCrit)) {
      const randuin = pending.find((step) => step.itemId === '3143')
      if (randuin && bundle.items['3143']) {
        return `${prefix} → 留意【${bundle.items['3143'].name}】（暴击减伤）`
      }
    }

    // 4. Enemy completed Shield item -> suggest Serpent's Fang if no ally owns it
    if (
      ENEMY_SHIELD_ITEMS.has(baseId) &&
      ctx.enemyShieldThreat >= 2 &&
      ctx.team.allyAntiShieldNames.length === 0
    ) {
      const fang = pending.find((step) => step.itemId === '6695')
      if (fang && bundle.items['6695']) {
        return `${prefix} → 应对【${bundle.items['6695'].name}】（破盾）`
      }
    }

    // 5. Enemy healer completed healing/lifesteal item -> suggest anti-heal if team lacks it
    if (
      ENEMY_HEAL_ITEMS.has(baseId) &&
      ctx.team.allyAntiHealNames.length === 0 &&
      ctx.team.enemies.some((p) => p.heroId === entry.heroId && p.isHealer)
    ) {
      const antiHeal = pending.find((step) => ANTI_HEAL_ITEMS.has(step.itemId))
      if (antiHeal && bundle.items[antiHeal.itemId]) {
        return `${prefix} → 应对【${bundle.items[antiHeal.itemId].name}】（压回复）`
      }
    }
  }

  return undefined
}
