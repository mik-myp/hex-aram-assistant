import { constants } from 'node:fs'
import { copyFile, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { win32 } from 'node:path'
import type { LeagueBorderlessResult, LeagueDisplayMode } from '@shared/gameDisplayTypes'
import { getLockfileCandidates } from './lcuCredentials'
import { findLeagueClientUxProcessInfo, hasActiveGameWindow } from './windowTracker'
import { getWin32, hwndAddr, queryExePathByPid } from './win32Native'
import { decodeGameConfig, readGameWindowMode, setGameWindowBorderless } from './gameDisplayConfigCodec'
import { logDiag } from '../logger/diagLogger'

const DURING_MATCH = '对局中请按 Esc → 视频 → 窗口模式手动切换无边框，或对局结束后再一键设置'
export function getLeagueDisplayConfigCandidates(clientExe: string, gameExe = '',
  lockfiles = getLockfileCandidates(clientExe)): string[] {
  const folders = new Set<string>()
  for (const file of [gameExe, clientExe, ...lockfiles]) {
    if (!win32.isAbsolute(file)) continue
    let folder = win32.dirname(file)
    for (let depth = 0; depth < 5 && folder !== win32.dirname(folder); depth++) {
      folders.add(folder)
      folder = win32.dirname(folder)
    }
  }
  return [...new Set([...folders].flatMap(folder => [win32.join(folder, 'Config', 'game.cfg'),
    win32.join(folder, 'Game', 'Config', 'game.cfg')]))]
}

function gameExecutable(): string {
  const api = getWin32()
  if (!api) return ''
  const hwnd = api.FindWindowW('RiotWindowClass', null)
  if (!hwndAddr(hwnd)) return ''
  const pid: [number] = [0]
  api.GetWindowThreadProcessId(hwnd, pid)
  return pid[0] > 0 ? queryExePathByPid(api, pid[0]) : ''
}

async function locateConfig(): Promise<{ configPath: string; bytes: Buffer } | null> {
  if (process.platform !== 'win32') return null
  const client = findLeagueClientUxProcessInfo()
  for (const configPath of getLeagueDisplayConfigCandidates(client?.exePath ?? '', gameExecutable())) {
    try {
      const bytes = await readFile(configPath)
      if (bytes.length > 1024 * 1024) continue
      return { configPath, bytes }
    } catch {
      // Missing/inaccessible candidates are expected across multiple installations.
    }
  }
  return null
}

export async function detectLeagueDisplayMode(): Promise<LeagueDisplayMode> {
  const config = await locateConfig()
  let windowMode: LeagueDisplayMode['windowMode'] = null
  try {
    if (config) {
      windowMode = readGameWindowMode(decodeGameConfig(config.bytes).text)
    }
  } catch {
    logDiag('DISPLAY', 'Could not decode game display configuration')
  }
  return {
    configPath: config?.configPath ?? null,
    windowMode,
    isExclusiveFullscreen: windowMode === 0
  }
}

let applying = false
export async function applyLeagueBorderlessMode(inMatch: boolean,
  stillInMatch: () => boolean = () => inMatch): Promise<LeagueBorderlessResult> {
  const blocked = () => inMatch || stillInMatch() || hasActiveGameWindow()
  if (blocked()) return { ok: false, message: DURING_MATCH }
  if (applying) return { ok: false, message: '正在设置，请稍候' }
  applying = true
  let temporary: string | null = null
  try {
    const config = await locateConfig()
    if (!config) return { ok: false, message: '未找到游戏配置，请在游戏内按 Esc → 视频 → 窗口模式 → 无边框' }
    const { configPath, bytes } = config
    const decoded = decodeGameConfig(bytes)
    const output = decoded.encode(setGameWindowBorderless(decoded.text))
    const folder = win32.dirname(configPath)
    const backupPath = win32.join(folder, `${win32.basename(configPath)}.hexbuddy.bak`)
    if (blocked()) return { ok: false, message: DURING_MATCH }
    try {
      await copyFile(configPath, backupPath, constants.COPYFILE_EXCL)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
    if (blocked()) return { ok: false, message: DURING_MATCH }
    temporary = win32.join(folder, `${win32.basename(configPath)}.hexbuddy-${randomUUID()}.tmp`)
    await writeFile(temporary, output, { flag: 'wx' })
    if (blocked()) return { ok: false, message: DURING_MATCH }
    if (!(await readFile(configPath)).equals(bytes)) return { ok: false, message: '游戏配置刚被更新，请刷新后重试' }
    if (blocked()) return { ok: false, message: DURING_MATCH }
    await rename(temporary, configPath)
    return { ok: true, message: '已设为无边框窗口（已备份原配置），下局生效', backupPath }
  } catch {
    logDiag('DISPLAY', 'Could not safely update game display configuration')
    return { ok: false, message: '设置失败，请检查配置文件权限，或在游戏内手动设置无边框' }
  } finally {
    if (temporary) {
      await rm(temporary, { force: true }).catch(() => {
        logDiag('DISPLAY', 'Could not clean display config temporary file')
      })
    }
    applying = false
  }
}
