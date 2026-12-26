import { unknownGameMode, type GameModeSupport } from '@shared/gameMode'

export interface GameflowModeEvidence {
  observedAt: number
  phase: string
  queueId: number
  gameId: string | null
  clientRunning: boolean
  customGame: boolean | null
  gameMode?: string | null
  mapId?: number | null
  championIds: string[]
}

export interface LobbyModeEvidence {
  observedAt: number
  queueId: number
  customGame: boolean | null
  gameMode?: string | null
  mapId?: number | null
}

const SAFE_GAME_MODE_TOKEN = /^[A-Z0-9_]{2,32}$/

function safeGameMode(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const upper = value.trim().toUpperCase()
  return SAFE_GAME_MODE_TOKEN.test(upper) ? upper : null
}

function safeMapId(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 1000
    ? value
    : null
}

function pickGameMode(...values: unknown[]): string | null {
  let first: string | null = null
  for (const value of values) {
    const mode = safeGameMode(value)
    if (mode === 'KIWI') return 'KIWI'
    if (mode && !first) first = mode
  }
  return first
}

export function isVerifiedMayhemCustomEvidence(
  evidence: {
    customGame: boolean | null
    gameMode?: string | null
    mapId?: number | null
  } | null
): boolean {
  return Boolean(
    evidence &&
    evidence.customGame === true &&
    evidence.gameMode === 'KIWI' &&
    (evidence.mapId === null || evidence.mapId === undefined || evidence.mapId === 12)
  )
}

function customMayhemSupported(queueId: number, gameId: string | null): GameModeSupport {
  return {
    status: 'supported',
    queueId: queueId > 0 ? queueId : 0,
    gameId,
    ruleset: 'unverified',
    reason: '已核验海克斯大乱斗自定义房间；统计仅按所选资料参考，不上传国服众包'
  }
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function positiveId(value: unknown): string | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value)
  return typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value) ? value : null
}

/** Retain only mode fields. Never retain names, account IDs, passwords or client credentials. */
export function parseGameflowMode(value: unknown, now = Date.now()): GameflowModeEvidence | null {
  const session = record(value),
    data = record(session.gameData),
    queue = record(data.queue),
    map = record(session.map)
  if (typeof session.phase !== 'string') return null
  const customGame = typeof data.isCustomGame === 'boolean' ? data.isCustomGame : null
  const gameMode = pickGameMode(queue.gameMode, map.gameMode, data.gameMode)
  const mapId = safeMapId(map.id) ?? safeMapId(queue.mapId) ?? safeMapId(data.mapId)
  const rawQueueId = queue.id
  let queueId: number
  if (
    typeof rawQueueId === 'number' &&
    Number.isSafeInteger(rawQueueId) &&
    rawQueueId >= 0 &&
    rawQueueId <= 100_000
  ) {
    queueId = rawQueueId
  } else if (
    customGame === true &&
    (rawQueueId === -1 || (rawQueueId === undefined && gameMode === 'KIWI'))
  ) {
    // Riot custom rooms frequently report queueId = -1 (or omit queue.id) while marking map/gameMode.
    queueId = 0
  } else {
    return null
  }
  const selections = data.playerChampionSelections
  return {
    observedAt: now,
    phase: session.phase,
    queueId,
    gameId: positiveId(data.gameId),
    clientRunning: record(session.gameClient).running === true,
    customGame,
    gameMode,
    mapId,
    championIds:
      Array.isArray(selections) && selections.length <= 20
        ? selections
            .map((entry) => positiveId(record(entry).championId))
            .filter((id): id is string => id !== null)
            .sort()
        : []
  }
}

/** Retain queue mode only; lobby member and identity fields are intentionally discarded. */
export function parseLobbyMode(value: unknown, now = Date.now()): LobbyModeEvidence | null {
  const config = record(record(value).gameConfig)
  const customGame = typeof config.isCustom === 'boolean' ? config.isCustom : null
  const gameMode = safeGameMode(config.gameMode)
  const mapId = safeMapId(config.mapId)
  const rawQueueId = config.queueId
  let queueId: number
  if (
    typeof rawQueueId === 'number' &&
    Number.isSafeInteger(rawQueueId) &&
    rawQueueId >= 0 &&
    rawQueueId <= 100_000
  ) {
    queueId = rawQueueId
  } else if (
    customGame === true &&
    (rawQueueId === -1 || (rawQueueId === undefined && gameMode === 'KIWI'))
  ) {
    queueId = 0
  } else {
    return null
  }
  return {
    observedAt: now,
    queueId,
    customGame,
    gameMode,
    mapId
  }
}

function classify(evidence: GameflowModeEvidence): GameModeSupport {
  const supported = evidence.queueId === 2400
  return {
    status: supported ? 'supported' : 'unsupported',
    queueId: evidence.queueId,
    gameId: evidence.gameId,
    ruleset: 'unverified',
    reason: supported
      ? '已核验海克斯大乱斗；活动规则未核验，统计仅按所选资料参考'
      : '当前模式不支持海克斯推荐，已暂停局内识屏与推荐'
  }
}

function fresh(
  evidence: GameflowModeEvidence | null,
  now: number
): evidence is GameflowModeEvidence {
  return evidence !== null && now >= evidence.observedAt && now - evidence.observedAt <= 6000
}

export function assessChampSelectMode(
  evidence: GameflowModeEvidence | null,
  gameId: unknown,
  now = Date.now()
): GameModeSupport {
  if (!fresh(evidence, now) || evidence.phase !== 'ChampSelect') return unknownGameMode()
  const sessionGameId = positiveId(gameId)
  if (sessionGameId !== null && evidence.gameId !== null && sessionGameId !== evidence.gameId)
    return unknownGameMode()
  if (isVerifiedMayhemCustomEvidence(evidence)) {
    return customMayhemSupported(evidence.queueId, sessionGameId ?? evidence.gameId)
  }
  if (evidence.customGame !== false) return unknownGameMode()
  return classify(evidence)
}

export function assessChampSelectModeWithFallback(
  flow: GameflowModeEvidence | null,
  lobby: LobbyModeEvidence | null,
  gameId: unknown,
  now = Date.now(),
  lobbyMaxAgeMs = 15_000
): GameModeSupport {
  const sessionGameId = positiveId(gameId)
  const lobbyFresh =
    lobby !== null && now >= lobby.observedAt && now - lobby.observedAt <= lobbyMaxAgeMs
  const freshMayhemLobby = lobbyFresh && lobby!.queueId === 2400 && lobby!.customGame === false
  const freshMayhemCustomLobby = lobbyFresh && isVerifiedMayhemCustomEvidence(lobby)
  let currentFlow = fresh(flow, now) ? flow : null
  if (currentFlow && sessionGameId && currentFlow.gameId && sessionGameId !== currentFlow.gameId) {
    if (currentFlow.phase === 'ChampSelect') {
      const flowIsCustomMayhem = isVerifiedMayhemCustomEvidence(currentFlow)
      const flowConflictsWithMayhem =
        !flowIsCustomMayhem &&
        (currentFlow.customGame === true ||
          (currentFlow.queueId > 0 && currentFlow.queueId !== 2400))
      if (flowConflictsWithMayhem || (!freshMayhemLobby && !freshMayhemCustomLobby))
        return unknownGameMode()
      if (freshMayhemCustomLobby) {
        return customMayhemSupported(lobby!.queueId, sessionGameId)
      }
      return {
        status: 'supported',
        queueId: 2400,
        gameId: sessionGameId,
        ruleset: 'unverified',
        reason: '已通过选人会话及独立海克斯队列证据交叉核验'
      }
    }
    currentFlow = null
  }
  if (currentFlow) {
    if (isVerifiedMayhemCustomEvidence(currentFlow)) {
      return customMayhemSupported(currentFlow.queueId, sessionGameId ?? currentFlow.gameId)
    }
    if (currentFlow.customGame === true && !currentFlow.gameMode && freshMayhemCustomLobby) {
      return customMayhemSupported(lobby!.queueId, sessionGameId ?? currentFlow.gameId)
    }
    if (
      currentFlow.customGame === true ||
      (currentFlow.queueId > 0 && currentFlow.queueId !== 2400)
    ) {
      return {
        status: 'unsupported',
        queueId: currentFlow.queueId,
        gameId: currentFlow.gameId,
        ruleset: 'unverified',
        reason: '当前模式不支持海克斯推荐，已暂停局内识屏与推荐'
      }
    }
    const assessed = assessChampSelectMode(currentFlow, gameId, now)
    if (assessed.status !== 'unknown') return assessed
    const delayedPhase = ['ReadyCheck', 'Matchmaking', 'Lobby'].includes(currentFlow.phase)
    const incomplete = currentFlow.queueId === 0 || currentFlow.customGame === null
    const omittedCustomFlag =
      currentFlow.phase === 'ChampSelect' &&
      currentFlow.queueId === 2400 &&
      currentFlow.customGame === null
    if (omittedCustomFlag) {
      if (freshMayhemCustomLobby) {
        return customMayhemSupported(lobby!.queueId, sessionGameId ?? currentFlow.gameId)
      }
      if (lobbyFresh && lobby!.customGame === true) {
        return {
          status: 'unsupported',
          queueId: lobby!.queueId,
          gameId: currentFlow.gameId,
          ruleset: 'unverified',
          reason: '当前模式不支持海克斯推荐，已暂停局内识屏与推荐'
        }
      }
      if (!lobbyFresh || lobby!.queueId === 2400) {
        return {
          status: 'supported',
          queueId: 2400,
          gameId: sessionGameId ?? currentFlow.gameId,
          ruleset: 'unverified',
          reason: '已核验海克斯大乱斗队列，房间未标记为自定义模式'
        }
      }
      return unknownGameMode()
    }
    if (!delayedPhase && !incomplete && !omittedCustomFlag) return assessed
  }
  if (freshMayhemCustomLobby) {
    return customMayhemSupported(lobby!.queueId, sessionGameId ?? currentFlow?.gameId ?? null)
  }
  if (!freshMayhemLobby) return unknownGameMode()
  return {
    status: 'supported',
    queueId: 2400,
    gameId: sessionGameId ?? currentFlow?.gameId ?? null,
    ruleset: 'unverified',
    reason: '已通过房间队列 2400 核验海克斯大乱斗'
  }
}

const MAYHEM_LIVE_MODES = new Set(['KIWI', 'ARAM'])

function isMultisetSubset(subset: readonly string[], superset: readonly string[]): boolean {
  const counts = new Map<string, number>()
  for (const id of superset) counts.set(id, (counts.get(id) ?? 0) + 1)
  for (const id of subset) {
    const remaining = counts.get(id) ?? 0
    if (remaining <= 0) return false
    counts.set(id, remaining - 1)
  }
  return true
}

export function assessLiveMode(
  before: GameflowModeEvidence | null,
  after: GameflowModeEvidence | null,
  live: {
    heroIds: readonly string[]
    playerCount?: number
    activePlayerMatched: boolean
    gameMode?: string
    mapNumber?: number
  },
  now = Date.now()
): GameModeSupport {
  const playerCount = live.playerCount ?? live.heroIds.length
  const brackets = [before, after].filter((entry): entry is GameflowModeEvidence => entry !== null)
  const explicitOtherQueue = brackets.find(
    (entry) =>
      fresh(entry, now) &&
      entry.phase === 'InProgress' &&
      entry.clientRunning &&
      entry.customGame === false &&
      entry.gameId !== null &&
      entry.queueId > 0 &&
      entry.queueId !== 2400
  )
  const activeBrackets = brackets.filter(
    (entry) => fresh(entry, now) && entry.phase === 'InProgress'
  )
  const liveCustomMayhemValid =
    live.mapNumber === 12 &&
    live.activePlayerMatched &&
    playerCount >= 1 &&
    playerCount <= 10 &&
    live.heroIds.length >= 1 &&
    Boolean(live.gameMode && MAYHEM_LIVE_MODES.has(live.gameMode))
  if (
    liveCustomMayhemValid &&
    !explicitOtherQueue &&
    activeBrackets.length > 0 &&
    activeBrackets.every((entry) => entry.clientRunning && isVerifiedMayhemCustomEvidence(entry)) &&
    (activeBrackets.length === 1 || activeBrackets[0].gameId === activeBrackets[1].gameId)
  ) {
    const rosterMatches = activeBrackets.every(
      (entry) => entry.championIds.length === 0 || isMultisetSubset(live.heroIds, entry.championIds)
    )
    if (!rosterMatches) {
      return unknownGameMode('当前对局与模式信息尚未对应，已暂停局内识屏与推荐')
    }
    return customMayhemSupported(activeBrackets[0].queueId, activeBrackets[0].gameId)
  }

  const liveValid =
    live.mapNumber === 12 &&
    live.activePlayerMatched &&
    playerCount === 10 &&
    live.heroIds.length >= 6 &&
    Boolean(live.gameMode && MAYHEM_LIVE_MODES.has(live.gameMode))
  if (!liveValid) return unknownGameMode()
  if (explicitOtherQueue) return classify(explicitOtherQueue)
  // KIWI plus a complete live player count is authoritative when LCU is absent or reconnecting.
  if (live.gameMode === 'KIWI')
    return {
      status: 'supported',
      queueId: 2400,
      gameId: brackets.find((entry) => fresh(entry, now))?.gameId ?? null,
      ruleset: 'unverified',
      reason: '已按实时模式 KIWI 识别海克斯大乱斗；活动规则未核验'
    }
  if (
    activeBrackets.some(
      (entry) => !entry.clientRunning || entry.customGame !== false || !entry.gameId
    )
  )
    return unknownGameMode()
  if (
    activeBrackets.length > 1 &&
    (activeBrackets[0].gameId !== activeBrackets[1].gameId ||
      activeBrackets[0].queueId !== activeBrackets[1].queueId ||
      activeBrackets[0].championIds.join(',') !== activeBrackets[1].championIds.join(','))
  )
    return unknownGameMode()
  if (
    activeBrackets.some(
      (entry) => entry.championIds.length < 6 || !isMultisetSubset(live.heroIds, entry.championIds)
    )
  ) {
    return unknownGameMode('当前对局与模式信息尚未对应，已暂停局内识屏与推荐')
  }
  if (activeBrackets.length) return classify(activeBrackets[0])
  return unknownGameMode()
}
