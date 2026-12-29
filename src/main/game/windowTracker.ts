import type { WindowBoundsRect } from '@shared/types'
import { win32 } from 'node:path'
import { logDiag } from '../logger/diagLogger'
import { perfTelemetry } from '../logger/perfTelemetry'
import {
  getWin32,
  getWin32InitError,
  hwndAddr,
  PROCESS_QUERY_INFORMATION,
  PROCESS_QUERY_LIMITED_INFORMATION,
  queryExePathByPid,
  TOKEN_ELEVATION_CLASS,
  TOKEN_QUERY,
  enumerateProcessEntries
} from './win32Native'
import type { Win32Bindings } from './win32Native'

export interface TrackedLeagueWindow {
  kind: 'game' | 'client'
  /** Physical screen pixels of the inner client canvas (convert via screen.screenToDipRect!) */
  physicalBounds: WindowBoundsRect
  /** Whether League of Legends or HexBuddy is currently the foreground focused window */
  isForeground: boolean
  foregroundExeName?: string
}

export interface LeagueClientProcessInfo {
  pid: number
  exePath: string
}

const HWND_TOPMOST = -1
const SWP_NOSIZE = 0x0001
const SWP_NOMOVE = 0x0002
const SWP_NOACTIVATE = 0x0010
const SWP_NOOWNERZORDER = 0x0200

const LEAGUE_OR_APP_EXE_NAMES = new Set([
  'league of legends.exe',
  'leagueclientux.exe',
  'leagueclientuxrender.exe',
  'leagueclient.exe',
  'hexbuddy.exe'
])

const TRANSIENT_OVERLAY_EXE_NAMES = new Set([
  'textinputhost.exe',
  'ctfmon.exe',
  'shellexperiencehost.exe',
  'searchhost.exe',
  'riotclientux.exe',
  'riotclientuxrender.exe'
])

export function startLeagueWindowTracker(): void {
  getWin32()
}

export function stopLeagueWindowTracker(): void {
  // No external daemon process to kill anymore — 0 MB background footprint!
}

export function findMainLeagueClientWindow(api: Win32Bindings): unknown {
  let previous: unknown = null,
    fallback: unknown = null,
    leagueFallback: unknown = null
  let largestLeague: { hwnd: unknown; area: number } | null = null
  let largestVisible: { hwnd: unknown; area: number } | null = null
  const seen = new Set<bigint>()
  for (let i = 0; i < 256; i++) {
    const hwnd = api.FindWindowExW(null, previous, 'RCLIENT', null)
    const address = hwndAddr(hwnd)
    if (!address || seen.has(address)) break
    seen.add(address)
    previous = hwnd
    const pid: [number] = [0]
    api.GetWindowThreadProcessId(hwnd, pid)
    if (pid[0] <= 0) continue
    fallback ??= hwnd
    const exeName = win32.basename(queryExePathByPid(api, pid[0])).toLowerCase()
    if (exeName === 'leagueclientux.exe') leagueFallback ??= hwnd
    const rect = { left: 0, top: 0, right: 0, bottom: 0 }
    if (
      api.IsWindowVisible(hwnd) === 0 ||
      api.IsIconic(hwnd) !== 0 ||
      api.GetClientRect(hwnd, rect) === 0
    )
      continue
    const width = rect.right - rect.left,
      height = rect.bottom - rect.top
    if (width < 640 || height < 360) continue
    const area = width * height
    if (!largestVisible || area > largestVisible.area) largestVisible = { hwnd, area }
    if (exeName === 'leagueclientux.exe' && (!largestLeague || area > largestLeague.area)) {
      largestLeague = { hwnd, area }
    }
  }
  return largestLeague?.hwnd ?? largestVisible?.hwnd ?? leagueFallback ?? fallback
}

/**
 * Re-asserts HWND_TOPMOST without activating or stealing input focus from League of Legends.
 */
export function raiseWindowTopmostNoActivate(nativeHandleBuf: Buffer): boolean {
  const api = getWin32()
  if (!api || !nativeHandleBuf || nativeHandleBuf.length < 4) return false
  try {
    const hwndVal =
      nativeHandleBuf.length >= 8
        ? nativeHandleBuf.readBigUInt64LE(0)
        : BigInt(nativeHandleBuf.readUInt32LE(0))
    if (hwndVal === 0n) return false
    const flags = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER
    perfTelemetry.record('topmostRaiseCount')
    return api.SetWindowPos(hwndVal, HWND_TOPMOST, 0, 0, 0, 0, flags) !== 0
  } catch {
    return false
  }
}

export function getActiveLeagueWindow(
  preferredKind: 'game' | 'client' = 'game'
): TrackedLeagueWindow | null {
  const api = getWin32()
  if (!api) return null

  try {
    const gameHwnd = api.FindWindowW('RiotWindowClass', null)
    const gameAddr = hwndAddr(gameHwnd)
    const gameUsable =
      gameAddr !== 0n && api.IsWindowVisible(gameHwnd) !== 0 && api.IsIconic(gameHwnd) === 0

    let target: unknown = null
    let targetAddr = 0n
    let clientAddr = 0n
    let kind: 'game' | 'client' = 'game'

    if (preferredKind === 'game' && gameUsable) {
      target = gameHwnd
      targetAddr = gameAddr
      kind = 'game'
    } else {
      const clientHwnd = findMainLeagueClientWindow(api)
      clientAddr = hwndAddr(clientHwnd)
      const clientRect = { left: 0, top: 0, right: 0, bottom: 0 }
      const clientHasUsableCanvas =
        clientAddr !== 0n &&
        api.IsWindowVisible(clientHwnd) !== 0 &&
        api.IsIconic(clientHwnd) === 0 &&
        api.GetClientRect(clientHwnd, clientRect) !== 0 &&
        clientRect.right - clientRect.left >= 640 &&
        clientRect.bottom - clientRect.top >= 360

      if (preferredKind === 'client' && clientHasUsableCanvas) {
        target = clientHwnd
        targetAddr = clientAddr
        kind = 'client'
      } else if (gameUsable) {
        target = gameHwnd
        targetAddr = gameAddr
        kind = 'game'
      } else if (clientHasUsableCanvas) {
        target = clientHwnd
        targetAddr = clientAddr
        kind = 'client'
      }
    }

    if (!target || targetAddr === 0n) return null

    const rc = { left: 0, top: 0, right: 0, bottom: 0 }
    if (api.GetClientRect(target, rc) === 0) return null

    const width = Math.round(rc.right - rc.left)
    const height = Math.round(rc.bottom - rc.top)
    if (!Number.isFinite(width) || !Number.isFinite(height) || width < 640 || height < 360) {
      return null
    }

    const pt = { x: 0, y: 0 }
    if (api.ClientToScreen(target, pt) === 0) return null
    if (
      !Number.isFinite(pt.x) ||
      !Number.isFinite(pt.y) ||
      pt.x < -16000 ||
      pt.y < -16000 ||
      pt.x > 32000 ||
      pt.y > 32000
    ) {
      return null
    }

    const fgHwnd = api.GetForegroundWindow()
    const fgAddr = hwndAddr(fgHwnd)
    let isForeground =
      fgAddr !== 0n && (fgAddr === targetAddr || fgAddr === gameAddr || fgAddr === clientAddr)
    let foregroundExeName: string | undefined

    if (!isForeground && fgAddr !== 0n) {
      const pidOut: [number] = [0]
      api.GetWindowThreadProcessId(fgHwnd, pidOut)
      const fgPid = pidOut[0]
      if (fgPid === process.pid) {
        isForeground = true
      } else if (fgPid > 0) {
        const exePath = queryExePathByPid(api, fgPid)
        const exeBase = win32.basename(exePath).toLowerCase()
        if (/^[a-z0-9_.-]{1,80}\.exe$/i.test(exeBase)) foregroundExeName = exeBase
        if (LEAGUE_OR_APP_EXE_NAMES.has(exeBase) || TRANSIENT_OVERLAY_EXE_NAMES.has(exeBase)) {
          isForeground = true
        }
      }
    }

    if (fgAddr === 0n) isForeground = true

    return {
      kind,
      physicalBounds: { x: Math.round(pt.x), y: Math.round(pt.y), width, height },
      isForeground,
      foregroundExeName
    }
  } catch (err) {
    logDiag('WIN32', `getActiveLeagueWindow guarded error: ${String(err).slice(0, 140)}`)
    return null
  }
}

export function findLeagueClientUxProcessInfo(): LeagueClientProcessInfo | null {
  const api = getWin32()
  if (!api) return null

  try {
    const clientHwnd = findMainLeagueClientWindow(api)
    if (hwndAddr(clientHwnd) === 0n) return null

    const pidOut: [number] = [0]
    api.GetWindowThreadProcessId(clientHwnd, pidOut)
    const pid = pidOut[0]
    if (pid <= 0) return null

    return { pid, exePath: queryExePathByPid(api, pid) }
  } catch {
    return null
  }
}

const LEAGUE_CLIENT_PROCESS_NAMES = new Set(['leagueclientux.exe', 'leagueclient.exe'])

export function findLeagueClientProcessInfos(): LeagueClientProcessInfo[] {
  const api = getWin32()
  if (!api) return []

  try {
    const processes = enumerateProcessEntries()
      .filter((process) => LEAGUE_CLIENT_PROCESS_NAMES.has(process.exeName.toLowerCase()))
      .sort(
        (first, second) =>
          Number(second.exeName.toLowerCase() === 'leagueclientux.exe') -
          Number(first.exeName.toLowerCase() === 'leagueclientux.exe')
      )
    return processes.flatMap((process) => {
      const exePath = queryExePathByPid(api, process.pid)
      return win32.basename(exePath).toLowerCase() === process.exeName.toLowerCase()
        ? [{ pid: process.pid, exePath }]
        : []
    })
  } catch {
    return []
  }
}

export function hasActiveGameWindow(): boolean {
  if (process.platform !== 'win32') return true
  const api = getWin32()
  if (!api) return true
  try {
    return hwndAddr(api.FindWindowW('RiotWindowClass', null)) !== 0n
  } catch {
    return true
  }
}

let cachedSelfElevated: boolean | null = null

export function checkWindowsElevationParity(): {
  isSelfElevated: boolean
  leagueElevatedMismatch: boolean
  win32NativeError?: string
} {
  const api = getWin32()
  if (!api) {
    const win32NativeError = getWin32InitError()
    return {
      isSelfElevated: false,
      leagueElevatedMismatch: false,
      ...(win32NativeError ? { win32NativeError } : {})
    }
  }

  try {
    if (cachedSelfElevated === null) {
      try {
        const tokOut: [unknown] = [null]
        if (
          api.OpenProcessToken(api.GetCurrentProcess(), TOKEN_QUERY, tokOut) !== 0 &&
          hwndAddr(tokOut[0]) !== 0n
        ) {
          const elevBuf = Buffer.alloc(4)
          const retLen: [number] = [0]
          if (api.GetTokenInformation(tokOut[0], TOKEN_ELEVATION_CLASS, elevBuf, 4, retLen) !== 0) {
            cachedSelfElevated = elevBuf.readUInt32LE(0) !== 0
          }
          api.CloseHandle(tokOut[0])
        }
      } catch {
        cachedSelfElevated = false
      }
      if (cachedSelfElevated === null) cachedSelfElevated = false
    }

    if (cachedSelfElevated) return { isSelfElevated: true, leagueElevatedMismatch: false }

    const targetHwnd = api.FindWindowW('RiotWindowClass', null) || findMainLeagueClientWindow(api)
    if (hwndAddr(targetHwnd) === 0n) return { isSelfElevated: false, leagueElevatedMismatch: false }

    const pidOut: [number] = [0]
    api.GetWindowThreadProcessId(targetHwnd, pidOut)
    const pid = pidOut[0]
    if (pid <= 0) return { isSelfElevated: false, leagueElevatedMismatch: false }

    const hFull = api.OpenProcess(PROCESS_QUERY_INFORMATION, 0, pid)
    if (hwndAddr(hFull) !== 0n) {
      api.CloseHandle(hFull)
      return { isSelfElevated: false, leagueElevatedMismatch: false }
    }
    const hLim = api.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid)
    if (hwndAddr(hLim) !== 0n) {
      api.CloseHandle(hLim)
      return { isSelfElevated: false, leagueElevatedMismatch: true }
    }
    return { isSelfElevated: false, leagueElevatedMismatch: false }
  } catch {
    return { isSelfElevated: false, leagueElevatedMismatch: false }
  }
}
