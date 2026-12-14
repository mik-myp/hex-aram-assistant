import { constants } from 'node:fs'
import { win32 } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ read: vi.fn(), copy: vi.fn(), write: vi.fn(), rename: vi.fn(), rm: vi.fn(),
  active: vi.fn(), info: vi.fn(), log: vi.fn() }))
vi.mock('node:fs/promises', () => ({ readFile: mocks.read, copyFile: mocks.copy, writeFile: mocks.write, rename: mocks.rename, rm: mocks.rm }))
vi.mock('../src/main/game/lcuCredentials', () => ({ getLockfileCandidates: () => [] }))
vi.mock('../src/main/game/windowTracker', () => ({ findLeagueClientUxProcessInfo: mocks.info, hasActiveGameWindow: mocks.active }))
vi.mock('../src/main/game/win32Native', () => ({ getWin32: () => null, hwndAddr: () => 0, queryExePathByPid: () => '' }))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: mocks.log }))
import { applyLeagueBorderlessMode, detectLeagueDisplayMode, getLeagueDisplayConfigCandidates } from '../src/main/game/gameDisplayConfig'
import { decodeGameConfig, readGameWindowMode, setGameWindowBorderless } from '../src/main/game/gameDisplayConfigCodec'
const root = win32.join('D:\\', 'WeGameApps', '英雄联盟')
const executable = win32.join(root, 'LeagueClient', 'LeagueClientUx.exe')
const configPath = win32.join(root, 'Game', 'Config', 'game.cfg')
const backupPath = win32.join(win32.dirname(configPath), 'game.cfg.hexbuddy.bak')
const original = Buffer.from('[General]\r\nWindowMode=0\r\n; 中文\r\n[Other]\r\nWindowMode=1\r\n')
beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
  mocks.active.mockReturnValue(false)
  mocks.info.mockReturnValue({ pid: 100, exePath: executable })
  mocks.read.mockImplementation(async file => { if (file === configPath) return Buffer.from(original); throw new Error('ENOENT') })
  for (const mock of [mocks.copy, mocks.write, mocks.rename, mocks.rm]) mock.mockResolvedValue(undefined)
})
afterEach(() => vi.restoreAllMocks())
describe('Windows game display configuration', () => {
  it('resolves localized paths from client, game and lockfile ancestors using path.win32', () => {
    const paths = getLeagueDisplayConfigCandidates(executable, win32.join(root, 'Game', 'League of Legends.exe'), [win32.join(root, 'lockfile')])
    expect(paths).toContain(configPath)
    expect(paths).toContain(win32.join(root, 'Config', 'game.cfg'))
    expect(paths.every(file => win32.isAbsolute(file) && win32.normalize(file) === file)).toBe(true)
    expect(new Set(paths).size).toBe(paths.length)
  })
  it.each([0, 1, 2] as const)('detects WindowMode=%s without writing anything', async mode => {
    mocks.read.mockImplementation(async file => { if (file === configPath) return Buffer.from(`[General]\r\nWindowMode=${mode}\r\n`); throw new Error('ENOENT') })
    expect(await detectLeagueDisplayMode()).toEqual({ configPath, windowMode: mode, isExclusiveFullscreen: mode === 0 })
    expect(mocks.write).not.toHaveBeenCalled(); expect(mocks.copy).not.toHaveBeenCalled()
  })
  it.each([true, false])('refuses all disk access while a match or game window is active (%s)', async inMatch => {
    mocks.active.mockReturnValue(!inMatch)
    expect((await applyLeagueBorderlessMode(inMatch)).ok).toBe(false)
    expect(mocks.read).not.toHaveBeenCalled(); expect(mocks.copy).not.toHaveBeenCalled(); expect(mocks.write).not.toHaveBeenCalled()
  })
  it('creates a non-overwriting original backup before staging and atomically replacing the config', async () => {
    expect(await applyLeagueBorderlessMode(false)).toMatchObject({ ok: true, backupPath })
    expect(mocks.copy).toHaveBeenCalledWith(configPath, backupPath, constants.COPYFILE_EXCL)
    const [temporary, output, options] = mocks.write.mock.calls[0]
    expect(win32.dirname(temporary)).toBe(win32.dirname(configPath))
    expect(options).toEqual({ flag: 'wx' })
    expect(output).toEqual(Buffer.from(original.toString().replace('WindowMode=0', 'WindowMode=2')))
    expect(mocks.copy.mock.invocationCallOrder[0]).toBeLessThan(mocks.write.mock.invocationCallOrder[0])
    expect(mocks.rename).toHaveBeenCalledWith(temporary, configPath)
  })
  it('retains the original backup on subsequent changes', async () => {
    mocks.copy.mockRejectedValue(Object.assign(new Error('exists'), { code: 'EEXIST' }))
    expect((await applyLeagueBorderlessMode(false)).ok).toBe(true)
    expect(mocks.rename).toHaveBeenCalledOnce()
  })
  it('never replaces the config if backup creation fails', async () => {
    mocks.copy.mockRejectedValue(new Error('denied'))
    expect((await applyLeagueBorderlessMode(false)).ok).toBe(false)
    expect(mocks.write).not.toHaveBeenCalled(); expect(mocks.rename).not.toHaveBeenCalled()
  })
  it('rechecks match state after the final async read and cleans the temporary file', async () => {
    let inMatch = false, reads = 0
    mocks.read.mockImplementation(async file => {
      if (file !== configPath) throw new Error('ENOENT')
      if (++reads === 2) inMatch = true
      return Buffer.from(original)
    })
    expect((await applyLeagueBorderlessMode(false, () => inMatch)).ok).toBe(false)
    expect(mocks.rename).not.toHaveBeenCalled(); expect(mocks.rm).toHaveBeenCalledOnce()
  })
  it('does not overwrite a concurrently edited game config', async () => {
    let reads = 0
    mocks.read.mockImplementation(async file => { if (file !== configPath) throw new Error('ENOENT'); return ++reads === 1 ? original : Buffer.from('new game data') })
    expect((await applyLeagueBorderlessMode(false)).message).toContain('刚被更新')
    expect(mocks.rename).not.toHaveBeenCalled()
  })
})
describe('game.cfg encoding and INI preservation', () => {
  it.each(['utf8', 'utf16le', 'utf16be', 'ansi'])('preserves %s bytes and CRLF outside General.WindowMode', encoding => {
    const text = '[General]\r\nWindowMode = 0 ; keep\r\n; 中文\r\n[Other]\r\nWindowMode=1\r\n'
    const encode = (value: string) => {
      if (encoding === 'ansi') return Buffer.concat([Buffer.from(value.replace('中文', '')), Buffer.from([0xd6, 0xd0])])
      if (encoding === 'utf8') return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(value)])
      const bytes = Buffer.from(value, 'utf16le')
      if (encoding === 'utf16be') bytes.swap16()
      return Buffer.concat([Buffer.from(encoding === 'utf16be' ? [0xfe, 0xff] : [0xff, 0xfe]), bytes])
    }
    const decoded = decodeGameConfig(encode(text))
    expect(readGameWindowMode(decoded.text)).toBe(0)
    expect(decoded.encode(setGameWindowBorderless(decoded.text))).toEqual(encode(text.replace('WindowMode = 0', 'WindowMode = 2')))
  })
  it('inserts a missing key within General and leaves other sections alone', () => {
    expect(setGameWindowBorderless('[General]\nWidth=1920\n[Other]\nWindowMode=0'))
      .toBe('[General]\nWidth=1920\nWindowMode=2\n[Other]\nWindowMode=0')
    expect(readGameWindowMode('[Other]\nWindowMode=0')).toBeNull()
  })
})
