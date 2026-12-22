import type {
  HeroMeta,
  LiveChampionStats,
  LivePickSignals,
  AllyPlayerLiveInfo,
  EnemyPlayerLiveInfo
} from '@shared/types'
import { findLocalPlayer } from './liveIdentity'
import { normalizeCritChance } from '@shared/liveStats'

export interface RawLivePlayer {
  summonerName?: string
  riotId?: string
  riotIdGameName?: string
  championName?: string
  rawChampionName?: string
  team?: 'ORDER' | 'CHAOS'
  isDead?: boolean
  level?: number
  scores?: { kills?: number; deaths?: number; assists?: number }
  items?: Array<{ itemID: number; slot?: number; consumable?: boolean }>
  summonerSpells?: {
    summonerSpellOne?: { rawDisplayName?: string; displayName?: string }
    summonerSpellTwo?: { rawDisplayName?: string; displayName?: string }
  }
}
export interface RawLiveAllGameData {
  activePlayer?: {
    summonerName?: string
    riotId?: string
    riotIdGameName?: string
    level?: number
    currentGold?: number
    championStats?: LiveChampionStats
  }
  allPlayers?: RawLivePlayer[]
  events?: {
    Events?: Array<{
      EventName?: string
      Result?: string
      EventTime?: number
      KillerName?: string
      VictimName?: string
      Assisters?: string[]
    }>
  }
  gameData?: { gameTime?: number; gameMode?: string; mapNumber?: number }
}
export function resolveHeroIdFromPlayer(
  p: RawLivePlayer,
  heroes: Record<string, HeroMeta>
): string | null {
  const rawAlias = p.rawChampionName?.replace(/^game_character_displayname_/i, '').toLowerCase()
  const cname = p.championName?.trim()
  return (
    Object.values(heroes).find(
      (h) =>
        (rawAlias && h.alias.toLowerCase() === rawAlias) ||
        (cname && (h.name === cname || h.title === cname || h.alias === cname))
    )?.id ?? null
  )
}
export function liveItemIds(p: RawLivePlayer | undefined): string[] {
  return (p?.items ?? [])
    .filter(
      (item) =>
        Number.isSafeInteger(item.itemID) &&
        item.itemID > 0 &&
        !item.consumable &&
        (item.slot === undefined || (item.slot >= 0 && item.slot < 6))
    )
    .map((item) => String(item.itemID))
}
export function readLiveSignals(
  data: RawLiveAllGameData,
  me: RawLivePlayer | undefined
): LivePickSignals {
  const stats: LiveChampionStats = {}
  const raw = data.activePlayer?.championStats
  const keys: Array<keyof LiveChampionStats> = [
    'attackRange',
    'abilityHaste',
    'attackSpeed',
    'critChance',
    'maxHealth',
    'maxMana',
    'abilityPower',
    'attackDamage',
    'armor',
    'magicResist',
    'moveSpeed'
  ]
  for (const key of keys) {
    const value = raw?.[key]
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
      stats[key] = key === 'critChance' ? normalizeCritChance(value) : value
    }
  }
  const spells = me?.summonerSpells
  let lastCombatEventAt: number | null = null
  for (const event of data.events?.Events ?? []) {
    if (event.EventName !== 'ChampionKill' || !Number.isFinite(event.EventTime)) continue
    const names = [event.KillerName, ...(event.Assisters ?? [])].filter(
      (name): name is string => typeof name === 'string'
    )
    if (me && names.some((name) => findLocalPlayer({ summonerName: name }, [me]) === me)) {
      lastCombatEventAt = Math.max(lastCombatEventAt ?? 0, event.EventTime ?? 0)
    }
  }
  const summonerSpells = [spells?.summonerSpellOne, spells?.summonerSpellTwo]
    .flatMap((spell) => [spell?.rawDisplayName, spell?.displayName])
    .filter(
      (name): name is string => typeof name === 'string' && name.length > 0 && name.length < 180
    )
  return {
    observedAt: Date.now(),
    stats,
    lastCombatEventAt,
    gameTime: data.gameData?.gameTime ?? 0,
    summonerSpells: [...new Set(summonerSpells)]
  }
}

/** All ten players are represented using official Live Client JSON; no process access. */
export function readLiveRoster(
  data: RawLiveAllGameData,
  me: RawLivePlayer | undefined,
  heroes: Record<string, HeroMeta>
) {
  const allies: AllyPlayerLiveInfo[] = []
  const enemies: EnemyPlayerLiveInfo[] = []
  for (const player of data.allPlayers ?? []) {
    const heroId = resolveHeroIdFromPlayer(player, heroes)
    if (!heroId) continue
    const kills = Math.max(0, player.scores?.kills ?? 0)
    const deaths = Math.max(0, player.scores?.deaths ?? 0)
    const row = {
      heroId,
      kills,
      deaths,
      assists: Math.max(0, player.scores?.assists ?? 0),
      level: player.level,
      itemIds: liveItemIds(player)
    }
    const fed = kills >= 6 && kills - deaths >= 4
    if (player.team === me?.team) allies.push({ ...row, isFedCarry: fed })
    else enemies.push({ ...row, isFedBoss: fed })
  }
  enemies.sort((a, b) => b.kills - a.kills)
  let lastKillerHeroId: string | null = null
  let latestDeathAt = -1
  for (const event of data.events?.Events ?? []) {
    if (
      event.EventName !== 'ChampionKill' ||
      !event.VictimName ||
      !event.KillerName ||
      !me ||
      typeof event.EventTime !== 'number' ||
      !Number.isFinite(event.EventTime) ||
      event.EventTime < 0 ||
      (typeof data.gameData?.gameTime === 'number' &&
        data.gameData.gameTime - event.EventTime > 90) ||
      findLocalPlayer({ summonerName: event.VictimName }, [me]) !== me
    )
      continue
    const at = event.EventTime ?? -1
    if (at < latestDeathAt) continue
    const killer = findLocalPlayer({ summonerName: event.KillerName }, data.allPlayers ?? [])
    // A tower, minion or an unresolved player must not retain a previous champion's identity.
    lastKillerHeroId =
      killer && killer.team !== me.team ? resolveHeroIdFromPlayer(killer, heroes) : null
    latestDeathAt = at
  }
  return { allyPlayers: allies, enemyPlayers: enemies, lastKillerHeroId }
}
