import { win32 } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ packaged: true, login: vi.fn(), exec: vi.fn(), log: vi.fn() }))
vi.mock('electron', () => ({ app: { get isPackaged() { return mocks.packaged }, setLoginItemSettings: mocks.login } }))
vi.mock('node:child_process', async () => {
  const { promisify } = await import('node:util')
  return { execFile: Object.assign(mocks.exec, {
    [promisify.custom]: (file: string, args: string[], options: object) => new Promise((resolve, reject) => {
      mocks.exec(file, args, options, (error: Error | null, stdout = '', stderr = '') => {
        if (error) reject(Object.assign(error, { stdout, stderr }))
        else resolve({ stdout, stderr })
      })
    })
  }) }
})
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: mocks.log }))
import {
  buildWindowsStartupTaskArgs,
  getWindowsStartupTaskName,
  isLegacyWindowsStartupTaskOwnedByAccount,
  resolveWindowsStartupAccountKey,
  updateWindowsStartupTask
} from '../src/main/system/windowsStartupTask'

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
  mocks.packaged = true
  mocks.exec.mockImplementation((_file, _args, _options, callback) => { callback(null, '', ''); return {} })
  vi.stubEnv('USERDOMAIN', 'DESKTOP-HEX')
  vi.stubEnv('USERNAME', 'Alice')
  vi.stubEnv('PORTABLE_EXECUTABLE_FILE', win32.join('D:\\', 'Apps with spaces', '海斗军师', 'HexBuddy.exe'))
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs() })

it('quotes a normalized Windows executable as a per-account highest-privilege logon task and clears legacy login after success', async () => {
  const executable = win32.join('D:\\', 'Apps with spaces', '海斗军师', 'HexBuddy.exe')
  const taskName = getWindowsStartupTaskName()
  const args = buildWindowsStartupTaskArgs(true, executable, taskName)
  expect(taskName).toMatch(/^HexBuddyAutoStart-[a-f0-9]{12}$/)
  expect(args).toEqual(['/Create', '/F', '/SC', 'ONLOGON', '/RL', 'HIGHEST', '/TN', taskName, '/TR', `"${executable}" --hidden`])
  await expect(updateWindowsStartupTask(true)).resolves.toBe(true)
  expect(mocks.exec).toHaveBeenCalledWith('schtasks.exe', args, { windowsHide: true, timeout: 5000, encoding: 'buffer' }, expect.any(Function))
  expect(mocks.login).toHaveBeenCalledWith({ openAtLogin: false })
  expect(mocks.exec.mock.invocationCallOrder[0]).toBeLessThan(mocks.login.mock.invocationCallOrder[0])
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
  expect(buildWindowsStartupTaskArgs(false, '', taskName)).toEqual(['/Delete', '/F', '/TN', taskName])
  await expect(updateWindowsStartupTask(false)).resolves.toBe(true)
  expect(mocks.exec.mock.calls[0][1]).toEqual(buildWindowsStartupTaskArgs(false, '', taskName))
  expect(mocks.login).toHaveBeenCalledWith({ openAtLogin: false })
})

it.each(['ERROR: The system cannot find the file specified.', '错误: 系统找不到指定的文件。'])(
  'treats an already-absent task (%s) as successful disable',
  async stderr => {
    mocks.exec.mockImplementation((_file, _args, _options, callback) => {
      const err = Object.assign(new Error('Command failed'), { stderr })
      callback(err, '', stderr)
      return {}
    })
    await expect(updateWindowsStartupTask(false)).resolves.toBe(true)
    expect(mocks.login).toHaveBeenCalledWith({ openAtLogin: false })
  }
)

it.each(['relative.exe', 'C:relative.exe', 'C:\\bad"name.exe', 'C:\\bad\nname.exe', 'C:\\HexBuddy.cmd'])(
  'rejects an unsafe executable %s', executable => expect(() => buildWindowsStartupTaskArgs(true, executable)).toThrow())

it('returns false and preserves legacy registry startup when schtasks fails', async () => {
  mocks.exec.mockImplementation((_file, _args, _options, callback) => callback(new Error('Access is denied')))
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
const missingTaskGbk = Buffer.from('b4edcef33a20cfb5cdb3d5d2b2bbb5bdd6b8b6a8b5c4cec4bcfea1a3', 'hex')

it.each(['stderr', 'stdout'] as const)('recognizes real GBK bytes on %s when disabling an absent task', async stream => {
  expect(missingTaskGbk.toString('utf8')).not.toContain('找不到')
  mocks.exec.mockImplementation((_file, _args, _options, callback) => {
    callback(new Error('Command failed'), stream === 'stdout' ? missingTaskGbk : Buffer.alloc(0),
      stream === 'stderr' ? missingTaskGbk : Buffer.alloc(0))
    return {}
  })
  await expect(updateWindowsStartupTask(false)).resolves.toBe(true)
  expect(mocks.exec.mock.calls[0][2]).toMatchObject({ encoding: 'buffer' })
})

it('recognizes UTF-8 Buffer output but keeps access-denied failures actionable', async () => {
  mocks.exec.mockImplementationOnce((_file, _args, _options, callback) => {
    callback(new Error('Command failed'), Buffer.alloc(0), Buffer.from('错误: 系统找不到指定的文件。'))
    return {}
  })
  await expect(updateWindowsStartupTask(false)).resolves.toBe(true)
  mocks.exec.mockImplementation((_file, _args, _options, callback) => {
    callback(new Error('Command failed'), Buffer.alloc(0), Buffer.from('ERROR: Access is denied.'))
    return {}
  })
  await expect(updateWindowsStartupTask(false)).resolves.toBe(false)
})

function legacyXml(userId?: string, author?: string): string {
  return `<?xml version="1.0"?><Task xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
    <RegistrationInfo>${author === undefined ? '' : `<Author>${author}</Author>`}</RegistrationInfo>
    <Principals><Principal>${userId === undefined ? '' : `<UserId>${userId}</UserId>`}</Principal></Principals>
  </Task>`
}

it.each([
  ['matching qualified owner', legacyXml('DESKTOP-HEX\\Alice'), true],
  ['case-insensitive owner and author', legacyXml('desktop-hex\\ALICE', 'Alice'), true],
  ['unqualified owner', legacyXml('Alice'), true],
  ['author-only ownership', legacyXml(undefined, 'DESKTOP-HEX\\Alice'), true],
  ['another user', legacyXml('DESKTOP-HEX\\Bob', 'DESKTOP-HEX\\Bob'), false],
  ['same username on another domain', legacyXml('OTHER-PC\\Alice'), false],
  ['conflicting author', legacyXml('Alice', 'Bob'), false],
  ['conflicting principal', legacyXml('Bob', 'Alice'), false],
  ['unresolved SID', legacyXml('S-1-5-21-1234', 'Alice'), false],
  ['missing ownership', legacyXml(), false],
  ['non-XML response', 'SUCCESS: Alice', false],
  ['comment-only owner', '<Task><!-- <UserId>Alice</UserId> --></Task>', false],
  ['duplicate principals', '<Task><UserId>Alice</UserId><UserId>Bob</UserId></Task>', false],
  ['malformed XML', '<Task><UserId>Alice</UserId>', false]
])('isolates legacy cleanup by XML ownership: %s', async (_label, xml, shouldDelete) => {
  mocks.exec.mockImplementation((_file, args: string[], _options, callback) => {
    callback(null, args[0] === '/Query' ? Buffer.from(String(xml)) : Buffer.alloc(0), Buffer.alloc(0))
    return {}
  })
  await expect(updateWindowsStartupTask(true)).resolves.toBe(true)
  const commands = mocks.exec.mock.calls.map(call => call[1])
  expect(commands[0][0]).toBe('/Create')
  expect(commands[1]).toEqual(['/Query', '/TN', 'HexBuddyAutoStart', '/XML'])
  expect(commands.some(args => args[0] === '/Delete' && args[3] === 'HexBuddyAutoStart')).toBe(shouldDelete)
})

it.each([false, true])('cleans an owned UTF-16LE legacy task after explicit disable (new task absent=%s)', async absent => {
  mocks.exec.mockImplementation((_file, args: string[], _options, callback) => {
    if (absent && args[0] === '/Delete' && args[3] !== 'HexBuddyAutoStart') {
      callback(new Error('Command failed'), Buffer.alloc(0), missingTaskGbk)
    } else {
      callback(null, args[0] === '/Query' ? Buffer.from('\ufeff' + legacyXml('Alice'), 'utf16le') : Buffer.alloc(0), Buffer.alloc(0))
    }
    return {}
  })
  await expect(updateWindowsStartupTask(false)).resolves.toBe(true)
  expect(mocks.exec.mock.calls.map(call => call[1])).toEqual([
    buildWindowsStartupTaskArgs(false, ''), ['/Query', '/TN', 'HexBuddyAutoStart', '/XML'],
    ['/Delete', '/F', '/TN', 'HexBuddyAutoStart']
  ])
})

it('does not query or clean legacy tasks if creating the account-specific task fails', async () => {
  mocks.exec.mockImplementation((_file, _args, _options, callback) => callback(new Error('Access is denied')))
  await expect(updateWindowsStartupTask(true)).resolves.toBe(false)
  expect(mocks.exec).toHaveBeenCalledOnce()
})

it('preserves a legacy task whose XML cannot be queried', async () => {
  mocks.exec.mockImplementation((_file, args: string[], _options, callback) => {
    callback(args[0] === '/Query' ? new Error('Access is denied') : null, Buffer.alloc(0), Buffer.alloc(0))
    return {}
  })
  await expect(updateWindowsStartupTask(false)).resolves.toBe(true)
  expect(mocks.exec.mock.calls.map(call => call[1][0])).toEqual(['/Delete', '/Query'])
})

it.each([
  [legacyXml('Alice &amp; Bob', 'Alice &#38; Bob'), 'DESKTOP-HEX\\Alice & Bob', true],
  [legacyXml('Alice & Bob'), 'DESKTOP-HEX\\Alice & Bob', false],
  [legacyXml('Alice').replace('<Task xmlns=', '<Task bad xmlns='), 'DESKTOP-HEX\\Alice', false],
  [legacyXml('Alice').replace('<Task ', '<Task extra=unquoted '), 'DESKTOP-HEX\\Alice', false],
  [legacyXml('Alice').replace('<Task ', '<!DOCTYPE Task [<!ENTITY owner "Alice">]><Task '), 'DESKTOP-HEX\\Alice', false],
  [legacyXml('Alice'), 'default', false],
  [legacyXml('Alice'), 'C:\\Users\\Alice', false]
])('conservatively parses XML ownership and account identity (%s)', (xml, account, expected) => {
  expect(isLegacyWindowsStartupTaskOwnedByAccount(String(xml), String(account))).toBe(expected)
})

it('decodes a real GBK XML owner containing a Chinese Windows username', async () => {
  vi.stubEnv('USERNAME', '小明')
  const xml = Buffer.concat([Buffer.from('<Task><Principals><Principal><UserId>DESKTOP-HEX\\'),
    Buffer.from('d0a1c3f7', 'hex'), Buffer.from('</UserId></Principal></Principals></Task>')])
  mocks.exec.mockImplementation((_file, args: string[], _options, callback) => {
    callback(null, args[0] === '/Query' ? xml : Buffer.alloc(0), Buffer.alloc(0))
    return {}
  })
  await expect(updateWindowsStartupTask(true)).resolves.toBe(true)
  expect(mocks.exec.mock.calls.at(-1)![1]).toEqual(['/Delete', '/F', '/TN', 'HexBuddyAutoStart'])
})

it.each([false, true])('reports a verified legacy deletion failure accurately (enabled=%s)', async enabled => {
  mocks.exec.mockImplementation((_file, args: string[], _options, callback) => {
    const deletingLegacy = args[0] === '/Delete' && args[3] === 'HexBuddyAutoStart'
    callback(deletingLegacy ? new Error('Access is denied') : null,
      args[0] === '/Query' ? legacyXml('Alice') : '', '')
    return {}
  })
  // Enabling succeeded through the new task; disabling must fail while the owned legacy task remains active.
  await expect(updateWindowsStartupTask(enabled)).resolves.toBe(enabled)
  if (!enabled) expect(mocks.login).not.toHaveBeenCalled()
})

const currentUserSid = 'S-1-5-21-1234-5678-9012-1001'
const otherUserSid = 'S-1-5-21-1234-5678-9012-1002'
const windowsSidTaskXml = legacyXml(currentUserSid, 'DESKTOP-HEX\\Alice')
  .replace('<Principal>', '<Principal id="Author">')

it.each([
  ['matching SID and author', currentUserSid, 'DESKTOP-HEX\\Alice', currentUserSid, true],
  ['case-insensitive SID', currentUserSid.toLowerCase(), 'alice', currentUserSid, true],
  ['missing current SID', currentUserSid, 'Alice', undefined, false],
  ['empty current SID', currentUserSid, 'Alice', '', false],
  ['invalid current SID', currentUserSid, 'Alice', 'not-a-sid', false],
  ['another current SID', currentUserSid, 'Alice', otherUserSid, false],
  ['conflicting author account', currentUserSid, 'DESKTOP-HEX\\Bob', currentUserSid, false],
  ['conflicting author domain', currentUserSid, 'OTHER-PC\\Alice', currentUserSid, false],
  ['verified SID author', currentUserSid, currentUserSid.toLowerCase(), currentUserSid, true],
  ['conflicting SID author', currentUserSid, otherUserSid, currentUserSid, false],
  ['verified SID without author', currentUserSid, undefined, currentUserSid, true],
  ['another principal with verified author', 'Bob', currentUserSid, currentUserSid, false]
] as const)('validates SID ownership without weakening account isolation: %s', (_label, userId, author, sid, expected) => {
  expect(isLegacyWindowsStartupTaskOwnedByAccount(legacyXml(userId, author), 'DESKTOP-HEX\\Alice', sid)).toBe(expected)
})

it.each([
  windowsSidTaskXml.replace('</Task>', ''),
  windowsSidTaskXml.replace('</Principal>', `<UserId>${currentUserSid}</UserId></Principal>`),
  windowsSidTaskXml.replace('<Task ', '<!DOCTYPE Task [<!ENTITY owner "Alice">]><Task ')
])('still rejects malformed or ambiguous XML when the current SID is verified', xml => {
  expect(isLegacyWindowsStartupTaskOwnedByAccount(xml, 'DESKTOP-HEX\\Alice', currentUserSid)).toBe(false)
})

function mockLegacySidQuery(csv: string | Buffer | Error, xml = windowsSidTaskXml): void {
  mocks.exec.mockImplementation((file: string, args: string[], _options, callback) => {
    if (file === 'whoami.exe') {
      callback(csv instanceof Error ? csv : null, csv instanceof Error ? '' : csv, '')
    } else {
      callback(null, args[0] === '/Query' ? Buffer.from('\ufeff' + xml, 'utf16le') : Buffer.alloc(0), Buffer.alloc(0))
    }
    return {}
  })
}

const chineseWhoamiCsv = [
  ['UTF-8', Buffer.from(`"DESKTOP-HEX\\小明","${currentUserSid}"\r\n`)],
  ['GBK', Buffer.concat([Buffer.from('"DESKTOP-HEX\\'), Buffer.from('d0a1c3f7', 'hex'),
    Buffer.from(`","${currentUserSid}"\r\n`)])]
] as const

it.each(chineseWhoamiCsv)('cleans a Windows SID task using a %s Chinese username CSV for migration and disable', async (_encoding, csv) => {
  mockLegacySidQuery(csv)
  for (const enabled of [true, false]) {
    mocks.exec.mockClear()
    await expect(updateWindowsStartupTask(enabled)).resolves.toBe(true)
    expect(mocks.exec.mock.calls.map(([file, args]) => [file, args[0]])).toEqual([
      ['schtasks.exe', enabled ? '/Create' : '/Delete'], ['schtasks.exe', '/Query'],
      ['whoami.exe', '/user'], ['schtasks.exe', '/Delete']
    ])
    expect(mocks.exec).toHaveBeenCalledWith('whoami.exe', ['/user', '/fo', 'csv', '/nh'],
      { windowsHide: true, timeout: 5000, encoding: 'buffer' }, expect.any(Function))
    expect(mocks.exec.mock.calls.at(-1)![1]).toEqual(['/Delete', '/F', '/TN', 'HexBuddyAutoStart'])
  }
})

it.each([
  ['different SID', `"DESKTOP-HEX\\Alice","${otherUserSid}"`],
  ['invalid SID', '"DESKTOP-HEX\\Alice","S-invalid"'],
  ['missing SID', '"DESKTOP-HEX\\Alice",""'],
  ['empty output', ''],
  ['non-CSV output containing a SID', `current SID: ${currentUserSid}`],
  ['unclosed CSV quote', `"DESKTOP-HEX\\Alice","${currentUserSid}`],
  ['extra CSV column', `"DESKTOP-HEX\\Alice","${currentUserSid}","extra"`],
  ['newline before CSV delimiter', `"DESKTOP-HEX\\Alice"\r\n,"${currentUserSid}"`],
  ['newline after CSV delimiter', `"DESKTOP-HEX\\Alice",\r\n"${currentUserSid}"`],
  ['multiple CSV rows', `"DESKTOP-HEX\\Alice","${currentUserSid}"\r\n"DESKTOP-HEX\\Bob","${otherUserSid}"`],
  ['whoami command failure', new Error('Access is denied')]
] as const)('preserves a SID task when whoami cannot confirm current ownership: %s', async (_label, csv) => {
  mockLegacySidQuery(csv)
  await expect(updateWindowsStartupTask(false)).resolves.toBe(true)
  expect(mocks.exec.mock.calls.filter(([file]) => file === 'whoami.exe')).toHaveLength(1)
  expect(mocks.exec.mock.calls.some(([, args]) => args[0] === '/Delete' && args[3] === 'HexBuddyAutoStart')).toBe(false)
})

it('preserves a task with a verified principal SID but a different author account', async () => {
  mockLegacySidQuery(`"DESKTOP-HEX\\Alice","${currentUserSid}"`, legacyXml(currentUserSid, 'DESKTOP-HEX\\Bob'))
  await expect(updateWindowsStartupTask(false)).resolves.toBe(true)
  expect(mocks.exec.mock.calls.filter(([file]) => file === 'whoami.exe')).toHaveLength(1)
  expect(mocks.exec.mock.calls.some(([, args]) => args[0] === '/Delete' && args[3] === 'HexBuddyAutoStart')).toBe(false)
})

it.each([
  ['account-name ownership', legacyXml('Alice', 'DESKTOP-HEX\\Alice'), true],
  ['author-only ownership', legacyXml(undefined, 'Alice'), true],
  ['another account without SID', legacyXml('Bob', 'DESKTOP-HEX\\Bob'), false],
  ['unknown ownership', legacyXml(), false],
  ['SID only in author', legacyXml('Alice', currentUserSid), false],
  ['SID only in a comment', `<Task><!-- <UserId>${currentUserSid}</UserId> --></Task>`, false]
] as const)('avoids whoami when no SID principal needs verification: %s', async (_label, xml, shouldDelete) => {
  mockLegacySidQuery(`"DESKTOP-HEX\\Alice","${currentUserSid}"`, xml)
  await expect(updateWindowsStartupTask(false)).resolves.toBe(true)
  expect(mocks.exec.mock.calls.some(([file]) => file === 'whoami.exe')).toBe(false)
  expect(mocks.exec.mock.calls.some(([, args]) => args[0] === '/Delete' && args[3] === 'HexBuddyAutoStart')).toBe(shouldDelete)
})

it('avoids whoami when the legacy task is absent', async () => {
  mocks.exec.mockImplementation((_file, args: string[], _options, callback) => {
    callback(args[0] === '/Query' ? new Error('Command failed') : null, '', args[0] === '/Query' ? missingTaskGbk : '')
    return {}
  })
  await expect(updateWindowsStartupTask(false)).resolves.toBe(true)
  expect(mocks.exec.mock.calls.map(([file, args]) => [file, args[0]])).toEqual([
    ['schtasks.exe', '/Delete'], ['schtasks.exe', '/Query']
  ])
})
