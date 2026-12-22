import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { userInfo } from 'node:os'
import { win32 } from 'node:path'
import { promisify } from 'node:util'
import { app } from 'electron'
import { logDiag } from '../logger/diagLogger'

const run = promisify(execFile)
const TASK_NAME_PREFIX = 'HexBuddyAutoStart'
const SAFE_TASK_NAME = /^HexBuddyAutoStart-[a-f0-9]{12}$/
const MISSING_TASK_PATTERN =
  /cannot find the (?:file|path)|does not exist|找不到指定的(?:文件|路径)|不存在/i
const TASK_OPTIONS = { windowsHide: true, timeout: 5000, encoding: 'buffer' as const }

function safeOsUsername(): string {
  try {
    return userInfo().username.trim()
  } catch {
    return ''
  }
}

export function resolveWindowsStartupAccountKey(
  env: NodeJS.ProcessEnv = process.env,
  fallbackUsername?: string
): string {
  const user = (env.USERNAME || fallbackUsername || safeOsUsername()).trim()
  const domain = (env.USERDOMAIN || '').trim()
  if (user) return (domain ? `${domain}\\${user}` : user).toLowerCase()
  const profile = (env.USERPROFILE || '').trim()
  if (profile) return win32.normalize(profile).toLowerCase()
  return 'default'
}

export function getWindowsStartupTaskName(accountKey = resolveWindowsStartupAccountKey()): string {
  const digest = createHash('sha256')
    .update(accountKey.trim().toLowerCase())
    .digest('hex')
    .slice(0, 12)
  return `${TASK_NAME_PREFIX}-${digest}`
}

export function buildWindowsStartupTaskArgs(
  enabled: boolean,
  exePath: string,
  taskName = getWindowsStartupTaskName()
): string[] {
  if (!SAFE_TASK_NAME.test(taskName)) {
    throw new Error('Invalid Windows startup task name')
  }
  if (!enabled) return ['/Delete', '/F', '/TN', taskName]
  const executable = win32.normalize(exePath)
  if (
    !win32.isAbsolute(executable) ||
    /["\r\n]/.test(executable) ||
    win32.extname(executable).toLowerCase() !== '.exe'
  ) {
    throw new Error('Invalid Windows startup executable')
  }
  return [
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
  ]
}

function decodeTaskOutput(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (!Buffer.isBuffer(value)) return []
  const decoded: string[] = []
  for (const encoding of ['utf-8', 'gb18030']) {
    try {
      decoded.push(new TextDecoder(encoding, { fatal: true }).decode(value))
    } catch {
      /* Try the other Windows output encoding. */
    }
  }
  return decoded
}

function isTaskNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const record = err as { message?: unknown; stderr?: unknown; stdout?: unknown }
  const combined = [record.message, record.stderr, record.stdout]
    .flatMap(decodeTaskOutput)
    .join('\n')
  return MISSING_TASK_PATTERN.test(combined)
}

function disableLegacyRegistryLoginItem(): void {
  try {
    app.setLoginItemSettings({ openAtLogin: false })
  } catch {
    // ignore on unsupported or mocked login item environments
  }
}

/** Also runs at boot when enabled to migrate legacy registry startup and repair moved portable paths. */
export async function updateWindowsStartupTask(enabled: boolean): Promise<boolean> {
  if (process.platform !== 'win32' || !app.isPackaged) return true
  const accountKey = resolveWindowsStartupAccountKey()
  const taskName = getWindowsStartupTaskName(accountKey)
  try {
    const executable = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath
    await run(
      'schtasks.exe',
      buildWindowsStartupTaskArgs(enabled, executable, taskName),
      TASK_OPTIONS
    )
  } catch (err) {
    if (!enabled && isTaskNotFoundError(err)) {
      logDiag('STARTUP', `Scheduled logon task already absent (${taskName})`)
    } else {
      logDiag(
        'STARTUP',
        `Could not update logon task (enabled=${enabled}, task=${taskName}); retry from startup settings`
      )
      return false
    }
  }
  disableLegacyRegistryLoginItem()
  logDiag('STARTUP', `Scheduled logon task enabled=${enabled} (${taskName})`)
  return true
}
