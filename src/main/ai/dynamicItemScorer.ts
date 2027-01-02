import type {
  DynamicBuildStep,
  EffectiveBuildStyle,
  GameLiveState,
  SeedBundle
} from '@shared/types'
import { critPurchaseDiscount, equippedCritPoints, normalizeCritChance } from '@shared/liveStats'
import type { GlobalMatchContext } from './matchContext'
import {
  AUGMENT_MECHANICS,
  buildAugmentMechanicsIndex,
  type AugmentMechanic,
  type AugmentMechanicsIndex
} from './augmentMechanicsIndex'
import { buildItemFeatureIndex, type ItemFeature, type ItemFeatureVector } from './itemFeatureIndex'
import { itemFitsStyle } from '../data/boundItemSelection'
import {
  ANTI_HEAL_COMPONENT_IDS,
  canRecommendItem,
  completedItemIds,
  ownsItemOrEvolution
} from './itemConstraints'
import { hasConfidentHeroItem, heroItemScore } from './heroItemPool'
import { augmentEffect } from './augmentItemRules'
import { CLOSE_COMBAT_RANGED_IDS } from './teamCompAnalyzer'
import { cnRate } from '../data/cnPriorCalibration'

export interface UtilityWeights {
  hero: number
  augment: number
  matchup: number
  ally: number
  slot: number
}
export interface ScoredItem {
  itemId: string
  score: number
  weights: UtilityWeights
  sourceTag: DynamicBuildStep['sourceTag']
  reason: string
  topAugmentId?: string
}
export interface DynamicScorerInput {
  bundle: SeedBundle
  state: GameLiveState
  context: GlobalMatchContext
  style: EffectiveBuildStyle
  candidateIds: readonly string[]
  requiredIds?: readonly string[]
  preferredIds?: readonly string[]
  preferredAugmentItems?: readonly {
    itemId: string
    augmentId: string
    origin?: 'hero-observed' | 'style-observed' | 'mechanic-family'
  }[]
  contextualIds?: readonly string[]
  priorityIds?: readonly string[]
  baselineIds?: readonly string[]
  /** Items that belong to the explicitly selected route/archetype (kept sticky even in late game). */
  routePreferredIds?: readonly string[]
  /** True when the player manually selected a route/style in HUD; enforces strict style boundary. */
  manualLock?: boolean
  /** True when the player explicitly selected a concrete measured build-path variant. */
  manualVariant?: boolean
  take?: number
}

type FeatureLinks = Partial<Record<AugmentMechanic, Partial<Record<ItemFeature, number>>>>
const LINKS: FeatureLinks = {
  itemHaste: { activeOrProcCd: 1, haste: 0.2 },
  spellCrit: { crit: 0.8, ap: 0.25, magicPenPct: 0.2 },
  critAttack: { crit: 0.8, attackSpeed: 0.25, ad: 0.2 },
  onHitAttackSpeed: { onHit: 0.7, attackSpeed: 0.7, ad: 0.2 },
  burnDot: { burn: 1, maxHpDamage: 0.3, ap: 0.2 },
  manaScale: { mana: 0.8, ap: 0.25, ad: 0.2 },
  healthScale: { health: 0.8, maxHpDamage: 0.3, armor: 0.2 },
  healShield: { healShieldPower: 0.7, spellvamp: 0.45, lifesteal: 0.35 },
  abilityHaste: { haste: 0.8, mana: 0.15 },
  sheenWeave: { sheen: 1, ad: 0.3, ap: 0.25 },
  resistScale: { armor: 0.55, mr: 0.55, health: 0.25 },
  lethalityBurst: { lethality: 0.7, armorPenPct: 0.55, magicPenPct: 0.2, ad: 0.2 },
  vampSustain: { lifesteal: 0.7, spellvamp: 0.7 },
  statConversion: { ad: 0.45, ap: 0.45, crit: 0.2 },
  apScale: { ap: 0.6, magicPenPct: 0.25 },
  adScale: { ad: 0.6, armorPenPct: 0.2 }
}
const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value))

const TEAR_SURVIVAL_BIAS_IDS = new Set(['3003', '3004', '3119', '2526'])

interface HeroBoundItemShare {
  totalBoundGames: number
  byAugment: Map<string, number>
}

const heroBoundShareCache = new WeakMap<SeedBundle, Map<string, Map<string, HeroBoundItemShare>>>()

function getHeroBoundItemShare(
  bundle: SeedBundle,
  heroId: string,
  itemId: string
): HeroBoundItemShare | undefined {
  let byHero = heroBoundShareCache.get(bundle)
  if (!byHero) {
    byHero = new Map()
    heroBoundShareCache.set(bundle, byHero)
  }
  let byItem = byHero.get(heroId)
  if (!byItem) {
    byItem = new Map()
    const augMap = bundle.heroAugmentItems?.[heroId]
    if (augMap) {
      for (const [augId, rows] of Object.entries(augMap)) {
        for (const row of rows) {
          const [rowItemId, , games] = row
          if (!rowItemId || games <= 0) continue
          let entry = byItem.get(rowItemId)
          if (!entry) {
            entry = { totalBoundGames: 0, byAugment: new Map() }
            byItem.set(rowItemId, entry)
          }
          entry.totalBoundGames += games
          entry.byAugment.set(augId, (entry.byAugment.get(augId) ?? 0) + games)
        }
      }
    }
    byHero.set(heroId, byItem)
  }
  return byItem.get(itemId)
}

/** Penalize off-core items whose measured play/winrate is dominated by unpicked augments (deconfounding). */
function unpickedAugmentDeconfoundPenalty(
  bundle: SeedBundle,
  heroId: string,
  itemId: string,
  itemGames: number,
  pickedAugmentIds: readonly string[],
  inCore: boolean,
  explicitOverride: boolean
): number {
  if (inCore || explicitOverride || itemGames < 200) return 0
  const share = getHeroBoundItemShare(bundle, heroId, itemId)
  if (!share || share.totalBoundGames < 120) return 0
  let pickedBoundGames = 0
  for (const augId of pickedAugmentIds) {
    pickedBoundGames += share.byAugment.get(augId) ?? 0
  }
  const unpickedBoundGames = Math.max(0, share.totalBoundGames - pickedBoundGames)
  const unpickedRatio = unpickedBoundGames / Math.max(1, itemGames)
  return unpickedRatio >= 0.55 ? -6 : 0
}

function heroWeight(
  bundle: SeedBundle,
  heroId: string,
  id: string,
  coreIds: readonly string[],
  baselineId?: string,
  explicitOverride = false,
  fitsActiveStyle = true,
  pickedAugmentIds: readonly string[] = []
): number {
  const item = bundle.items[id]
  if (!item) return 0
  const heroGames = bundle.heroes[heroId]?.games ?? 0
  const heroBaseWr = bundle.heroes[heroId]?.smoothedWinRate ?? 0.5
  const sample = (bundle.heroItems[heroId] ?? []).find((row) => row[0] === id)
  const itemGames = sample?.[1] ?? 0
  const confident = hasConfidentHeroItem(bundle, heroId, id)
  const inCore = coreIds.includes(id)
  const itemShare = itemGames / Math.max(1, heroGames)
  const firstItemBonus = baselineId ? Math.min(6, itemShare * 8) : 0
  const baselineBonus = id === baselineId ? 14 : 0
  const coreBonus = inCore ? 10 : 0
  const adoptionBonus =
    confident && fitsActiveStyle ? Math.min(5, Math.sqrt(Math.min(1, itemShare)) * 8) : 0
  const observedBonus = confident ? 3 : 0
  const offPoolPenalty = heroGames >= 5000 && !confident && !inCore && !explicitOverride ? -10 : 0
  const itemWrDelta = sample && itemGames >= 500 ? sample[2] / itemGames - heroBaseWr : 0
  const underperformPenalty =
    !explicitOverride && !TEAR_SURVIVAL_BIAS_IDS.has(id) && itemWrDelta <= -0.015
      ? clamp((itemWrDelta + 0.01) * 140, -7, 0)
      : 0
  const deconfoundPenalty = unpickedAugmentDeconfoundPenalty(
    bundle,
    heroId,
    id,
    itemGames,
    pickedAugmentIds,
    inCore,
    explicitOverride
  )
  return clamp(
    heroItemScore(bundle, heroId, id) * 30 +
      coreBonus +
      baselineBonus +
      observedBonus +
      adoptionBonus +
      firstItemBonus +
      offPoolPenalty +
      underperformPenalty +
      deconfoundPenalty,
    0,
    baselineId ? 48 : 32
  )
}

/** Mild role preferences never override a hero's measured core pool. */
function casterRoleWeight(input: DynamicScorerInput, id: string, f: ItemFeatureVector): number {
  const hero = input.context.myHero
  if (input.style !== 'AD_CASTER' || !hero) return 0
  const common = hasConfidentHeroItem(input.bundle, hero.id, id)
  if (hero.roles.includes('assassin') && !hero.roles.includes('fighter')) {
    return f.lethality * 2 - (!common && f.health > 0 && f.lethality === 0 ? 2 : 0)
  }
  return hero.roles.includes('fighter') && !common && f.lethality > 0 && f.health === 0 ? -4 : 0
}

function augmentWeight(
  input: DynamicScorerInput,
  id: string,
  features: ItemFeatureVector,
  saturation: ItemFeatureVector,
  mechanics: AugmentMechanicsIndex
): { score: number; topAugmentId?: string } {
  const heroId = input.context.myHero?.id ?? input.state.myHeroId ?? ''
  const preferredAugmentRows = input.preferredAugmentItems?.filter((row) => row.itemId === id) ?? []
  const preferredAugmentMap = new Map(preferredAugmentRows.map((row) => [row.augmentId, row]))
  const preferredAugmentIds = [...preferredAugmentMap.keys()]
  const preferredAugmentSet = new Set(preferredAugmentIds)
  const hasMappedPreference = preferredAugmentIds.length > 0
  const fallbackPreference = input.preferredIds?.includes(id) && !hasMappedPreference
  const augmentIds = [...new Set([...input.state.pickedAugmentIds, ...preferredAugmentIds])]
  const contributions = augmentIds
    .map((augmentId) => {
      const vector = mechanics[augmentId]
      let raw = 0
      if (vector)
        for (const mechanic of AUGMENT_MECHANICS) {
          for (const [feature, coefficient] of Object.entries(LINKS[mechanic] ?? {})) {
            raw +=
              vector[mechanic] *
              (features[feature as ItemFeature] ?? 0) *
              (coefficient ?? 0) *
              Math.max(0.3, 1 - saturation[feature as ItemFeature] * 0.55)
          }
        }
      const effect = augmentEffect(input.bundle, augmentId)
      const required = [...(effect.requiredItems ?? []), ...(effect.anyOfItems ?? [])].includes(id)
      const heroPrior = input.bundle.heroes[heroId]?.smoothedWinRate ?? 0.5
      const heroRows = (input.bundle.heroAugmentItems[heroId]?.[augmentId] ?? []).filter(
        (row) => row[0] === id && row[2] >= 20
      )
      let empirical = 0
      if (heroRows.length > 0) {
        // Preserve hero-level negative evidence instead of clamping to 0 and falling back to cross-hero style stats.
        empirical = heroRows.reduce((best, row) => {
          const wr = cnRate(
            input.bundle,
            `augment-item:${heroId}:${augmentId}:${id}`,
            row[3] / row[2]
          )
          const value = ((14 * row[2]) / (row[2] + 80)) * clamp((wr - heroPrior) * 7, -0.5, 1)
          return Math.max(best, value)
        }, -Infinity)
      } else {
        // Fall back to CN crowdsourced style-level augment-item observations only when hero-level sample is still sparse.
        const styleRow = input.bundle.styleAugmentItems?.[input.style]?.[augmentId]?.find(
          (row) => row[0] === id && row[1] >= 20
        )
        if (styleRow) {
          const [, styleGames, styleWins] = styleRow
          const styleWr = styleWins / styleGames
          empirical =
            ((10 * styleGames) / (styleGames + 140)) * clamp((styleWr - heroPrior) * 6, 0, 1)
        }
      }
      const prefEntry = preferredAugmentMap.get(augmentId)
      const preferred = prefEntry
        ? prefEntry.origin === 'style-observed'
          ? empirical < 0
            ? 0
            : 4
          : prefEntry.origin === 'hero-observed' && empirical < 0
            ? 0
            : 12
        : 0
      return { augmentId, score: raw * 7 + (required ? 14 : 0) + empirical + preferred }
    })
    .sort((a, b) => b.score - a.score)
  const fallbackBonus = fallbackPreference ? 12 : 0
  const attributed = preferredAugmentIds.length
    ? contributions.find((row) => preferredAugmentSet.has(row.augmentId))
    : contributions.find((row) => row.score > 0)
  return {
    score: clamp(
      contributions.reduce((sum, row) => sum + row.score, fallbackBonus),
      0,
      38
    ),
    topAugmentId: attributed?.augmentId
  }
}

function augmentSaturation(
  input: DynamicScorerInput,
  mechanics: AugmentMechanicsIndex
): Partial<ItemFeatureVector> {
  const signals: Partial<ItemFeatureVector> = {}
  for (const id of input.state.pickedAugmentIds) {
    const meta = input.bundle.augments[id]
    const text = `${meta?.name} ${meta?.desc}`
    for (const [feature, pattern] of [
      ['crit', /暴击几率/],
      ['haste', /技能急速/],
      ['health', /最大生命值/]
    ] as const) {
      if (pattern.test(text) && mechanics[id])
        signals[feature] = Math.min(0.6, (signals[feature] ?? 0) + 0.2)
    }
  }
  return signals
}

function matchupWeight(
  input: DynamicScorerInput,
  f: ItemFeatureVector,
  id: string,
  slot: number
): number {
  const { threatRadar: radar, team } = input.context
  let score = 0
  const heavyEnemyArmor = team.enemies.some((p) => p.armorItemCount >= 2)
  const heavyEnemyMr = team.enemies.some((p) => p.mrItemCount >= 2)
  if (
    radar.enemyTankCount >= 2 ||
    (radar.enemyHeartsteelCount ?? 0) >= 2 ||
    (radar.enemyHealthStackers ?? 0) >= 2 ||
    input.context.enemyArmorStackers + input.context.enemyMrStackers >= 2 ||
    (input.style === 'AP' && heavyEnemyMr) ||
    (styleIsAd(input.style) && heavyEnemyArmor)
  ) {
    // Only rush % penetration at slot 1 when enemies actually stacked 2+ resistance items;
    // otherwise finish 2nd core item first and spike % pen at slots 2-4.
    const earlyPenScale =
      slot < 2
        ? (input.style === 'AP' && heavyEnemyMr) || (styleIsAd(input.style) && heavyEnemyArmor)
          ? 0.8
          : 0.25
        : 1
    const penScore =
      (input.style === 'AP'
        ? f.magicPenPct * (heavyEnemyMr ? 12 : 8)
        : styleIsAd(input.style)
          ? f.armorPenPct * (heavyEnemyArmor ? 12 : 8) +
            (input.context.myHero?.damageType === 'MIXED' ? f.magicPenPct * 3 : 0)
          : Math.max(f.armorPenPct, f.magicPenPct) * 5) * earlyPenScale
    score += f.maxHpDamage * (slot < 2 ? 4 : 9) + penScore + f.onHit * 2
  } else if (radar.enemyTankCount === 0) score += f.lethality * 8 + f.crit * 4 - f.maxHpDamage * 5
  if (radar.enemyHealThreat >= 2 && team.allyAntiHealNames.length === 0) {
    const holdingAntiHealComponent = input.state.currentItemIds.some((itemId) =>
      ANTI_HEAL_COMPONENT_IDS.has(itemId)
    )
    // When already holding an 800g anti-heal component early (slots 0-1), let core items finish
    // before upgrading the full anti-heal item in slots 2-4.
    const antiHealWeight =
      holdingAntiHealComponent && slot < 2
        ? 4
        : radar.enemyHealThreat >= 3
          ? slot === 0
            ? 22
            : 26
          : 14
    score += f.antiHeal * antiHealWeight
  }
  if (
    styleIsAd(input.style) &&
    input.context.enemyShieldThreat >= 2 &&
    team.allyAntiShieldNames.length === 0
  ) {
    score += f.antiShield * 18
  }
  const heroIdForRange = input.context.myHero?.id ?? input.state.myHeroId ?? ''
  const heroRange =
    input.state.liveStats?.stats.attackRange ??
    input.bundle.heroCombatProfiles?.[heroIdForRange]?.attackRange ??
    (input.style === 'TANK' ? 175 : 500)
  const isPureTank = input.style === 'TANK'
  const isMeleeBruiser =
    !isPureTank &&
    (heroRange < 350 ||
      (input.style === 'AD_CASTER' &&
        input.context.myHero?.roles.includes('fighter') === true &&
        !input.context.myHero.roles.includes('assassin')))
  // True tanks buy resistance from slot 0; melee carries/fighters finish their first core before
  // pivoting into defensive resistance (avoiding #1 Maw / triple-MR tank stacking on carries).
  const resistWeight = isPureTank
    ? 20
    : isMeleeBruiser
      ? slot === 0
        ? 4
        : slot === 1
          ? 8
          : 15
      : slot < 2
        ? 2
        : 7
  const offResistPenalty = isPureTank ? 2 : isMeleeBruiser ? 1 : 0.5
  const resistHealthBonus = isPureTank ? 3 : isMeleeBruiser ? 1.5 : 0.5
  if (radar.enemyApRatio >= 0.62)
    score += f.mr * resistWeight + f.health * resistHealthBonus - f.armor * offResistPenalty
  if (radar.enemyApRatio <= 0.38)
    score += f.armor * resistWeight + f.health * resistHealthBonus - f.mr * offResistPenalty
  if (input.context.fedBoss) {
    const bossDamageType = input.context.fedBossHero?.damageType
    const bossResistScale = isPureTank ? 5 : slot === 0 ? 1.5 : 3.5
    score +=
      bossDamageType === 'AP'
        ? f.mr * bossResistScale
        : bossDamageType === 'AD'
          ? f.armor * bossResistScale
          : f.armor * (bossResistScale * 0.5) + f.mr * (bossResistScale * 0.5)
  }
  const heroId = input.context.myHero?.id ?? input.state.myHeroId ?? ''
  const hpStackBrawler =
    input.style === 'TANK' ||
    input.context.myHero?.roles.includes('tank') === true ||
    (input.style === 'AD_CASTER' &&
      input.context.myHero?.roles.includes('fighter') === true &&
      !input.context.myHero.roles.includes('assassin') &&
      !input.context.myHero.roles.includes('mage'))
  if (
    input.context.meleeBrawlLobby &&
    input.context.selfHpStackEligible &&
    hpStackBrawler &&
    ['3084', '3748', '2501', '2502'].includes(id)
  )
    score += id === '3084' ? 8 : 6
  if (input.context.heavyPokeLobby && (input.style === 'TANK' || input.context.selfShortRange)) {
    if (id === '3084' && !(input.manualVariant && input.baselineIds?.includes('3084'))) score -= 6
    if (id === '3083') score += 7
  }
  return clamp(score, -6, 26)
}

function styleIsAd(style: EffectiveBuildStyle): boolean {
  return style.startsWith('AD_')
}

function allyWeight(input: DynamicScorerInput, f: ItemFeatureVector, itemId: string): number {
  const { team, effectiveStyle } = input.context
  let score = 0
  if (team.allyAntiHealNames.length && f.antiHeal) score -= 8
  if (team.allyAntiShieldNames.length && f.antiShield) score -= 6
  const auraOwners = team.allyUniqueAuraOwners ?? {}
  if (
    itemId !== '6695' &&
    auraOwners[itemId as keyof typeof auraOwners] &&
    !ownsItemOrEvolution(input.bundle, input.state.currentItemIds, itemId)
  ) {
    // Non-stacking team shred/aura (Black Cleaver / Bloodletter's / Frozen Heart / Abyssal Mask)
    score -= 4.5
  }
  if ((effectiveStyle === 'SUPPORT' || effectiveStyle === 'TANK') && team.allyFedCarry) {
    score += f.healShieldPower * 6 + f.activeOrProcCd * 4
  }
  if (input.context.allyApCount >= 4 && effectiveStyle === 'AP') score += f.magicPenPct * 4
  if (input.context.allyAdCount >= 4 && effectiveStyle.startsWith('AD_')) score += f.armorPenPct * 4
  return clamp(score, -10, 10)
}

/**
 * Conservative empirical purchase-order bonus from CN crowdsourced `.v4` `heroDecisions`
 * (`n0/n1/n2` slot order, `i<prev>` 1st->2nd transition, `a<slot>:<aug>`, `s<slot>:<style>:<aug>`,
 * and `p<slot>:<aug1>:<aug2>`). Never activates below 25 observed games.
 */
function cnDecisionOrderWeight(
  bundle: SeedBundle,
  heroId: string,
  style: EffectiveBuildStyle,
  slot: number,
  owned: readonly string[],
  pickedAugmentIds: readonly string[],
  itemId: string
): number {
  const evidence = bundle.cnDecisionEvidence
  if (!evidence || slot > 2) return 0
  const prior = bundle.heroes[heroId]?.smoothedWinRate ?? 0.5
  const conditions: string[] = []
  const picked = [...new Set(pickedAugmentIds)].sort()
  if (picked.length >= 2) {
    for (let i = 0; i < picked.length; i++) {
      for (let j = i + 1; j < picked.length; j++) {
        conditions.push(`p${slot}:${picked[i]}:${picked[j]}`)
      }
    }
  }
  for (const augId of picked) {
    conditions.push(`s${slot}:${style}:${augId}`)
    conditions.push(`a${slot}:${augId}`)
  }
  if (slot === 1 && owned.length === 1) {
    conditions.push(`i${owned[0]}`)
  }
  conditions.push(`s${slot}:${style}`, `n${slot}`)

  let bestScore = 0
  let bestMagnitude = 0
  for (const cond of conditions) {
    const row = evidence[`${heroId}|${cond}|${itemId}`]
    if (!row || row.games < 25) continue
    const wr = row.wins / row.games
    const shrunk = (row.games / (row.games + 60)) * Math.min(1, row.weight)
    const raw = shrunk * clamp((wr - prior) * 14, -3, 4.5)
    if (Math.abs(raw) > bestMagnitude) {
      bestMagnitude = Math.abs(raw)
      bestScore = raw
    }
  }
  return clamp(bestScore, -3, 4.5)
}

function slotWeight(slot: number, f: ItemFeatureVector): number {
  if (slot === 0)
    return clamp(
      f.standaloneStarter * 12 +
        f.attackSpeed * 3 +
        f.haste * 2 +
        f.lifesteal * 2 -
        f.multiplierCap * 18,
      -18,
      12
    )
  if (slot === 1) return clamp(-Math.max(f.armorPenPct, f.magicPenPct) * 2.5, -4, 0)
  if (slot === 2 || slot === 3)
    return clamp(f.multiplierCap * 10 + Math.max(f.armorPenPct, f.magicPenPct) * 3, -3, 12)
  return clamp(f.armor * 2 + f.mr * 2 + f.health * 2 + f.activeOrProcCd * 2, -4, 10)
}

function explanation(
  row: UtilityWeights,
  input: DynamicScorerInput,
  id: string,
  topAugmentId?: string
): Pick<ScoredItem, 'sourceTag' | 'reason'> {
  const { threatRadar: radar } = input.context
  if (
    id === '6695' &&
    input.contextualIds?.includes(id) &&
    input.context.enemyShieldThreat >= 2 &&
    input.context.team.allyAntiShieldNames.length === 0
  ) {
    return { sourceTag: '打坦穿透', reason: '敌方护盾较多，优先破盾' }
  }
  if (id === '3143' && input.contextualIds?.includes(id) && input.context.enemyCritThreats >= 2) {
    return { sourceTag: '防秒抗性', reason: '敌方暴击威胁高，优先减伤' }
  }
  if (input.requiredIds?.includes(id)) {
    const name = input.bundle.augments[topAugmentId ?? '']?.name ?? '已选海克斯'
    return { sourceTag: '海克斯变阵', reason: `【${name.slice(0, 8)}】任务装备优先` }
  }
  if (input.preferredIds?.includes(id)) {
    const name = input.bundle.augments[topAugmentId ?? '']?.name ?? '已选海克斯'
    return { sourceTag: '海克斯变阵', reason: `【${name.slice(0, 8)}】机制协同` }
  }
  if (row.augment >= Math.max(row.matchup, row.ally, row.hero, row.slot) && row.augment > 0) {
    const name = input.bundle.augments[topAugmentId ?? '']?.name ?? '已选海克斯'
    return { sourceTag: '海克斯变阵', reason: `【${name.slice(0, 8)}】机制适配` }
  }
  if (row.matchup >= Math.max(row.hero, row.augment, row.ally, row.slot) && row.matchup > 0) {
    if (
      radar.enemyHealThreat >= 2 &&
      input.context.team.allyAntiHealNames.length === 0 &&
      input.bundle.itemConstraints?.[id]?.hasAntiHeal
    ) {
      return { sourceTag: '重伤克制', reason: `敌方强回复，补重伤` }
    }
    if (
      styleIsAd(input.style) &&
      input.context.enemyShieldThreat >= 2 &&
      /护盾.{0,8}(?:降低|削减|摧毁|穿透)|(?:降低|削减|摧毁|穿透).{0,8}护盾/.test(
        input.bundle.items[id]?.fullDesc ?? ''
      )
    ) {
      return { sourceTag: '打坦穿透', reason: '敌方护盾较多，优先破盾' }
    }
    if (radar.enemyTankCount >= 2) return { sourceTag: '打坦穿透', reason: '敌方前排较多，补穿透' }
    return {
      sourceTag: '防秒抗性',
      reason: radar.enemyApRatio > 0.5 ? '敌方法伤偏高，补魔抗' : '敌方物伤偏高，补护甲'
    }
  }
  if (row.ally > Math.max(row.hero, row.augment, row.matchup, row.slot))
    return { sourceTag: '团队补位', reason: '补强团队保护与协同' }
  return {
    sourceTag: '常规核心',
    reason: input.bundle.items[id]?.brief.slice(0, 24) || '英雄合法核心参考'
  }
}

/**
 * Computes effective crit chance while protecting against Live API panel lag right after a
 * verified fixed-crit augment (e.g. Critical Strikes +50%) is confirmed: uses the higher of
 * the live panel or (equipped crit + verified fixed-crit augment points), never double-adding.
 */
function effectiveCritDiscount(
  bundle: SeedBundle,
  state: GameLiveState,
  usedItems: readonly string[]
): number {
  const panelRaw = state.liveStats?.stats.critChance
  const panelPoints =
    panelRaw !== undefined && Number.isFinite(panelRaw) ? normalizeCritChance(panelRaw) * 100 : 0
  const itemPoints = equippedCritPoints(bundle, usedItems)
  let verifiedAugmentCrit = 0
  for (const id of state.pickedAugmentIds) {
    const record = state.pickedAugments?.find((p) => p.augmentId === id)
    if (record && record.source === 'auto-inferred') continue
    const desc = bundle.augments[id]?.desc ?? ''
    const match = /(?:获得|提供|增加)\s*(\d+)%\s*暴击几率/.exec(desc)
    if (match) verifiedAugmentCrit += Number(match[1])
  }
  const effectivePoints = Math.min(100, Math.max(panelPoints, itemPoints + verifiedAugmentCrit))
  return critPurchaseDiscount(effectivePoints / 100) ?? 0
}

export function scoreDynamicItemPool(input: DynamicScorerInput): ScoredItem[] {
  const { bundle, state, context, style } = input
  const heroId = context.myHero?.id ?? state.myHeroId ?? ''
  const features = buildItemFeatureIndex(bundle)
  const mechanics = buildAugmentMechanicsIndex(bundle.augments)
  const granted = augmentSaturation(input, mechanics)
  const required = input.requiredIds ?? []
  const owned = completedItemIds(bundle, state.currentItemIds)
  const used = [...state.currentItemIds]
  const results: ScoredItem[] = []
  const limit = Math.max(0, input.take ?? 5)
  for (let index = 0; index < limit; index++) {
    const slot = Math.min(4, owned.length + index)
    const legal = [...new Set(input.candidateIds)].filter((id) => {
      if (
        !bundle.items[id] ||
        ownsItemOrEvolution(bundle, used, id) ||
        !canRecommendItem(
          bundle,
          state,
          id,
          results.map((row) => row.itemId)
        )
      )
        return false
      const vector = features[id]
      const lateMultiplier =
        vector.multiplierCap >= 0.85 || vector.armorPenPct >= 0.85 || vector.magicPenPct >= 0.85
      const hasCoreAugmentOverride =
        input.requiredIds?.includes(id) ||
        input.preferredIds?.includes(id) ||
        input.baselineIds?.[0] === id ||
        (context.route.source === 'manual' && context.route.itemIds[0] === id)
      if (slot === 0 && owned.length < 2 && lateMultiplier && !hasCoreAugmentOverride) return false
      const styleOverride =
        required.includes(id) ||
        input.preferredIds?.includes(id) ||
        input.contextualIds?.includes(id) ||
        input.priorityIds?.includes(id) ||
        context.route.itemIds.includes(id) ||
        Boolean(input.routePreferredIds?.includes(id))
      // When the player explicitly locks a route/style in HUD, enforce strict style boundaries so
      // late-game switching never collapses every route back into the hero's generic pool, while
      // still permitting scoped defensive responses under extreme single-damage pressure.
      if (input.manualLock) {
        const extremeDefensiveNeed =
          (context.threatRadar.enemyApRatio >= 0.72 && vector.mr > 0) ||
          (context.threatRadar.enemyApRatio <= 0.28 && vector.armor > 0)
        return (
          styleOverride ||
          itemFitsStyle(bundle, id, style, style === 'AD_CRIT') ||
          (extremeDefensiveNeed && hasConfidentHeroItem(bundle, heroId, id))
        )
      }
      return (
        styleOverride ||
        hasConfidentHeroItem(bundle, heroId, id) ||
        itemFitsStyle(bundle, id, style, true)
      )
    })
    if (!legal.length) break
    const requiredId = required.find((id) => legal.includes(id))
    const ranked = legal
      .map((id) => {
        const vector = features[id]
        const saturation = Object.fromEntries(
          Object.keys(vector).map((key) => [
            key,
            Math.min(
              1.6,
              (granted[key as ItemFeature] ?? 0) +
                Math.max(0, ...used.map((old) => features[old]?.[key as ItemFeature] ?? 0))
            )
          ])
        ) as ItemFeatureVector
        const augment = augmentWeight(input, id, vector, saturation, mechanics)
        const activeReactiveCounter =
          (vector.antiHeal > 0 && context.threatRadar.enemyHealThreat >= 2) ||
          (vector.antiShield > 0 && context.enemyShieldThreat >= 2)
        const explicitOverride = Boolean(
          required.includes(id) ||
          input.preferredIds?.includes(id) ||
          input.contextualIds?.includes(id) ||
          input.priorityIds?.includes(id) ||
          activeReactiveCounter
        )
        const fitsActiveStyle = itemFitsStyle(bundle, id, style, true)
        const baselineIndex = input.baselineIds?.indexOf(id) ?? -1
        const inBaselineCore = baselineIndex >= 0
        const inRoutePreferred = Boolean(input.routePreferredIds?.includes(id))
        // For concrete measured variants (e.g. Collector vs Yun Tal, or Annie Malignance+Shadowflame+Deathcap
        // vs Malignance+Rylai), preserve the variant's core order across slots.
        // For broad style locks (e.g. "AP"), keep late-game slots (owned > 0) sticky without suppressing
        // early augment/matchup responses (e.g. Goliath or full-AP MR).
        const manualRouteBonus = input.manualVariant
          ? inBaselineCore
            ? baselineIndex === slot
              ? 22
              : 10
            : inRoutePreferred
              ? 4
              : 0
          : input.manualLock && owned.length > 0
            ? inBaselineCore
              ? 7
              : inRoutePreferred
                ? 4
                : 0
            : 0
        const extremeDefensiveItem =
          (context.threatRadar.enemyApRatio >= 0.72 && vector.mr > 0) ||
          (context.threatRadar.enemyApRatio <= 0.28 && vector.armor > 0)
        const critCapDiscount = effectiveCritDiscount(bundle, state, used)
        const critOverflowPenalty =
          critCapDiscount > 0 &&
          vector.crit >= 0.8 &&
          id !== '3031' &&
          !explicitOverride &&
          vector.armorPenPct < 0.8
            ? 8 * critCapDiscount
            : 0
        const offStylePenalty = fitsActiveStyle
          ? 0
          : input.manualLock
            ? explicitOverride || inRoutePreferred || extremeDefensiveItem
              ? 4
              : 22
            : explicitOverride || inRoutePreferred || extremeDefensiveItem
              ? 4
              : 14
        const weights: UtilityWeights = {
          hero:
            heroWeight(
              bundle,
              heroId,
              id,
              [...new Set([...context.route.itemIds, ...(input.baselineIds ?? [])])],
              index === 0 && owned.length === 0 ? input.baselineIds?.[0] : undefined,
              explicitOverride || inRoutePreferred,
              fitsActiveStyle,
              input.state.pickedAugmentIds
            ) +
            manualRouteBonus -
            offStylePenalty -
            critOverflowPenalty +
            casterRoleWeight(input, id, vector),
          augment: augment.score,
          matchup:
            matchupWeight(input, vector, id, slot) + (input.priorityIds?.includes(id) ? 6 : 0),
          ally: allyWeight(input, vector, id),
          slot:
            slotWeight(slot, vector) +
            cnDecisionOrderWeight(bundle, heroId, style, slot, owned, state.pickedAugmentIds, id)
        }
        return {
          id,
          weights,
          topAugmentId: augment.topAugmentId,
          score: Object.values(weights).reduce((sum, value) => sum + value, 0)
        }
      })
      .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    const chosen = requiredId ? ranked.find((row) => row.id === requiredId)! : ranked[0]
    used.push(chosen.id)
    const reason = explanation(chosen.weights, input, chosen.id, chosen.topAugmentId)
    results.push({
      itemId: chosen.id,
      score: Math.round(chosen.score * 100) / 100,
      weights: chosen.weights,
      topAugmentId: chosen.topAugmentId,
      ...reason
    })
  }
  return results
}
