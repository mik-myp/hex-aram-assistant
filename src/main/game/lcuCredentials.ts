import { existsSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { win32 } from 'node:path'
import { findLeagueClientUxProcessInfo } from './windowTracker'
import { logDiag } from '../logger/diagLogger'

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

type LockfileRejectionReason = 'shape' | 'process' | 'pid' | 'port' | 'empty-auth' | 'protocol'

interface ParsedLockfile {
  port: string
  token: string
  pid: number
  mtime: number
}

type LockfileParseResult = { value: ParsedLockfile } | { value: null; reason: LockfileRejectionReason }

function logDiscoveryDiagnostic(summary: string): void {
  const now = Date.now()
  if (summary === lastDiscoveryDiagnostic && now - lastDiscoveryDiagnosticAt < 60_000) return
  lastDiscoveryDiagnostic = summary
  lastDiscoveryDiagnosticAt = now
  logDiag('LCU', `ChampSelect discovery ${summary}`)
}

function credentialKey(creds: LcuCredentials): string {
  return `${creds.port}:${creds.token}`
}

function resetDiscoveryState(): void {
  cachedPid = 0
  cachedCreds = null
  rejectedLockfileKeys.clear()
}

function parseLockfile(content: string, mtime: number): LockfileParseResult {
  const parts = content.trim().split(':').map(part => part.trim())
  if (parts.length < 4) return { value: null, reason: 'shape' }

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
      if (!info && cachedPid !== 0) {
        resetDiscoveryState()
      }

      if (info && info.pid === cachedPid && cachedCreds) {
        return cachedCreds
      }
      if (info && info.pid !== cachedPid) {
        resetDiscoveryState()
      }

      const candidates = getLockfileCandidates(info?.exePath ?? '')
      let foundCount = 0
      let unreadableCount = 0
      const invalidCounts: Record<LockfileRejectionReason, number> = {
        shape: 0, process: 0, pid: 0, port: 0, 'empty-auth': 0, protocol: 0
      }
      const lockfiles = await Promise.all(candidates.map(async candidate => {
        if (!existsSync(candidate)) return null
        foundCount++
        const [content, metadata] = await Promise.all([
          readFile(candidate, 'utf-8').catch(() => { unreadableCount++; return null }),
          stat(candidate).catch(() => null)
        ])
        if (content === null) return null
        const parsed = parseLockfile(content, metadata?.mtimeMs ?? 0)
        if (parsed.value === null) invalidCounts[parsed.reason]++
        return parsed.value
      }))
      const now = Date.now()
      for (const [key, rejectedAt] of rejectedLockfileKeys) {
        if (now - rejectedAt >= LOCKFILE_REJECT_TTL_MS) rejectedLockfileKeys.delete(key)
      }
      const validLockfiles = lockfiles.filter((file): file is NonNullable<typeof file> => file !== null)
      const availableLockfiles = validLockfiles.filter(file => !rejectedLockfileKeys.has(credentialKey(file)))
      const lockfile = availableLockfiles
        .sort((first, second) => Number(second.pid === info?.pid) - Number(first.pid === info?.pid) ||
          second.mtime - first.mtime)[0]
      const invalidSummary = Object.entries(invalidCounts).filter(([, count]) => count > 0)
        .map(([reason, count]) => `${reason}:${count}`).join(',') || 'none'
      logDiscoveryDiagnostic(`window=${info ? 'found' : 'missing'} exePath=${info?.exePath ? 'available' : 'unavailable'} ` +
        `candidates=${candidates.length} found=${foundCount} unreadable=${unreadableCount} valid=${validLockfiles.length} ` +
        `invalid=${invalidSummary} rejected=${validLockfiles.length - availableLockfiles.length} result=${lockfile ? 'found' : 'none'}`)
      if (lockfile) {
        cachedPid = info?.pid ?? 0
        cachedCreds = { port: lockfile.port, token: lockfile.token }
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
  const candidates: string[] = []
  if (exePath) {
    let folder = win32.dirname(exePath)
    for (let depth = 0; depth < 5; depth++) {
      candidates.push(win32.join(folder, 'lockfile'))
      const parent = win32.dirname(folder)
      if (parent === folder) break
      folder = parent
    }
  }
  const localAppData = process.env.LOCALAPPDATA
  if (localAppData) {
    candidates.push(win32.join(localAppData, 'Riot Games', 'League of Legends', 'lockfile'))
  }
  const programFilesRoots = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.ProgramW6432]
    .filter((root): root is string => Boolean(root))
  for (const root of programFilesRoots) {
    candidates.push(win32.join(root, 'Riot Games', 'League of Legends', 'lockfile'))
  }
  if (process.env.SystemDrive) {
    candidates.push(win32.join(process.env.SystemDrive, 'Riot Games', 'League of Legends', 'lockfile'))
  }
  for (const drive of ['C', 'D', 'E', 'F', 'G', 'H']) {
    for (const folder of ['WeGameApps', win32.join('Program Files', 'WeGameApps'),
      win32.join('Program Files (x86)', 'WeGameApps'), '']) {
      candidates.push(win32.join(`${drive}:\\`, folder, '英雄联盟', 'LeagueClient', 'lockfile'))
    }
    for (const folder of ['Program Files', 'Program Files (x86)', '']) {
      candidates.push(win32.join(`${drive}:\\`, folder, 'Riot Games', 'League of Legends', 'lockfile'))
      candidates.push(win32.join(`${drive}:\\`, folder, 'Riot Games', 'League of Legends', 'LeagueClient', 'lockfile'))
    }
  }
  return [...new Set(candidates)]
}

export function invalidateLcuCredentials(creds?: LcuCredentials | null): void {
  const target = creds ?? cachedCreds
  if (target) {
    rejectedLockfileKeys.set(credentialKey(target), Date.now())
  }
  cachedCreds = null
}
