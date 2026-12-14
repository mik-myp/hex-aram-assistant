import { win32 } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ packaged: true, login: vi.fn(), exec: vi.fn(), log: vi.fn() }))
vi.mock('electron', () => ({ app: { get isPackaged() { return mocks.packaged }, setLoginItemSettings: mocks.login } }))
vi.mock('node:child_process', () => ({ execFile: mocks.exec }))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: mocks.log }))
import { buildWindowsStartupTaskArgs, updateWindowsStartupTask } from '../src/main/system/windowsStartupTask'
beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
  mocks.packaged = true
  mocks.exec.mockImplementation((_file, _args, _options, callback) => { callback(null, '', ''); return {} })
  vi.stubEnv('PORTABLE_EXECUTABLE_FILE', win32.join('D:\\', 'Apps with spaces', '海斗军师', 'HexBuddy.exe'))
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs() })
it('quotes a normalized Windows executable as a single highest-privilege logon task action', async () => {
  const executable = win32.join('D:\\', 'Apps with spaces', '海斗军师', 'HexBuddy.exe')
  const args = buildWindowsStartupTaskArgs(true, executable)
  expect(args).toEqual(['/Create', '/F', '/SC', 'ONLOGON', '/RL', 'HIGHEST', '/TN', 'HexBuddyAutoStart', '/TR', `"${executable}" --hidden`])
  await updateWindowsStartupTask(true)
  expect(mocks.login).toHaveBeenCalledWith({ openAtLogin: false })
  expect(mocks.exec).toHaveBeenCalledWith('schtasks.exe', args, { windowsHide: true, timeout: 5000 }, expect.any(Function))
})
it('deletes the scheduled task and disables legacy registry startup', async () => {
  expect(buildWindowsStartupTaskArgs(false, '')).toEqual(['/Delete', '/F', '/TN', 'HexBuddyAutoStart'])
  await updateWindowsStartupTask(false)
  expect(mocks.exec.mock.calls[0][1]).toEqual(buildWindowsStartupTaskArgs(false, ''))
  expect(mocks.login).toHaveBeenCalledWith({ openAtLogin: false })
})
it.each(['relative.exe', 'C:relative.exe', 'C:\\bad"name.exe', 'C:\\bad\nname.exe', 'C:\\HexBuddy.cmd'])(
  'rejects an unsafe executable %s', executable => expect(() => buildWindowsStartupTaskArgs(true, executable)).toThrow())
it('logs a task scheduler failure without rejecting preference persistence', async () => {
  mocks.exec.mockImplementation((_file, _args, _options, callback) => callback(new Error('denied')))
  await expect(updateWindowsStartupTask(true)).resolves.toBeUndefined()
  expect(mocks.log).toHaveBeenCalledWith('STARTUP', expect.stringContaining('Could not update'))
})
it('does not register tasks in development', async () => {
  mocks.packaged = false
  await updateWindowsStartupTask(true)
  expect(mocks.exec).not.toHaveBeenCalled()
})
