import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { win32 } from 'node:path'
import { sanitizeDiagnosticText } from '../src/shared/diagSanitizer'

const mocks = vi.hoisted(() => ({
  info: vi.fn(),
  processInfos: vi.fn(),
  exists: vi.fn(),
  read: vi.fn(),
  stat: vi.fn(),
  exec: vi.fn(),
  log: vi.fn(),
  readdir: vi.fn(),
  open: vi.fn()
}))
vi.mock('../src/main/game/windowTracker', () => ({
  findLeagueClientUxProcessInfo: mocks.info,
  findLeagueClientProcessInfos: mocks.processInfos
}))
vi.mock('node:fs', () => ({ existsSync: mocks.exists }))
vi.mock('node:fs/promises', () => ({
  readFile: mocks.read,
  stat: mocks.stat,
  readdir: mocks.readdir,
  open: mocks.open
}))
vi.mock('node:child_process', () => ({ execFile: mocks.exec }))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: mocks.log }))
let { detectLcuCredentials, getLockfileCandidates, invalidateLcuCredentials } =
  await import('../src/main/game/lcuCredentials')

beforeEach(async () => {
  vi.resetAllMocks()
  vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
  vi.resetModules()
  const reloaded = await import('../src/main/game/lcuCredentials')
  detectLcuCredentials = reloaded.detectLcuCredentials
  getLockfileCandidates = reloaded.getLockfileCandidates
  invalidateLcuCredentials = reloaded.invalidateLcuCredentials
  mocks.info.mockReturnValue(null)
  mocks.processInfos.mockReturnValue([])
  mocks.readdir.mockResolvedValue([])
  mocks.stat.mockResolvedValue({ mtimeMs: 100 })
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

const folders = [
  'WeGameApps',
  win32.join('Program Files', 'WeGameApps'),
  win32.join('Program Files (x86)', 'WeGameApps'),
  ''
]
const candidates = ['C', 'D', 'E', 'F', 'G', 'H'].flatMap((drive) =>
  folders.map((folder) => win32.join(`${drive}:\\`, folder, '英雄联盟', 'LeagueClient', 'lockfile'))
)

it.each(candidates)('reads the Windows fallback %s without spawning a process', async (path) => {
  mocks.info.mockReturnValue({ pid: 123, exePath: '' })
  mocks.exists.mockImplementation((candidate) => candidate === path)
  mocks.read.mockResolvedValue('LeagueClient:123:2999:test-fixture-token:https')
  expect(await detectLcuCredentials()).toEqual({ port: '2999', token: 'test-fixture-token' })
  expect(mocks.read).toHaveBeenCalledWith(path, 'utf-8')
  expect(mocks.exec).not.toHaveBeenCalled()
})

it('enumerates C..H and keeps executable ancestors and LOCALAPPDATA before deduplicated fallbacks', () => {
  const install = win32.join('F:\\', 'WeGameApps', '英雄联盟', 'LeagueClient')
  const local = win32.join('C:\\', 'Users', 'fixture', 'AppData', 'Local')
  vi.stubEnv('LOCALAPPDATA', local)
  const actual = getLockfileCandidates(win32.join(install, 'LeagueClientUx.exe'))
  expect(actual[0]).toBe(win32.join(install, 'lockfile'))
  expect(actual).toContain(win32.join(win32.dirname(install), 'lockfile'))
  expect(actual).toContain(win32.join(local, 'Riot Games', 'League of Legends', 'lockfile'))
  expect(actual).not.toContain(win32.join(local, 'Riot Games', 'Riot Client', 'lockfile'))
  expect(actual).toContain(
    win32.join('C:\\Program Files', 'Riot Games', 'League of Legends', 'lockfile')
  )
  expect(actual).toEqual(expect.arrayContaining(candidates))
  expect(actual.every((path) => win32.isAbsolute(path) && win32.normalize(path) === path)).toBe(
    true
  )
  expect(new Set(actual).size).toBe(actual.length)
  vi.stubEnv('LOCALAPPDATA', '')
  expect(getLockfileCandidates('')).toEqual(expect.arrayContaining(candidates))
})

it('uses Windows environment roots without relying on the fixed drive list', () => {
  vi.stubEnv('ProgramFiles', win32.join('I:\\Apps', 'Program Files'))
  vi.stubEnv('ProgramFiles(x86)', win32.join('J:\\Apps', 'Program Files (x86)'))
  vi.stubEnv('ProgramW6432', win32.join('K:\\Apps', 'Program Files'))
  vi.stubEnv('SystemDrive', 'Z:')
  const actual = getLockfileCandidates('')
  for (const root of [
    process.env.ProgramFiles,
    process.env['ProgramFiles(x86)'],
    process.env.ProgramW6432,
    'Z:\\'
  ]) {
    expect(actual).toContain(win32.join(root!, 'Riot Games', 'League of Legends', 'lockfile'))
  }
  expect(actual.every((path) => win32.isAbsolute(path) && win32.normalize(path) === path)).toBe(
    true
  )
})

it('reads a lockfile when the League client window cannot be enumerated', async () => {
  const lockfile = win32.join('C:\\Program Files', 'Riot Games', 'League of Legends', 'lockfile')
  mocks.info.mockReturnValue(null)
  mocks.exists.mockImplementation((path) => path === lockfile)
  mocks.read.mockResolvedValue('LeagueClient:456:2999:windowless-token:https')
  expect(await detectLcuCredentials()).toEqual({ port: '2999', token: 'windowless-token' })
  expect(mocks.read).toHaveBeenCalledWith(lockfile, 'utf-8')
})

it('finds the lockfile beside a running client process in a custom install when no client window exists', async () => {
  const install = win32.join('I:\\Games', 'PrivateInstall', 'LeagueClient')
  const lockfile = win32.join(install, 'lockfile')
  mocks.info.mockReturnValue(null)
  mocks.processInfos.mockReturnValue([
    { pid: 567, exePath: win32.join(install, 'LeagueClientUx.exe') }
  ])
  mocks.exists.mockImplementation((path) => path === lockfile)
  mocks.read.mockResolvedValue('LeagueClient:567:2999:custom-install-token:https')

  expect(await detectLcuCredentials()).toEqual({ port: '2999', token: 'custom-install-token' })
  expect(mocks.read).toHaveBeenCalledWith(lockfile, 'utf-8')
  expect(mocks.exec).not.toHaveBeenCalled()
})

it('ignores a Riot launcher window and reads the actual League process installation', async () => {
  const install = win32.join('I:\\Games', 'PrivateInstall', 'LeagueClient')
  const lockfile = win32.join(install, 'lockfile')
  mocks.info.mockReturnValue({ pid: 123, exePath: win32.join('C:\\Launcher', 'RiotClientUx.exe') })
  mocks.processInfos.mockReturnValue([
    { pid: 567, exePath: win32.join(install, 'LeagueClientUx.exe') }
  ])
  mocks.exists.mockImplementation((path) => path === lockfile)
  mocks.read.mockResolvedValue('LeagueClient:567:2999:custom-install-token:https')

  expect(await detectLcuCredentials()).toEqual({ port: '2999', token: 'custom-install-token' })
  expect(mocks.read).toHaveBeenCalledWith(lockfile, 'utf-8')
  expect(mocks.exists).not.toHaveBeenCalledWith(win32.join('C:\\Launcher', 'lockfile'))
})

it('prefers a verified League process when the window process image path is unavailable', async () => {
  const install = win32.join('I:\\Games', 'PrivateInstall', 'LeagueClient')
  const lockfile = win32.join(install, 'lockfile')
  mocks.info.mockReturnValue({ pid: 123, exePath: '' })
  mocks.processInfos.mockReturnValue([
    { pid: 567, exePath: win32.join(install, 'LeagueClientUx.exe') }
  ])
  mocks.exists.mockImplementation((path) => path === lockfile || path === candidates[0])
  mocks.read.mockImplementation(async (path) =>
    path === lockfile
      ? 'LeagueClient:567:2999:running-token:https'
      : 'LeagueClient:123:3000:stale-token:https'
  )
  mocks.stat.mockImplementation(async (path) => ({ mtimeMs: path === lockfile ? 1 : 2 }))

  expect(await detectLcuCredentials()).toEqual({ port: '2999', token: 'running-token' })
})

it('reuses credentials for the enumerated client and rediscovers them after its PID changes', async () => {
  const install = win32.join('I:\\Games', 'PrivateInstall', 'LeagueClient')
  const lockfile = win32.join(install, 'lockfile')
  mocks.processInfos.mockReturnValue([
    { pid: 567, exePath: win32.join(install, 'LeagueClientUx.exe') }
  ])
  mocks.exists.mockImplementation((path) => path === lockfile)
  mocks.read.mockResolvedValue('LeagueClient:567:2999:first-token:https')

  expect(await detectLcuCredentials()).toEqual({ port: '2999', token: 'first-token' })
  expect(await detectLcuCredentials()).toEqual({ port: '2999', token: 'first-token' })
  expect(mocks.read).toHaveBeenCalledOnce()

  mocks.processInfos.mockReturnValue([
    { pid: 789, exePath: win32.join(install, 'LeagueClientUx.exe') }
  ])
  mocks.read.mockResolvedValue('LeagueClient:789:3000:rotated-token:https')
  expect(await detectLcuCredentials()).toEqual({ port: '3000', token: 'rotated-token' })
  expect(mocks.read).toHaveBeenCalledTimes(2)
})

it('prefers any running League client PID over a newer unrelated lockfile', async () => {
  const install = win32.join('I:\\Games', 'PrivateInstall', 'LeagueClient')
  const lockfile = win32.join(install, 'lockfile')
  mocks.processInfos.mockReturnValue([
    { pid: 567, exePath: win32.join(install, 'LeagueClientUx.exe') },
    { pid: 568, exePath: win32.join(install, 'LeagueClient.exe') }
  ])
  mocks.exists.mockImplementation((path) => path === lockfile || path === candidates[0])
  mocks.read.mockImplementation(async (path) =>
    path === lockfile
      ? 'LeagueClient:568:2999:running-token:https'
      : 'LeagueClient:123:3000:stale-token:https'
  )
  mocks.stat.mockImplementation(async (path) => ({ mtimeMs: path === lockfile ? 1 : 2 }))

  expect(await detectLcuCredentials()).toEqual({ port: '2999', token: 'running-token' })
})

it('diagnoses the source and field count of truncated lockfiles without exposing their contents', async () => {
  const lockfile = win32.join('C:\\Program Files', 'Riot Games', 'League of Legends', 'lockfile')
  vi.stubEnv('ProgramFiles', win32.join('C:\\Program Files'))
  mocks.info.mockReturnValue(null)
  mocks.exists.mockImplementation((path) => path === lockfile)
  mocks.read.mockResolvedValue('LeagueClient:123:')

  expect(await detectLcuCredentials()).toBeNull()
  expect(mocks.log).toHaveBeenCalledWith(
    'LCU',
    expect.stringContaining(
      'invalid=shape:1 rejected=0 result=none clientProcess=unknown shapeFields=3:1 ' +
        'shapeProcess=league-client:1 source=program-files:1'
    )
  )
  expect(JSON.stringify(mocks.log.mock.calls)).not.toMatch(/Program Files|LeagueClient|123/)
})

it('continues scanning WeGame lockfiles without a client window or executable path', async () => {
  mocks.exists.mockImplementation((path) => path === candidates[0])
  mocks.read.mockResolvedValue('LeagueClient:456:2999:windowless-token:https')
  expect(await detectLcuCredentials()).toEqual({ port: '2999', token: 'windowless-token' })
  expect(mocks.exec).not.toHaveBeenCalled()
})

it('retries windowless credentials after the rejection TTL and accepts lockfile rotation immediately', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(100_000)
  mocks.exists.mockImplementation((path) => path === candidates[0])
  mocks.read.mockResolvedValue('LeagueClient:456:2999:windowless-token:https')
  expect(await detectLcuCredentials()).toEqual({ port: '2999', token: 'windowless-token' })
  invalidateLcuCredentials()
  expect(await detectLcuCredentials()).toBeNull()
  await vi.advanceTimersByTimeAsync(11_999)
  expect(await detectLcuCredentials()).toBeNull()
  await vi.advanceTimersByTimeAsync(1)
  expect(await detectLcuCredentials()).toEqual({ port: '2999', token: 'windowless-token' })
  invalidateLcuCredentials()
  mocks.read.mockResolvedValue('LeagueClient:789:3000:rotated-token:https')
  expect(await detectLcuCredentials()).toEqual({ port: '3000', token: 'rotated-token' })
  mocks.exists.mockReturnValue(false)
  expect(await detectLcuCredentials()).toBeNull()
})

it.each([true, false])(
  'prefers the target PID, otherwise the newest valid Windows lockfile (match=%s)',
  async (match) => {
    const first = win32.join('C:\\', '英雄联盟', 'LeagueClient', 'lockfile')
    const second = win32.join('D:\\', '英雄联盟', 'LeagueClient', 'lockfile')
    mocks.info.mockReturnValue({ pid: 123, exePath: '' })
    mocks.exists.mockImplementation((path) => path === first || path === second)
    mocks.read.mockImplementation(async (path) =>
      path === first
        ? `LeagueClient:${match ? 123 : 111}:2999:first:https`
        : 'LeagueClient:222:3000:newer:https'
    )
    mocks.stat.mockImplementation(async (path) => ({ mtimeMs: path === first ? 1 : 2 }))
    expect(await detectLcuCredentials()).toEqual(
      match ? { port: '2999', token: 'first' } : { port: '3000', token: 'newer' }
    )
    expect(mocks.exec).not.toHaveBeenCalled()
  }
)

it('rejects invalidated credentials until the lockfile or client PID changes', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(100_000)
  const stalePath = win32.join('C:\\', '英雄联盟', 'LeagueClient', 'lockfile')
  mocks.info.mockReturnValue({ pid: 456, exePath: '' })
  mocks.exists.mockImplementation((path) => path === stalePath)
  mocks.read.mockResolvedValue('LeagueClient:111:2999:stale-token:https')

  expect(await detectLcuCredentials()).toEqual({ port: '2999', token: 'stale-token' })
  expect(mocks.exec).not.toHaveBeenCalled()

  invalidateLcuCredentials()
  expect(await detectLcuCredentials()).toBeNull()
  mocks.read.mockResolvedValue('LeagueClient:456:3000:fresh-token:https')
  expect(await detectLcuCredentials()).toEqual({ port: '3000', token: 'fresh-token' })

  const reads = mocks.read.mock.calls.length
  expect(await detectLcuCredentials()).toEqual({ port: '3000', token: 'fresh-token' })
  expect(mocks.read).toHaveBeenCalledTimes(reads)
  invalidateLcuCredentials()
  mocks.info.mockReturnValue({ pid: 789, exePath: '' })
  expect(await detectLcuCredentials()).toEqual({ port: '3000', token: 'fresh-token' })
  expect(mocks.read.mock.calls.length).toBeGreaterThan(reads)
  expect(mocks.exec).not.toHaveBeenCalled()
})

it('retries a transiently rejected lockfile after 12 seconds without subprocess access', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(100_000)
  const lockfile = win32.join('C:\\', '英雄联盟', 'LeagueClient', 'lockfile')
  mocks.info.mockReturnValue({ pid: 456, exePath: '' })
  mocks.exists.mockImplementation((path) => path === lockfile)
  mocks.read.mockResolvedValue('LeagueClient:456:2999:startup-token:https')

  const credentials = { port: '2999', token: 'startup-token' }
  expect(await detectLcuCredentials()).toEqual(credentials)
  invalidateLcuCredentials()
  expect(await detectLcuCredentials()).toBeNull()

  await vi.advanceTimersByTimeAsync(11_999)
  expect(await detectLcuCredentials()).toBeNull()
  await vi.advanceTimersByTimeAsync(1)
  expect(await detectLcuCredentials()).toEqual(credentials)
  expect(mocks.exec).not.toHaveBeenCalled()
})

it('tries remaining candidate lockfiles and immediately accepts refreshed credentials', async () => {
  const first = win32.join('C:\\', '英雄联盟', 'LeagueClient', 'lockfile')
  const second = win32.join('D:\\', '英雄联盟', 'LeagueClient', 'lockfile')
  let firstContent = 'LeagueClient:789:2999:stale-1:https'
  mocks.info.mockReturnValue({ pid: 789, exePath: '' })
  mocks.exists.mockImplementation((path) => path === first || path === second)
  mocks.read.mockImplementation(async (path) =>
    path === first ? firstContent : 'LeagueClient:789:3001:alt-2:https'
  )
  mocks.stat.mockImplementation(async (path) => ({ mtimeMs: path === first ? 200 : 100 }))

  expect(await detectLcuCredentials()).toEqual({ port: '2999', token: 'stale-1' })
  invalidateLcuCredentials()
  expect(await detectLcuCredentials()).toEqual({ port: '3001', token: 'alt-2' })
  expect(mocks.exec).not.toHaveBeenCalled()

  firstContent = 'LeagueClient:789:3002:fresh-3:https'
  invalidateLcuCredentials()
  expect(await detectLcuCredentials()).toEqual({ port: '3002', token: 'fresh-3' })
  expect(mocks.exec).not.toHaveBeenCalled()
})

it.each([
  'LeagueClient:123:2999:compatible-token',
  'LeagueClient:123:2999:compatible-token:https:extra',
  'LeagueClientUx:123:2999:compatible-token:https',
  'LeagueClientUxRender:123:2999:compatible-token:https',
  'leagueclient:123:2999:compatible-token:HTTPS',
  '\uFEFF LeagueClient : 123 : 2999 : compatible-token : HTTPS \r\n'
])('accepts compatible League lockfile fields %j without subprocess access', async (content) => {
  mocks.info.mockReturnValue({ pid: 123, exePath: '' })
  mocks.exists.mockImplementation((path) => path === candidates[0])
  mocks.read.mockResolvedValue(content)
  expect(await detectLcuCredentials()).toEqual({ port: '2999', token: 'compatible-token' })
  expect(mocks.exec).not.toHaveBeenCalled()
})

it.each([
  ['shape', ''],
  ['shape', 'LeagueClient:123:2999'],
  ['process', 'RiotClient:123:2999:token:https'],
  ['process', 'RiotClientServices:123:2999:token:https'],
  ['process', 'LeagueClientUxRenderOther:123:2999:token:https'],
  ['pid', 'LeagueClient:no-pid:2999:token:https'],
  ['pid', 'LeagueClient:0:2999:token:https'],
  ['pid', 'LeagueClient:1e2:2999:token:https'],
  ['pid', 'LeagueClient:9007199254740992:2999:token:https'],
  ['port', 'LeagueClient:123:0:token:https'],
  ['port', 'LeagueClient:123:65536:token:https'],
  ['port', 'LeagueClient:123:2e3:token:https'],
  ['empty-auth', 'LeagueClient:123:2999::https'],
  ['empty-auth', 'LeagueClient:123:2999:  :https'],
  ['protocol', 'LeagueClient:123:2999:token:http'],
  ['protocol', 'LeagueClient:123:2999:token:'],
  ['protocol', 'LeagueClient:123:2999:token:http:extra']
])('rejects malformed %s fields and diagnoses only the reason', async (reason, content) => {
  mocks.info.mockReturnValue({ pid: 123, exePath: '' })
  mocks.exists.mockImplementation((path) => path === candidates[0])
  mocks.read.mockResolvedValue(content)
  expect(await detectLcuCredentials()).toBeNull()
  expect(mocks.log).toHaveBeenCalledExactlyOnceWith(
    'LCU',
    expect.stringContaining(
      `found=1 unreadable=0 valid=0 invalid=${reason}:1 rejected=0 result=none`
    )
  )
  expect(mocks.exec).not.toHaveBeenCalled()
})

it('recovers immediately when an incomplete lockfile becomes compatible', async () => {
  mocks.info.mockReturnValue({ pid: 123, exePath: '' })
  mocks.exists.mockImplementation((path) => path === candidates[0])
  mocks.read.mockResolvedValue('LeagueClient:123:2999')
  expect(await detectLcuCredentials()).toBeNull()
  mocks.read.mockResolvedValue('LeagueClient:123:2999:startup-token:HTTPS:extra')
  expect(await detectLcuCredentials()).toEqual({ port: '2999', token: 'startup-token' })
  expect(mocks.log).toHaveBeenLastCalledWith(
    'LCU',
    expect.stringContaining('valid=1 invalid=none rejected=0 result=found')
  )
})

it('counts rejection reasons without leaking contents or blocking another valid lockfile', async () => {
  const contents = new Map([
    [candidates[0], 'PRIVATE-SHAPE'],
    [candidates[1], 'RiotClient:456:2999:PRIVATE-TOKEN:https'],
    [candidates[2], 'LeagueClient:PRIVATE-PID:2999:PRIVATE-TOKEN:https'],
    [candidates[3], 'LeagueClient:456:PRIVATE-PORT:PRIVATE-TOKEN:https'],
    [candidates[4], 'LeagueClient:456:2999::https'],
    [candidates[5], 'LeagueClient:456:2999:PRIVATE-TOKEN:PRIVATE-PROTOCOL'],
    [candidates[6], 'LeagueClient:456'],
    [candidates[7], 'LeagueClientUxRender:456:2999:PRIVATE-TOKEN:HTTPS:extra']
  ])
  const unreadable = candidates[8]
  mocks.info.mockReturnValue({ pid: 456, exePath: '' })
  mocks.exists.mockImplementation((path) => contents.has(path) || path === unreadable)
  mocks.read.mockImplementation(async (path) => {
    if (path === unreadable) throw new Error('PRIVATE-ERROR')
    return contents.get(path)
  })
  expect(await detectLcuCredentials()).toEqual({ port: '2999', token: 'PRIVATE-TOKEN' })
  expect(mocks.log).toHaveBeenCalledExactlyOnceWith(
    'LCU',
    expect.stringContaining(
      'found=9 unreadable=1 valid=1 invalid=shape:2,process:1,pid:1,port:1,empty-auth:1,protocol:1 rejected=0 result=found'
    )
  )
  const message = mocks.log.mock.calls[0][1] as string
  expect(sanitizeDiagnosticText(message)).toBe(message)
  expect(JSON.stringify(mocks.log.mock.calls)).not.toMatch(
    /PRIVATE|2999|456|RiotClient|LeagueClient|lockfile/i
  )
  expect(mocks.exec).not.toHaveBeenCalled()
})

it('logs only bounded discovery states and counts, never lockfile paths, tokens or errors', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(100_000)
  const privateInstall = win32.join('I:\\PRIVATE-USER', 'Custom League')
  const lockfile = win32.join(privateInstall, 'lockfile')
  const unreadable = candidates[0]
  mocks.info.mockReturnValue({
    pid: 456,
    exePath: win32.join(privateInstall, 'LeagueClientUx.exe')
  })
  mocks.exists.mockImplementation((path) => path === lockfile || path === unreadable)
  mocks.read.mockImplementation(async (path) => {
    if (path === unreadable) throw new Error('PRIVATE-ERROR')
    return 'LeagueClient:456:2999:PRIVATE-TOKEN:https'
  })
  await detectLcuCredentials()
  expect(mocks.log).toHaveBeenCalledExactlyOnceWith(
    'LCU',
    expect.stringMatching(
      /^ChampSelect discovery window=found exePath=available candidates=\d+ found=2 unreadable=1 valid=1 invalid=none rejected=0 result=found clientProcess=league-client shapeFields=none shapeProcess=none source=process-dir:1,drive-fallback:1$/
    )
  )
  invalidateLcuCredentials()
  await detectLcuCredentials()
  expect(mocks.log).toHaveBeenLastCalledWith(
    'LCU',
    expect.stringContaining('valid=1 invalid=none rejected=1 result=none')
  )
  const count = mocks.log.mock.calls.length
  await detectLcuCredentials()
  expect(mocks.log).toHaveBeenCalledTimes(count)
  await vi.advanceTimersByTimeAsync(1_000)
  mocks.info.mockReturnValue(null)
  mocks.exists.mockReturnValue(false)
  await detectLcuCredentials()
  expect(mocks.log).toHaveBeenLastCalledWith(
    'LCU',
    expect.stringContaining('window=missing exePath=unavailable')
  )
  const missingCount = mocks.log.mock.calls.length
  await vi.advanceTimersByTimeAsync(899_999)
  await detectLcuCredentials()
  expect(mocks.log).toHaveBeenCalledTimes(missingCount)
  await vi.advanceTimersByTimeAsync(1)
  await detectLcuCredentials()
  expect(mocks.log).toHaveBeenCalledTimes(missingCount + 1)
  expect(JSON.stringify(mocks.log.mock.calls)).not.toMatch(/PRIVATE|2999|456|LeagueClientUx\.exe/)
})

it('uses the lockfile fallback when client window enumeration temporarily fails', async () => {
  const lockfile = candidates[0]
  mocks.info.mockReturnValue({ pid: 123, exePath: '' })
  mocks.exists.mockImplementation((path) => path === lockfile)
  mocks.read.mockResolvedValue('LeagueClient:123:2999:first-token:https')
  expect(await detectLcuCredentials()).toEqual({ port: '2999', token: 'first-token' })
  mocks.info.mockReturnValue(null)
  expect(await detectLcuCredentials()).toEqual({ port: '2999', token: 'first-token' })
  mocks.info.mockReturnValue({ pid: 123, exePath: '' })
  mocks.read.mockRejectedValue(new Error('access denied'))
  expect(await detectLcuCredentials()).toBeNull()
  mocks.read.mockResolvedValue('LeagueClient:123:3000:restarted-token:https')
  expect(await detectLcuCredentials()).toEqual({ port: '3000', token: 'restarted-token' })
  expect(mocks.exec).not.toHaveBeenCalled()
})

it('returns null outside Windows without reading files or starting a process', async () => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
  expect(await detectLcuCredentials()).toBeNull()
  expect(mocks.info).not.toHaveBeenCalled()
  expect(mocks.read).not.toHaveBeenCalled()
  expect(mocks.exec).not.toHaveBeenCalled()
})
