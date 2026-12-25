import { existsSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { win32 } from 'node:path'
import { findLeagueClientProcessInfos, findLeagueClientUxProcessInfo } from './windowTracker'
import { logDiag } from '../logger/diagLogger'
import { discoverLcuLogCredentials } from './lcuLogCredentials'

export interface LcuCredentials {
  port: string
  token: string
}

let cachedPid = 0
let cachedCreds: LcuCredentials | null = null
const LOCKFILE_REJECT_TTL_MS = 12_000
const rejectedLockfileKeys = new Map<string, number>()
let lastDiscoveryDiagnostic = ''
let lastDiscoveryDiagnosticAt = 0
const LEAGUE_CLIENT_EXECUTABLE_NAMES = new Set(['leagueclientux.exe', 'leagueclient.exe'])

type LockfileRejectionReason = 'shape' | 'process' | 'pid' | 'port' | 'empty-auth' | 'protocol'
type LockfileCandidateSource =
  | 'process-dir'
  | 'local-app-data'
  | 'program-files'
  | 'system-drive'
  | 'drive-fallback'
type LockfileProcessKind = 'league-client' | 'other' | 'unknown'

interface LockfileCandidate {
  path: string
  source: LockfileCandidateSource
}

interface ParsedLockfile {
  port: string
  token: string
  pid: number
  mtime: number
}

type LockfileParseResult =
  | { value: ParsedLockfile }
  | {
      value: null
      reason: LockfileRejectionReason
      fieldCount?: number
      processKind?: LockfileProcessKind
    }

const IDLE_DISCOVERY_DIAG_REPEAT_MS = 900_000
const ACTIVE_DISCOVERY_DIAG_REPEAT_MS = 60_000

function logDiscoveryDiagnostic(summary: string): void {
  const now = Date.now()
  const repeatInterval = summary.startsWith('window=missing ')
    ? IDLE_DISCOVERY_DIAG_REPEAT_MS
    : ACTIVE_DISCOVERY_DIAG_REPEAT_MS
  if (summary === lastDiscoveryDiagnostic && now - lastDiscoveryDiagnosticAt < repeatInterval)
    return
  lastDiscoveryDiagnostic = summary
  lastDiscoveryDiagnosticAt = now
  logDiag('LCU', `ChampSelect discovery ${summary}`)
}

function credentialKey(creds: LcuCredentials): string {
  return `${creds.port}:${creds.token}`
}

function clientProcessKind(exePath: string | undefined): 'league-client' | 'other' | 'unknown' {
  if (!exePath) return 'unknown'
  return LEAGUE_CLIENT_EXECUTABLE_NAMES.has(win32.basename(exePath).toLowerCase())
    ? 'league-client'
    : 'other'
}

function lockfileProcessKind(processName: string | undefined): LockfileProcessKind {
  if (!processName) return 'unknown'
  return /^leagueclient(?:uxrender|ux)?$/i.test(processName) ? 'league-client' : 'other'
}

function resetDiscoveryState(): void {
  cachedPid = 0
  cachedCreds = null
  rejectedLockfileKeys.clear()
}

function parseLockfile(content: string, mtime: number): LockfileParseResult {
  const parts = content
    .trim()
    .split(':')
    .map((part) => part.trim())
  if (parts.length < 4)
    return {
      value: null,
      reason: 'shape',
      fieldCount: parts.length,
      processKind: lockfileProcessKind(parts[0])
    }

  const processName = parts[0]?.toLowerCase()
  if (!/^leagueclient(?:ux|uxrender)?$/.test(processName ?? '')) {
    return { value: null, reason: 'process' }
  }

  if (!/^\d+$/.test(parts[1] ?? '')) return { value: null, reason: 'pid' }
  const pid = Number(parts[1])
  if (!Number.isSafeInteger(pid) || pid <= 0) return { value: null, reason: 'pid' }

  if (!/^\d+$/.test(parts[2] ?? '')) return { value: null, reason: 'port' }
  const port = Number(parts[2])
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return { value: null, reason: 'port' }

  if (!parts[3]) return { value: null, reason: 'empty-auth' }
  if (parts[4] !== undefined && parts[4].toLowerCase() !== 'https') {
    return { value: null, reason: 'protocol' }
  }

  return { value: { port: parts[2], token: parts[3], pid, mtime } }
}

export async function detectLcuCredentials(): Promise<LcuCredentials | null> {
  try {
    if (process.platform === 'win32') {
      const info = findLeagueClientUxProcessInfo()
      const windowProcessInfo = info && clientProcessKind(info.exePath) !== 'other' ? info : null
      if (
        windowProcessInfo &&
        clientProcessKind(windowProcessInfo.exePath) === 'league-client' &&
        windowProcessInfo.pid === cachedPid &&
        cachedCreds
      ) {
        return cachedCreds
      }

      const enumeratedProcessInfos = findLeagueClientProcessInfos()
      const verifiedWindowInfo =
        windowProcessInfo && clientProcessKind(windowProcessInfo.exePath) === 'league-client'
          ? windowProcessInfo
          : null
      const processInfos = [
        ...new Map(
          [
            ...(verifiedWindowInfo ? [verifiedWindowInfo] : []),
            ...enumeratedProcessInfos,
            ...(!verifiedWindowInfo && windowProcessInfo ? [windowProcessInfo] : [])
          ].map((process) => [process.pid, process])
        ).values()
      ]
      const targetPid = processInfos[0]?.pid ?? 0
      if (targetPid !== cachedPid) resetDiscoveryState()
      if (targetPid !== 0 && cachedCreds) return cachedCreds
      const clientPids = new Set(processInfos.map((process) => process.pid))

      const candidateEntries = getLockfileCandidateEntries(
        processInfos.map((candidate) => candidate.exePath)
      )
      const candidates = candidateEntries.map((candidate) => candidate.path)
      let foundCount = 0
      let unreadableCount = 0
      const foundSources: Record<LockfileCandidateSource, number> = {
        'process-dir': 0,
        'local-app-data': 0,
        'program-files': 0,
        'system-drive': 0,
        'drive-fallback': 0
      }
      const invalidCounts: Record<LockfileRejectionReason, number> = {
        shape: 0,
        process: 0,
        pid: 0,
        port: 0,
        'empty-auth': 0,
        protocol: 0
      }
      const shapeFieldCounts = new Map<number, number>()
      const shapeProcessCounts: Record<LockfileProcessKind, number> = {
        'league-client': 0,
        other: 0,
        unknown: 0
      }
      const lockfiles = await Promise.all(
        candidateEntries.map(async (candidate) => {
          if (!existsSync(candidate.path)) return null
          foundCount++
          foundSources[candidate.source]++
          const [content, metadata] = await Promise.all([
            readFile(candidate.path, 'utf-8').catch(() => {
              unreadableCount++
              return null
            }),
            stat(candidate.path).catch(() => null)
          ])
          if (content === null) return null
          const parsed = parseLockfile(content, metadata?.mtimeMs ?? 0)
          if (parsed.value === null) {
            invalidCounts[parsed.reason]++
            if (parsed.reason === 'shape' && parsed.fieldCount !== undefined) {
              shapeFieldCounts.set(
                parsed.fieldCount,
                (shapeFieldCounts.get(parsed.fieldCount) ?? 0) + 1
              )
              shapeProcessCounts[parsed.processKind ?? 'unknown']++
            }
          }
          return parsed.value
        })
      )
      const now = Date.now()
      for (const [key, rejectedAt] of rejectedLockfileKeys) {
        if (now - rejectedAt >= LOCKFILE_REJECT_TTL_MS) rejectedLockfileKeys.delete(key)
      }
      const validLockfiles = lockfiles.filter(
        (file): file is NonNullable<typeof file> => file !== null
      )
      const availableLockfiles = validLockfiles.filter(
        (file) => !rejectedLockfileKeys.has(credentialKey(file))
      )
      const lockfile = availableLockfiles.sort(
        (first, second) =>
          Number(second.pid === targetPid) - Number(first.pid === targetPid) ||
          Number(clientPids.has(second.pid)) - Number(clientPids.has(first.pid)) ||
          second.mtime - first.mtime
      )[0]
      const invalidSummary =
        Object.entries(invalidCounts)
          .filter(([, count]) => count > 0)
          .map(([reason, count]) => `${reason}:${count}`)
          .join(',') || 'none'
      const shapeFieldsSummary =
        [...shapeFieldCounts]
          .sort(([first], [second]) => first - second)
          .map(([fieldCount, count]) => `${fieldCount}:${count}`)
          .join(',') || 'none'
      const shapeProcessSummary =
        Object.entries(shapeProcessCounts)
          .filter(([, count]) => count > 0)
          .map(([processKind, count]) => `${processKind}:${count}`)
          .join(',') || 'none'
      const sourceSummary =
        Object.entries(foundSources)
          .filter(([, count]) => count > 0)
          .map(([source, count]) => `${source}:${count}`)
          .join(',') || 'none'
      const logFallback = lockfile
        ? null
        : await discoverLcuLogCredentials(processInfos, new Set(rejectedLockfileKeys.keys()))
      const credentials = lockfile
        ? { port: lockfile.port, token: lockfile.token }
        : (logFallback?.credentials ?? null)
      logDiscoveryDiagnostic(
        `window=${info ? 'found' : 'missing'} exePath=${info?.exePath ? 'available' : 'unavailable'} ` +
          `candidates=${candidates.length} found=${foundCount} unreadable=${unreadableCount} valid=${validLockfiles.length} ` +
          `invalid=${invalidSummary} rejected=${validLockfiles.length - availableLockfiles.length} result=${credentials ? 'found' : 'none'} ` +
          `clientProcess=${clientProcessKind(processInfos[0]?.exePath)} shapeFields=${shapeFieldsSummary} ` +
          `shapeProcess=${shapeProcessSummary} source=${sourceSummary}` +
          (logFallback?.diagnostic ? ` ${logFallback.diagnostic}` : '')
      )
      if (credentials) {
        cachedPid = targetPid
        cachedCreds = credentials
        return cachedCreds
      }

      return null
    }

    return null
  } catch {
    logDiscoveryDiagnostic('result=failed')
    return null
  }
}

export function getLockfileCandidates(exePath: string): string[] {
  return getLockfileCandidateEntries([exePath]).map((candidate) => candidate.path)
}

function getLockfileCandidateEntries(exePaths: string[]): LockfileCandidate[] {
  const candidates = new Map<string, LockfileCandidateSource>()
  const addCandidate = (path: string, source: LockfileCandidateSource): void => {
    if (!candidates.has(path)) candidates.set(path, source)
  }
  for (const exePath of exePaths) {
    if (!exePath) continue
    let folder = win32.dirname(exePath)
    for (let depth = 0; depth < 5; depth++) {
      addCandidate(win32.join(folder, 'lockfile'), 'process-dir')
      const parent = win32.dirname(folder)
      if (parent === folder) break
      folder = parent
    }
  }
  const localAppData = process.env.LOCALAPPDATA
  if (localAppData) {
    addCandidate(
      win32.join(localAppData, 'Riot Games', 'League of Legends', 'lockfile'),
      'local-app-data'
    )
  }
  const programFilesRoots = [
    process.env.ProgramFiles,
    process.env['ProgramFiles(x86)'],
    process.env.ProgramW6432
  ].filter((root): root is string => Boolean(root))
  for (const root of programFilesRoots) {
    addCandidate(win32.join(root, 'Riot Games', 'League of Legends', 'lockfile'), 'program-files')
  }
  if (process.env.SystemDrive) {
    addCandidate(
      win32.join(process.env.SystemDrive, 'Riot Games', 'League of Legends', 'lockfile'),
      'system-drive'
    )
  }
  for (const drive of ['C', 'D', 'E', 'F', 'G', 'H']) {
    for (const folder of [
      'WeGameApps',
      win32.join('Program Files', 'WeGameApps'),
      win32.join('Program Files (x86)', 'WeGameApps'),
      ''
    ]) {
      addCandidate(
        win32.join(`${drive}:\\`, folder, '英雄联盟', 'LeagueClient', 'lockfile'),
        'drive-fallback'
      )
    }
    for (const folder of ['Program Files', 'Program Files (x86)', '']) {
      addCandidate(
        win32.join(`${drive}:\\`, folder, 'Riot Games', 'League of Legends', 'lockfile'),
        'drive-fallback'
      )
      addCandidate(
        win32.join(
          `${drive}:\\`,
          folder,
          'Riot Games',
          'League of Legends',
          'LeagueClient',
          'lockfile'
        ),
        'drive-fallback'
      )
    }
  }
  return [...candidates].map(([path, source]) => ({ path, source }))
}

export function invalidateLcuCredentials(creds?: LcuCredentials | null): void {
  const target = creds ?? cachedCreds
  if (target) {
    rejectedLockfileKeys.set(credentialKey(target), Date.now())
  }
  cachedCreds = null
}
