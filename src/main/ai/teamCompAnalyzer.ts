import type { EffectiveBuildStyle, GameLiveState, HeroMeta, SeedBundle } from '@shared/types'
import type { LiveTeamPlayer, ResistanceFocus } from '@shared/teamTypes'
import { itemConstraint, resolveBaseItemId } from './itemConstraints'
import { SUPPORT_ITEM_IDS } from '../data/boundItemSelection'

const ANTI_HEAL = new Set(['3123', '3916', '3076', '3033', '3165', '3075', '6609'])
const ANTI_SHIELD = new Set(['6695'])
export const UNIQUE_TEAM_AURA_ITEM_IDS = ['3071', '8010', '6695', '3110', '8020'] as const
export type UniqueTeamAuraItemId = (typeof UNIQUE_TEAM_AURA_ITEM_IDS)[number]
const UNIQUE_TEAM_AURA_SET = new Set<string>(UNIQUE_TEAM_AURA_ITEM_IDS)
const STRONG_HEAL_ITEMS = new Set(['3072', '6610', '2502', '6617', '3074', '3146', '3107'])
const LIGHT_SUSTAIN_ITEMS = new Set(['3153', '4633', '3065', '6631'])
const ENEMY_SHIELD_ITEMS = new Set(['6692', '3053', '6673', '3190', '3156', '3119', '3121', '3040'])
const ENCHANTERS = new Set(['16', '37', '40', '43', '117', '267', '350', '902'])
const ENGAGE = new Set([
  '12',
  '32',
  '54',
  '57',
  '59',
  '89',
  '111',
  '113',
  '154',
  '412',
  '497',
  '526'
])
const HEALERS = new Set(['8', '16', '19', '36', '37', '50', '154', '266', '267', '350', '517'])
const POKE = new Set([
  '101',
  '115',
  '99',
  '126',
  '76',
  '110',
  '96',
  '81',
  '161',
  '142',
  '45',
  '143',
  '63'
])
const SHIELDERS = new Set(['40', '43', '117', '147', '497', '98', '223', '89', '111', '61'])
export const CLOSE_COMBAT_RANGED_IDS = new Set(['6', '8', '50', '104', '412', '497'])

export interface PlayerCombatProfile {
  heroId: string
  name: string
  style: 'AP' | 'AD' | 'TANK' | 'SUPPORT' | 'MIXED'
  magicShare: number
  physicalWeight: number
  magicWeight: number
  armorStacker: boolean
  mrStacker: boolean
  armorItemCount: number
  mrItemCount: number
  healthStacker: boolean
  attackRange: number
  isShortRange: boolean
  hasHeartsteel: boolean
  hasAntiHeal: boolean
  hasAntiShield: boolean
  uniqueAuraItemIds: UniqueTeamAuraItemId[]
  hasHealItem: boolean
  hasShieldItem: boolean
  isFed: boolean
  hasEngage: boolean
  isHealer: boolean
  isShielder: boolean
  isPoke: boolean
  isDive: boolean
  isCrit: boolean
}
export function playerCombatProfile(
  bundle: SeedBundle,
  hero: HeroMeta,
  player?: LiveTeamPlayer
): PlayerCombatProfile {
  const profile = bundle.heroCombatProfiles?.[hero.id]
  const prior =
    profile?.magicDamageShare ??
    (hero.damageType === 'AP' ? 0.8 : hero.damageType === 'AD' ? 0.2 : 0.5)
  let physicalWeight = 1500 * (1 - prior)
  let magicWeight = 1500 * prior
  let apGold = 0
  let adGold = 0
  let tankGold = 0
  let supportGold = 0
  let armorStacker = false
  let mrStacker = false
  let armorItemCount = 0
  let mrItemCount = 0
  let healthStacker = false
  let hasAntiHeal = false
  let hasAntiShield = false
  const uniqueAuraItemIds = new Set<UniqueTeamAuraItemId>()
  let strongHealCount = 0
  let sustainItemCount = 0
  let shieldItemCount = 0
  let isCrit = false
  let totalBonusHp = 0
  const normalizedItemIds = (player?.itemIds ?? []).map((rawId) => resolveBaseItemId(rawId))
  const hasHeartsteel = normalizedItemIds.includes('3084')
  const attackRange =
    profile?.attackRange ??
    (hero.roles.some((role) => ['tank', 'fighter', 'assassin'].includes(role)) ? 175 : 550)
  for (const id of normalizedItemIds) {
    const item = bundle.items[id]
    if (!item) continue
    const c = itemConstraint(bundle, id)
    totalBonusHp += c.hp ?? 0
    hasAntiHeal ||= c.hasAntiHeal === true || ANTI_HEAL.has(id)
    hasAntiShield ||= ANTI_SHIELD.has(id)
    if (UNIQUE_TEAM_AURA_SET.has(id)) uniqueAuraItemIds.add(id as UniqueTeamAuraItemId)
    if (STRONG_HEAL_ITEMS.has(id)) {
      strongHealCount++
      sustainItemCount++
    } else if (LIGHT_SUSTAIN_ITEMS.has(id)) {
      sustainItemCount++
    }
    if (ENEMY_SHIELD_ITEMS.has(id)) shieldItemCount++
    if (item.types.includes('Boots')) continue
    const ap = c.ap ?? (item.types.includes('SpellDamage') ? 50 : 0)
    const ad = c.ad ?? (item.types.includes('Damage') ? 40 : 0)
    if (ap + ad > 0) {
      magicWeight += (item.totalGold * ap) / (ap + ad)
      physicalWeight += (item.totalGold * ad) / (ap + ad)
    }
    if (item.totalGold < 2000) continue
    apGold += ap > 0 ? (item.totalGold * ap) / Math.max(1, ap + ad) : 0
    adGold += ad > 0 ? (item.totalGold * ad) / Math.max(1, ap + ad) : 0
    const armor = c.armor ?? 0
    const mr = c.mr ?? 0
    const hp = c.hp ?? 0
    if (armor >= 40) {
      armorStacker = true
      armorItemCount++
    }
    if (mr >= 40) {
      mrStacker = true
      mrItemCount++
    }
    healthStacker ||= hp >= 600
    isCrit ||= c.hasCrit === true || item.types.includes('CriticalStrike')
    if (ap + ad === 0 && (armor >= 40 || mr >= 40 || hp >= 400 || item.category === 'tank'))
      tankGold += item.totalGold
    if (SUPPORT_ITEM_IDS.has(id) || item.category === 'support') supportGold += item.totalGold
  }
  const hasHealItem = strongHealCount >= 1 || sustainItemCount >= 2
  const hasShieldItem = shieldItemCount >= 1
  const isFed = Boolean(player && player.kills >= 6 && player.kills - player.deaths >= 4)
  const magicShare = magicWeight / (physicalWeight + magicWeight)
  let style: PlayerCombatProfile['style'] =
    hero.damageType === 'TANK' || hero.roles.includes('tank')
      ? 'TANK'
      : hero.damageType === 'AP'
        ? 'AP'
        : hero.damageType === 'AD'
          ? 'AD'
          : 'MIXED'
  if (apGold + adGold + tankGold + supportGold > 0) {
    style =
      supportGold > 0 && supportGold >= Math.max(apGold, adGold, tankGold)
        ? 'SUPPORT'
        : tankGold > 0 && tankGold >= Math.max(apGold, adGold)
          ? 'TANK'
          : apGold >= adGold * 1.3
            ? 'AP'
            : adGold >= apGold * 1.3
              ? 'AD'
              : 'MIXED'
  } else if (ENCHANTERS.has(hero.id)) style = 'SUPPORT'
  return {
    heroId: hero.id,
    name: hero.name,
    style,
    magicShare,
    physicalWeight: physicalWeight * (isFed ? 1.5 : 1),
    magicWeight: magicWeight * (isFed ? 1.5 : 1),
    armorStacker,
    mrStacker,
    armorItemCount,
    mrItemCount,
    healthStacker: healthStacker || hasHeartsteel || totalBonusHp >= 800,
    attackRange,
    isShortRange: hero.id !== '10' && attackRange <= 350,
    hasHeartsteel,
    hasAntiHeal,
    hasAntiShield,
    uniqueAuraItemIds: [...uniqueAuraItemIds],
    hasHealItem,
    hasShieldItem,
    isFed,
    hasEngage: ENGAGE.has(hero.id) && (style === 'TANK' || style === 'AD' || style === 'MIXED'),
    isHealer: profile?.isHeavyHealer === true || HEALERS.has(hero.id) || hasHealItem,
    isShielder: profile?.isHeavyShielder === true || SHIELDERS.has(hero.id) || hasShieldItem,
    isPoke: profile?.isHeavyPoke === true || POKE.has(hero.id),
    isDive:
      profile?.isDiveThreat ?? hero.roles.some((role) => role === 'assassin' || role === 'fighter'),
    isCrit
  }
}

/** >=60% turns on a resistance recommendation; only <50% turns it off. State belongs to this match. */
export function updateResistanceFocus(
  magicShare: number,
  previous?: ResistanceFocus
): ResistanceFocus {
  const physicalShare = 1 - magicShare
  return {
    armor: previous?.armor ? physicalShare >= 0.5 : physicalShare >= 0.6,
    mr: previous?.mr ? magicShare >= 0.5 : magicShare >= 0.6
  }
}
export function analyzeTeamComposition(
  bundle: SeedBundle,
  state: GameLiveState,
  heroId?: string,
  ownStyle?: EffectiveBuildStyle
) {
  const build = (ids: string[], players: LiveTeamPlayer[]): PlayerCombatProfile[] => {
    const used = new Set<number>()
    return ids.flatMap((id) => {
      const hero = bundle.heroes[id]
      if (!hero) return []
      const index = players.findIndex((p, i) => !used.has(i) && p.heroId === id)
      if (index >= 0) used.add(index)
      return [playerCombatProfile(bundle, hero, players[index])]
    })
  }
  const allies = build(state.allyHeroIds, state.allyPlayers ?? [])
  const enemies = build(state.enemyHeroIds, state.enemyPlayers)
  const self = allies.find((a) => a.heroId === heroId)
  if (self && ownStyle)
    self.style = ownStyle.startsWith('AD_') ? 'AD' : (ownStyle as 'AP' | 'TANK' | 'SUPPORT')
  const otherAllies = allies.filter((a) => a !== self)
  const physical = enemies.reduce((sum, p) => sum + p.physicalWeight, 0)
  const magic = enemies.reduce((sum, p) => sum + p.magicWeight, 0)
  const magicShare = physical + magic > 0 ? magic / (physical + magic) : 0.5
  const resistanceFocus = updateResistanceFocus(magicShare, state.resistanceFocus)
  const killer =
    state.isDead && state.lastKillerHeroId
      ? enemies.find((e) => e.heroId === state.lastKillerHeroId)
      : undefined
  const killerPlayer = killer && state.enemyPlayers.find((e) => e.heroId === killer.heroId)
  const killerWarning = killer
    ? `刚被【${killer.name}(${killerPlayer?.kills ?? 0}/${killerPlayer?.deaths ?? 0})】击杀`
    : null
  const allyAntiHealNames = otherAllies.filter((p) => p.hasAntiHeal).map((p) => p.name)
  const allyAntiShieldNames = otherAllies.filter((p) => p.hasAntiShield).map((p) => p.name)
  const allyUniqueAuraOwners: Partial<Record<UniqueTeamAuraItemId, string>> = {}
  for (const ally of otherAllies) {
    for (const itemId of ally.uniqueAuraItemIds) {
      allyUniqueAuraOwners[itemId] ??= ally.name
    }
  }
  const allyFedCarry = otherAllies.filter((p) => p.isFed && ['AD', 'AP'].includes(p.style))[0]
  const allyHasStrongEnchanter = otherAllies.some(
    (p) =>
      (p.style === 'SUPPORT' && ENCHANTERS.has(p.heroId)) ||
      (state.allyPlayers?.find((a) => a.heroId === p.heroId)?.itemIds ?? []).some((id) =>
        ['6617', '3504'].includes(id)
      )
  )
  const allyHasNoEngage = allies.length >= 4 && !allies.some((p) => p.hasEngage)
  return {
    allies,
    otherAllies,
    enemies,
    magicShare,
    resistanceFocus,
    killer,
    killerWarning,
    allyAntiHealNames,
    allyAntiShieldNames,
    allyUniqueAuraOwners,
    allyHasStrongEnchanter,
    allyHasNoEngage,
    allyFedCarry,
    allyApCount: allies.filter((p) => p.style === 'AP').length,
    allyAdCount: allies.filter((p) => p.style === 'AD').length,
    allyTankCount: allies.filter((p) => p.style === 'TANK').length,
    allyHasNoTank: allies.length >= 4 && !otherAllies.some((p) => p.style === 'TANK')
  }
}
