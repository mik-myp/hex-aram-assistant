import { unknownGameMode, type GameModeSupport } from '@shared/gameMode'

export interface GameflowModeEvidence {
  observedAt: number
  phase: string
  queueId: number
  gameId: string | null
  clientRunning: boolean
  customGame: boolean | null
  championIds: string[]
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : {}
}

function positiveId(value: unknown): string | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value)
  return typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value) ? value : null
}

/** Retain only mode fields. Never retain names, account IDs, passwords or client credentials. */
export function parseGameflowMode(value: unknown, now = Date.now()): GameflowModeEvidence | null {
  const session = record(value), data = record(session.gameData), queue = record(data.queue)
  if (typeof session.phase !== 'string' || typeof queue.id !== 'number' ||
      !Number.isSafeInteger(queue.id) || queue.id < 0 || queue.id > 100_000) return null
  const selections = data.playerChampionSelections
  return {
    observedAt: now, phase: session.phase, queueId: queue.id, gameId: positiveId(data.gameId),
    clientRunning: record(session.gameClient).running === true,
    customGame: typeof data.isCustomGame === 'boolean' ? data.isCustomGame : null,
    championIds: Array.isArray(selections) && selections.length <= 20
      ? selections.map(entry => positiveId(record(entry).championId)).filter((id): id is string => id !== null).sort()
      : []
  }
}

function classify(evidence: GameflowModeEvidence): GameModeSupport {
  const supported = evidence.queueId === 2400
  return {
    status: supported ? 'supported' : 'unsupported', queueId: evidence.queueId,
    gameId: evidence.gameId, ruleset: 'unverified',
    reason: supported ? '已核验海克斯大乱斗；活动规则未核验，统计仅按所选资料参考'
      : '当前模式不支持海克斯推荐，已暂停局内识屏与推荐'
  }
}

function fresh(evidence: GameflowModeEvidence | null, now: number): evidence is GameflowModeEvidence {
  return evidence !== null && now >= evidence.observedAt && now - evidence.observedAt <= 6000
}

export function assessChampSelectMode(
  evidence: GameflowModeEvidence | null, gameId: unknown, now = Date.now()
): GameModeSupport {
  if (!fresh(evidence, now) || evidence.phase !== 'ChampSelect' || evidence.customGame !== false ||
      !evidence.gameId || evidence.gameId !== positiveId(gameId)) return unknownGameMode()
  return classify(evidence)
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
  before: GameflowModeEvidence | null, after: GameflowModeEvidence | null,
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
  // When "Close Client During Game" is enabled, LCU is absent on both reads.
  // Riot's dedicated ARAM: Mayhem mode string ("KIWI") on Howling Abyss (map 12)
  // with 10 players and a matched local player provides direct live evidence.
  if (before === null && after === null) {
    if (live.gameMode === 'KIWI' && live.mapNumber === 12 &&
        live.activePlayerMatched && playerCount === 10 && live.heroIds.length > 0) {
      return {
        status: 'supported', queueId: 2400, gameId: null, ruleset: 'unverified',
        reason: '已按实时模式 KIWI 识别海克斯大乱斗；活动规则未核验，统计仅按所选资料参考'
      }
    }
    return unknownGameMode()
  }
  if (!fresh(before, now) || !fresh(after, now) || !before.gameId || before.gameId !== after.gameId ||
      before.queueId !== after.queueId || before.phase !== 'InProgress' || after.phase !== 'InProgress' ||
      !before.clientRunning || !after.clientRunning || before.customGame !== false || after.customGame !== false) {
    return unknownGameMode()
  }
  const mode = classify(after)
  if (mode.status === 'unsupported') return mode
  if (!live.activePlayerMatched || playerCount !== 10 || live.heroIds.length === 0 ||
      !live.gameMode || !MAYHEM_LIVE_MODES.has(live.gameMode) || live.mapNumber !== 12 ||
      before.championIds.length !== 10 || after.championIds.length !== 10 ||
      before.championIds.join(',') !== after.championIds.join(',') ||
      !isMultisetSubset(live.heroIds, after.championIds)) {
    return unknownGameMode('当前对局与模式信息尚未对应，已暂停局内识屏与推荐')
  }
  return mode
}
