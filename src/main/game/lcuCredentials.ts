import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { win32 } from 'node:path'
import { promisify } from 'node:util'
import { findLeagueClientUxProcessInfo } from './windowTracker'
import {
  createLcuProbeBackoffState,
  isLcuCliProbeDue,
  recordLcuCliProbeFailure,
  recordLcuCliProbeSuccess
} from './lcuProbeBackoff'

const execFileAsync = promisify(execFile)

export interface LcuCredentials {
  port: string
  token: string
}

// Cache credentials per LeagueClientUx PID so we NEVER repeatedly spawn child processes!
let cachedPid = 0
let cachedCreds: LcuCredentials | null = null
let cachedSource: 'lockfile' | 'cli' | null = null
let rejectedPid = 0
const LOCKFILE_REJECT_TTL_MS = 12_000
const rejectedLockfileKeys = new Map<string, number>()
let cliProbeBackoff = createLcuProbeBackoffState()

function credentialKey(creds: LcuCredentials): string {
  return `${creds.port}:${creds.token}`
}

function resetDiscoveryState(nextPid = 0): void {
  cachedPid = 0
  cachedCreds = null
  cachedSource = null
  rejectedPid = 0
  rejectedLockfileKeys.clear()
  cliProbeBackoff = createLcuProbeBackoffState(nextPid)
}

/**
 * 100% STRICT READ-ONLY LCU credential discovery (Zero-PowerShell fast path!):
 *  1. On Windows, checks `FindWindowW("RCLIENT")` via `koffi` (<0.01ms). If League Client isn't open, returns `null` immediately!
 *  2. Reads Riot's standard `lockfile` (`LeagueClient:pid:port:token:https`) directly from the client folder (`0` child processes!).
 *  3. Only if `lockfile` is absent or previously invalidated for this PID, runs ONE cached command-line lookup for that PID.
 */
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
      if (info.pid !== cliProbeBackoff.pid) {
        resetDiscoveryState(info.pid)
      }

      // Fast Path 1: Read Riot's plain-text `lockfile` directly (0 processes spawned!)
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
        cachedSource = 'lockfile'
        cliProbeBackoff = recordLcuCliProbeSuccess(info.pid)
        return cachedCreds
      }

      // Fallback Path 2: probe immediately for every new PID, then back off 2s → 5s → 10s.
      if (!isLcuCliProbeDue(cliProbeBackoff, info.pid, now)) return null

      let commandLine = ''
      try {
        const res = await execFileAsync(
          'powershell.exe',
          [
            '-NoLogo',
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            `(Get-CimInstance Win32_Process -Filter "ProcessId = ${info.pid}").CommandLine`
          ],
          { timeout: 3500, windowsHide: true }
        )
        commandLine = res.stdout
      } catch {
        cliProbeBackoff = recordLcuCliProbeFailure(cliProbeBackoff, info.pid, Date.now())
        return null
      }
      const portMatch = commandLine.match(/--app-port=(\d+)/)
      const tokenMatch = commandLine.match(/--remoting-auth-token=([\w-]+)/)
      if (portMatch && tokenMatch) {
        cachedPid = info.pid
        cachedCreds = { port: portMatch[1], token: tokenMatch[1] }
        cachedSource = 'cli'
        cliProbeBackoff = recordLcuCliProbeSuccess(info.pid)
        return cachedCreds
      }
      cliProbeBackoff = recordLcuCliProbeFailure(cliProbeBackoff, info.pid, Date.now())
      return null
    }

    // macOS / Linux dev fallback
    const res = await execFileAsync('ps', ['-Ao', 'args'], { timeout: 2500 })
    const stdout = res.stdout
      .split('\n')
      .filter((line) => line.includes('LeagueClientUx'))
      .join('\n')
    const portMatch = stdout.match(/--app-port=(\d+)/)
    const tokenMatch = stdout.match(/--remoting-auth-token=([\w-]+)/)
    if (portMatch && tokenMatch) {
      return { port: portMatch[1], token: tokenMatch[1] }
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
    if (cachedSource === 'cli') {
      cliProbeBackoff = recordLcuCliProbeFailure(cliProbeBackoff, cachedPid, Date.now())
    }
  }
  cachedCreds = null
  cachedSource = null
}
