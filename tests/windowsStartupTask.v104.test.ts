import { win32 } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ packaged: true, login: vi.fn(), exec: vi.fn(), log: vi.fn() }))
vi.mock('electron', () => ({
  app: {
    get isPackaged() {
      return mocks.packaged
    },
    setLoginItemSettings: mocks.login
  }
}))
vi.mock('node:child_process', async () => {
  const { promisify } = await import('node:util')
  return {
    execFile: Object.assign(mocks.exec, {
      [promisify.custom]: (file: string, args: string[], options: object) =>
        new Promise((resolve, reject) => {
          mocks.exec(file, args, options, (error: Error | null, stdout = '', stderr = '') => {
            if (error) reject(Object.assign(error, { stdout, stderr }))
            else resolve({ stdout, stderr })
          })
        })
    })
  }
})
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: mocks.log }))
import {
  buildWindowsStartupTaskArgs,
  getWindowsStartupTaskName,
  resolveWindowsStartupAccountKey,
  updateWindowsStartupTask
} from '../src/main/system/windowsStartupTask'

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
  mocks.packaged = true
  mocks.exec.mockImplementation((_file, _args, _options, callback) => {
    callback(null, '', '')
    return {}
  })
  vi.stubEnv('USERDOMAIN', 'DESKTOP-HEX')
  vi.stubEnv('USERNAME', 'Alice')
  vi.stubEnv(
    'PORTABLE_EXECUTABLE_FILE',
    win32.join('D:\\', 'Apps with spaces', '海斗军师', 'HexBuddy.exe')
  )
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

it('quotes a normalized Windows executable as a per-account highest-privilege logon task and clears legacy login after success', async () => {
  const executable = win32.join('D:\\', 'Apps with spaces', '海斗军师', 'HexBuddy.exe')
  const taskName = getWindowsStartupTaskName()
  const args = buildWindowsStartupTaskArgs(true, executable, taskName)
  expect(taskName).toMatch(/^HexBuddyAutoStart-[a-f0-9]{12}$/)
  expect(args).toEqual([
    '/Create',
    '/F',
    '/SC',
    'ONLOGON',
    '/RL',
    'HIGHEST',
    '/TN',
    taskName,
    '/TR',
    `"${executable}" --hidden`
  ])
  await expect(updateWindowsStartupTask(true)).resolves.toBe(true)
  expect(mocks.exec).toHaveBeenCalledWith(
    'schtasks.exe',
    args,
    { windowsHide: true, timeout: 5000, encoding: 'buffer' },
    expect.any(Function)
  )
  expect(mocks.login).toHaveBeenCalledWith({ openAtLogin: false })
  expect(mocks.exec.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.login.mock.invocationCallOrder[0]
  )
})

it('uses distinct task names for different Windows accounts and stable names across casing', () => {
  const aliceKey = resolveWindowsStartupAccountKey({ USERDOMAIN: 'PC', USERNAME: 'Alice' })
  const aliceUpperKey = resolveWindowsStartupAccountKey({ USERDOMAIN: 'pc', USERNAME: 'ALICE' })
  const bobKey = resolveWindowsStartupAccountKey({ USERDOMAIN: 'PC', USERNAME: 'Bob' })
  expect(getWindowsStartupTaskName(aliceKey)).toBe(getWindowsStartupTaskName(aliceUpperKey))
  expect(getWindowsStartupTaskName(aliceKey)).not.toBe(getWindowsStartupTaskName(bobKey))
  const aliceDelete = buildWindowsStartupTaskArgs(false, '', getWindowsStartupTaskName(aliceKey))
  const bobDelete = buildWindowsStartupTaskArgs(false, '', getWindowsStartupTaskName(bobKey))
  expect(aliceDelete[3]).not.toBe(bobDelete[3])
})

it('deletes the per-account scheduled task and disables legacy registry startup', async () => {
  const taskName = getWindowsStartupTaskName()
  expect(buildWindowsStartupTaskArgs(false, '', taskName)).toEqual([
    '/Delete',
    '/F',
    '/TN',
    taskName
  ])
  await expect(updateWindowsStartupTask(false)).resolves.toBe(true)
  expect(mocks.exec.mock.calls[0][1]).toEqual(buildWindowsStartupTaskArgs(false, '', taskName))
  expect(mocks.login).toHaveBeenCalledWith({ openAtLogin: false })
})

it.each(['ERROR: The system cannot find the file specified.', '错误: 系统找不到指定的文件。'])(
  'treats an already-absent task (%s) as successful disable',
  async (stderr) => {
    mocks.exec.mockImplementation((_file, _args, _options, callback) => {
      const err = Object.assign(new Error('Command failed'), { stderr })
      callback(err, '', stderr)
      return {}
    })
    await expect(updateWindowsStartupTask(false)).resolves.toBe(true)
    expect(mocks.login).toHaveBeenCalledWith({ openAtLogin: false })
  }
)

it.each([
  'relative.exe',
  'C:relative.exe',
  'C:\\bad"name.exe',
  'C:\\bad\nname.exe',
  'C:\\HexBuddy.cmd'
])('rejects an unsafe executable %s', (executable) =>
  expect(() => buildWindowsStartupTaskArgs(true, executable)).toThrow()
)

it('returns false and preserves legacy registry startup when schtasks fails', async () => {
  mocks.exec.mockImplementation((_file, _args, _options, callback) =>
    callback(new Error('Access is denied'))
  )
  await expect(updateWindowsStartupTask(true)).resolves.toBe(false)
  await expect(updateWindowsStartupTask(false)).resolves.toBe(false)
  expect(mocks.login).not.toHaveBeenCalled()
  expect(mocks.log).toHaveBeenCalledWith('STARTUP', expect.stringContaining('Could not update'))
})

it('does not register tasks in development', async () => {
  mocks.packaged = false
  await expect(updateWindowsStartupTask(true)).resolves.toBe(true)
  expect(mocks.exec).not.toHaveBeenCalled()
})

// CP936 bytes emitted by a Simplified Chinese Windows schtasks.exe, not UTF-8 text.
const missingTaskGbk = Buffer.from(
  'b4edcef33a20cfb5cdb3d5d2b2bbb5bdd6b8b6a8b5c4cec4bcfea1a3',
  'hex'
)

it.each(['stderr', 'stdout'] as const)(
  'recognizes real GBK bytes on %s when disabling an absent task',
  async (stream) => {
    expect(missingTaskGbk.toString('utf8')).not.toContain('找不到')
    mocks.exec.mockImplementation((_file, _args, _options, callback) => {
      callback(
        new Error('Command failed'),
        stream === 'stdout' ? missingTaskGbk : Buffer.alloc(0),
        stream === 'stderr' ? missingTaskGbk : Buffer.alloc(0)
      )
      return {}
    })
    await expect(updateWindowsStartupTask(false)).resolves.toBe(true)
    expect(mocks.exec.mock.calls[0][2]).toMatchObject({ encoding: 'buffer' })
  }
)

it('recognizes UTF-8 Buffer output but keeps access-denied failures actionable', async () => {
  mocks.exec.mockImplementationOnce((_file, _args, _options, callback) => {
    callback(
      new Error('Command failed'),
      Buffer.alloc(0),
      Buffer.from('错误: 系统找不到指定的文件。')
    )
    return {}
  })
  await expect(updateWindowsStartupTask(false)).resolves.toBe(true)
  mocks.exec.mockImplementation((_file, _args, _options, callback) => {
    callback(new Error('Command failed'), Buffer.alloc(0), Buffer.from('ERROR: Access is denied.'))
    return {}
  })
  await expect(updateWindowsStartupTask(false)).resolves.toBe(false)
})

it.each([true, false])(
  'updates only the account task with one scheduler invocation (enabled=%s)',
  async (enabled) => {
    await expect(updateWindowsStartupTask(enabled)).resolves.toBe(true)
    expect(mocks.exec).toHaveBeenCalledOnce()
    expect(mocks.exec.mock.calls[0][0]).toBe('schtasks.exe')
    expect(mocks.exec.mock.calls.some(([file]) => file === 'whoami.exe')).toBe(false)
    expect(mocks.exec.mock.calls[0][1]).not.toContain('/Query')
  }
)

it.each([
  'HexBuddyAutoStart',
  'HexBuddyAutoStart-abc',
  'HexBuddyAutoStart-ABCDEF012345',
  'OtherTask-abcdef012345',
  '../HexBuddyAutoStart-abcdef012345'
])('rejects a legacy or unsafe task name %s', (taskName) => {
  expect(() => buildWindowsStartupTaskArgs(false, '', taskName)).toThrow()
  expect(() =>
    buildWindowsStartupTaskArgs(true, win32.join('D:\\', 'HexBuddy.exe'), taskName)
  ).toThrow()
})
