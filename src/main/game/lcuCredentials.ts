import { existsSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { win32 } from 'node:path'
import { findLeagueClientUxProcessInfo } from './windowTracker'

export interface LcuCredentials {
  port: string
  token: string
}

let cachedPid = 0
let cachedCreds: LcuCredentials | null = null
let rejectedPid = 0
const LOCKFILE_REJECT_TTL_MS = 12_000
const rejectedLockfileKeys = new Map<string, number>()

function credentialKey(creds: LcuCredentials): string {
  return `${creds.port}:${creds.token}`
}

function resetDiscoveryState(): void {
  cachedPid = 0
  cachedCreds = null
  rejectedPid = 0
  rejectedLockfileKeys.clear()
}

export async function detectLcuCredentials(): Promise<LcuCredentials | null> {
  try {
    if (process.platform === 'win32') {
      const info = findLeagueClientUxProcessInfo()
      if (!info) {
        resetDiscoveryState()
        return null
      }

      if (info.pid === cachedPid && cachedCreds) {
        return cachedCreds
      }
      if (info.pid !== cachedPid) {
        resetDiscoveryState()
      }

      const lockfiles = await Promise.all(getLockfileCandidates(info.exePath).map(async candidate => {
        if (!existsSync(candidate)) return null
        const [content, metadata] = await Promise.all([
          readFile(candidate, 'utf-8').catch(() => ''), stat(candidate).catch(() => null)
        ])
        const parts = content.trim().split(':')
        const port = Number(parts[2])
        if (parts.length < 4 || !/^\d+$/.test(parts[1]) || !Number.isInteger(port) || port <= 0 || port > 65535 || !parts[3]) return null
        return { port: parts[2], token: parts[3], pid: Number(parts[1]), mtime: metadata?.mtimeMs ?? 0 }
      }))
      const now = Date.now()
      for (const [key, rejectedAt] of rejectedLockfileKeys) {
        if (now - rejectedAt >= LOCKFILE_REJECT_TTL_MS) rejectedLockfileKeys.delete(key)
      }
      const lockfile = lockfiles
        .filter((file): file is NonNullable<typeof file> => file != null &&
          !(rejectedPid === info.pid && rejectedLockfileKeys.has(credentialKey(file))))
        .sort((a, b) => Number(b.pid === info.pid) - Number(a.pid === info.pid) || b.mtime - a.mtime)[0]
      if (lockfile) {
        cachedPid = info.pid
        cachedCreds = { port: lockfile.port, token: lockfile.token }
        return cachedCreds
      }

      return null
    }

    return null
  } catch {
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
    candidates.push(win32.join(localAppData, 'Riot Games', 'Riot Client', 'lockfile'))
  }
  for (const drive of ['C', 'D', 'E', 'F', 'G', 'H']) {
    for (const folder of ['WeGameApps', win32.join('Program Files', 'WeGameApps'),
      win32.join('Program Files (x86)', 'WeGameApps'), '']) {
      candidates.push(win32.join(`${drive}:\\`, folder, '英雄联盟', 'LeagueClient', 'lockfile'))
    }
  }
  return [...new Set(candidates)]
}

export function invalidateLcuCredentials(creds?: LcuCredentials | null): void {
  const target = creds ?? cachedCreds
  if (target && cachedPid) {
    if (rejectedPid !== cachedPid) {
      rejectedPid = cachedPid
      rejectedLockfileKeys.clear()
    }
    rejectedLockfileKeys.set(credentialKey(target), Date.now())
  }
  cachedCreds = null
}
