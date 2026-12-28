import type {
  HeroMeta,
  ItemMeta,
  LiveChampionStats,
  LivePickSignals,
  AllyPlayerLiveInfo,
  EnemyPlayerLiveInfo
} from '@shared/types'
import { findEventPlayer, findLocalPlayer, hasEventIdentity } from './liveIdentity'
import { normalizeCritChance } from '@shared/liveStats'
import {
  isOrnnMasterworkId,
  ORNN_MASTERWORK_BASE_MAP,
  resolveBaseItemId
} from '../ai/itemConstraints'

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
  items?: Array<{ itemID: number; displayName?: string; slot?: number; consumable?: boolean }>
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
      EventID?: number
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
const ORNN_NAME_PREFIX_RE = /^(?:奥恩)?杰作[：:\-\s]+|^(?:Masterwork|Ornn)\s+/iu

function resolveLiveItemId(
  item: { itemID: number; displayName?: string },
  items?: Record<string, ItemMeta>
): string {
  const rawId = String(item.itemID)
  if (ORNN_MASTERWORK_BASE_MAP[rawId]) return resolveBaseItemId(rawId)
  if (
    items &&
    !items[rawId] &&
    (isOrnnMasterworkId(rawId) || (item.itemID >= 7000 && item.itemID < 8000)) &&
    typeof item.displayName === 'string' &&
    item.displayName.trim().length > 0
  ) {
    const cleaned = item.displayName.trim().replace(ORNN_NAME_PREFIX_RE, '').trim()
    const lowerCleaned = cleaned.toLowerCase()
    const completedItems = Object.values(items).filter(
      (meta) =>
        meta.totalGold >= 2000 && !meta.types.includes('Boots') && meta.name.trim().length >= 2
    )
    const exact = completedItems.find((meta) => meta.name.trim().toLowerCase() === lowerCleaned)
    if (exact) return exact.id
    const contained = completedItems
      .filter((meta) => lowerCleaned.includes(meta.name.trim().toLowerCase()))
      .sort((a, b) => b.name.length - a.name.length)[0]
    if (contained) return contained.id
  }
  return rawId
}

export function liveItemIds(
  p: RawLivePlayer | undefined,
  items?: Record<string, ItemMeta>
): string[] {
  return (p?.items ?? [])
    .filter(
      (item) =>
        Number.isSafeInteger(item.itemID) &&
        item.itemID > 0 &&
        !item.consumable &&
        (item.slot === undefined || (item.slot >= 0 && item.slot < 6))
    )
    .map((item) => resolveLiveItemId(item, items))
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
    if (key === 'attackRange' && value === 0) continue
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
      stats[key] = key === 'critChance' ? normalizeCritChance(value) : value
    }
  }
  const spells = me?.summonerSpells
  let lastCombatEventAt: number | null = null
  for (const event of data.events?.Events ?? []) {
    if (event.EventName !== 'ChampionKill' || !Number.isFinite(event.EventTime)) continue
    const assisters = Array.isArray(event.Assisters) ? event.Assisters : []
    const names = [event.KillerName, ...assisters].filter(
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

export interface LiveDeathEvent {
  at: number
  id?: number
  bareVictim?: boolean
  bareKiller?: boolean
  shortenedKiller?: boolean
  ambiguousKiller?: boolean
}

function newerDeath(event: LiveDeathEvent, prior?: LiveDeathEvent) {
  return (
    !prior || event.at > prior.at || (event.at === prior.at && (event.id ?? -1) >= (prior.id ?? -1))
  )
}

/** All ten players are represented using official Live Client JSON; no process access. */
export function readLiveRoster(
  data: RawLiveAllGameData,
  me: RawLivePlayer | undefined,
  heroes: Record<string, HeroMeta>,
  items?: Record<string, ItemMeta>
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
      itemIds: liveItemIds(player, items)
    }
    const fed = kills >= 6 && kills - deaths >= 4
    if (player.team === me?.team) allies.push({ ...row, isFedCarry: fed })
    else enemies.push({ ...row, isFedBoss: fed })
  }
  enemies.sort((a, b) => b.kills - a.kills)
  let lastKillerHeroId: string | null = null
  let lastDeathEvent: LiveDeathEvent | undefined
  let ambiguousDeathEvent: LiveDeathEvent | undefined
  const players = data.allPlayers ?? []
  const unnamed = players.filter((player) => !hasEventIdentity(player))
  const missingAlly = unnamed.some((p) => !p.team || p.team === me?.team)
  const missingEnemy = unnamed.some((p) => !p.team || p.team !== me?.team)
  for (const event of data.events?.Events ?? []) {
    if (
      event.EventName !== 'ChampionKill' ||
      typeof event.VictimName !== 'string' ||
      !event.VictimName ||
      !me ||
      typeof event.EventTime !== 'number' ||
      !Number.isFinite(event.EventTime) ||
      event.EventTime < 0 ||
      (typeof data.gameData?.gameTime === 'number' && data.gameData.gameTime - event.EventTime > 90)
    )
      continue
    const at = event.EventTime
    const id =
      Number.isSafeInteger(event.EventID) && event.EventID! >= 0 ? event.EventID : undefined
    const death = { at, id, bareVictim: !event.VictimName.includes('#') }
    const victim = findEventPlayer(event.VictimName, players)
    if (victim !== me) {
      if (
        !victim &&
        death.bareVictim &&
        findEventPlayer(event.VictimName, [me]) === me &&
        newerDeath(death, ambiguousDeathEvent)
      )
        ambiguousDeathEvent = death
      continue
    }
    if ((death.bareVictim && missingAlly) || !newerDeath(death, lastDeathEvent)) continue
    const killer =
      missingEnemy && !(typeof event.KillerName === 'string' && event.KillerName.includes('#'))
        ? undefined
        : findEventPlayer(event.KillerName, players)
    // A tower, minion or an unresolved player must not retain a previous champion's identity.
    lastKillerHeroId =
      killer && killer.team !== me.team ? resolveHeroIdFromPlayer(killer, heroes) : null
    const bareKiller =
      typeof event.KillerName === 'string' &&
      !!event.KillerName.trim() &&
      !event.KillerName.includes('#')
    const ambiguousKiller =
      bareKiller &&
      !killer &&
      players.filter((p) => findEventPlayer(event.KillerName, [p])).length > 1
    lastDeathEvent = {
      ...death,
      bareKiller,
      ambiguousKiller,
      ...(bareKiller && (killer?.riotId || killer?.riotIdGameName) ? { shortenedKiller: true } : {})
    }
  }
  return {
    allyPlayers: allies,
    enemyPlayers: enemies,
    lastKillerHeroId,
    lastDeathEvent,
    ambiguousDeathEvent
  }
}
