import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { userInfo } from 'node:os'
import { win32 } from 'node:path'
import { promisify } from 'node:util'
import { app } from 'electron'
import { logDiag } from '../logger/diagLogger'

const run = promisify(execFile)
const TASK_NAME_PREFIX = 'HexBuddyAutoStart'
const SAFE_TASK_NAME = /^HexBuddyAutoStart(?:-[a-f0-9]{12})?$/
const MISSING_TASK_PATTERN = /cannot find the (?:file|path)|does not exist|找不到指定的(?:文件|路径)|不存在/i
const WINDOWS_SID_PATTERN = /^s-\d(?:-\d+)+$/i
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
  const digest = createHash('sha256').update(accountKey.trim().toLowerCase()).digest('hex').slice(0, 12)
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
  if (!win32.isAbsolute(executable) || /["\r\n]/.test(executable) || win32.extname(executable).toLowerCase() !== '.exe') {
    throw new Error('Invalid Windows startup executable')
  }
  return ['/Create', '/F', '/SC', 'ONLOGON', '/RL', 'HIGHEST', '/TN', taskName, '/TR', `"${executable}" --hidden`]
}

function decodeTaskOutput(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (!Buffer.isBuffer(value)) return []
  // /XML can be UTF-16LE; errors on CP936 Windows are GBK rather than UTF-8.
  if ((value[0] === 0xff && value[1] === 0xfe) || value[1] === 0) return [value.toString('utf16le')]
  const decoded: string[] = []
  for (const encoding of ['utf-8', 'gb18030']) {
    try { decoded.push(new TextDecoder(encoding, { fatal: true }).decode(value)) }
    catch { /* Try the other Windows output encoding. */ }
  }
  return decoded
}

function isTaskNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const record = err as { message?: unknown; stderr?: unknown; stdout?: unknown }
  const combined = [record.message, record.stderr, record.stdout].flatMap(decodeTaskOutput).join('\n')
  return MISSING_TASK_PATTERN.test(combined)
}

function decodeXmlText(text: string): string | null {
  if (/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);)/i.test(text)) return null
  const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
  let valid = true
  const decoded = text.replace(/&([^;]*);/g, (_, entity: string) => {
    if (Object.hasOwn(entities, entity)) return entities[entity]
    const code = /^#x[\da-f]+$/i.test(entity) ? parseInt(entity.slice(2), 16)
      : /^#\d+$/.test(entity) ? Number(entity.slice(1)) : NaN
    if (Number.isInteger(code) && code > 0 && code <= 0x10ffff) return String.fromCodePoint(code)
    valid = false
    return ''
  })
  return valid ? decoded.trim().toLowerCase() : null
}

/** Conservative, non-expanding XML reader: malformed, duplicate or conflicting owners never authorize deletion. */
export function isLegacyWindowsStartupTaskOwnedByAccount(xml: string, accountKey: string, currentUserSid?: string): boolean {
  const account = accountKey.trim().toLowerCase()
  const parts = account.split('\\')
  if (!account || account === 'default' || parts.length > 2 || parts.some(part => !part || /[:/]/.test(part))) return false
  const sid = currentUserSid?.trim().toLowerCase()
  const verifiedSid = sid && WINDOWS_SID_PATTERN.test(sid) ? sid : undefined
  const content = xml.replace(/^\ufeff/, '').replace(/<!--[^]*?-->/g, '')
    .replace(/^\s*<\?xml\s[^]*?\?>/, '').trim()
  if (/<[!?]/.test(content)) return false
  const tokens = content.match(/<[^>]*>|[^<]+/g) ?? []
  if (tokens.join('') !== content) return false
  const stack: string[] = []
  const owners = new Map<string, string>()
  let rootSeen = false
  const localName = (tag: string): string => tag.split(':').at(-1) ?? ''
  for (const token of tokens) {
    if (!token.startsWith('<')) {
      const tag = localName(stack.at(-1) ?? '')
      if (owners.has(tag)) owners.set(tag, owners.get(tag)! + token)
      else if (stack.length === 0 && token.trim()) return false
      continue
    }
    const closing = /^<\/([\w:.-]+)\s*>$/.exec(token)
    if (closing) {
      if (stack.pop() !== closing[1]) return false
      continue
    }
    const opening = /^<([a-z_][\w:.-]*)(?:\s+[a-z_][\w:.-]*\s*=\s*(?:"[^"<]*"|'[^'<]*'))*\s*\/?>$/i.exec(token)
    if (!opening || owners.has(localName(stack.at(-1) ?? ''))) return false
    const tag = localName(opening[1])
    if (stack.length === 0) {
      if (rootSeen || tag !== 'Task') return false
      rootSeen = true
    }
    if (tag === 'UserId' || tag === 'Author') {
      const parent = stack.map(localName).join('.')
      if (owners.has(tag) || parent !== (tag === 'UserId' ? 'Task.Principals.Principal' : 'Task.RegistrationInfo')) return false
      owners.set(tag, '')
    }
    if (!token.endsWith('/>')) stack.push(opening[1])
  }
  if (!rootSeen || stack.length || owners.size === 0) return false
  return [...owners.values()].every(value => {
    const owner = decodeXmlText(value)
    if (!owner) return false
    if (WINDOWS_SID_PATTERN.test(owner)) return owner === verifiedSid
    return owner === account || !owner.includes('\\') && owner === parts.at(-1)
  })
}

function hasSidUserId(xml: string): boolean {
  const userIds = xml.replace(/<!--[^]*?-->/g, '')
    .matchAll(/<((?:[\w.-]+:)?UserId)(?:\s[^<>]*)?>([^<]*)<\/\1\s*>/g)
  return [...userIds].some(match => WINDOWS_SID_PATTERN.test(decodeXmlText(match[2]) ?? ''))
}

function parseWhoamiUserSid(output: unknown): string | undefined {
  for (const text of decodeTaskOutput(output)) {
    const row = /^(?:"(?:[^"\r\n]|"")+"|[^",\r\n]+)[ \t]*,[ \t]*(?:"([^"\r\n]*)"|([^",\r\n]*))$/.exec(text.replace(/^\ufeff/, '').trim())
    const sid = (row?.[1] ?? row?.[2])?.trim()
    if (sid && WINDOWS_SID_PATTERN.test(sid)) return sid
  }
  return undefined
}

async function cleanOwnedLegacyTask(accountKey: string): Promise<boolean> {
  let output: unknown
  try {
    const { stdout } = await run('schtasks.exe', ['/Query', '/TN', TASK_NAME_PREFIX, '/XML'], TASK_OPTIONS)
    output = stdout
  } catch (err) {
    if (!isTaskNotFoundError(err)) logDiag('STARTUP', 'Legacy logon task ownership unavailable; leaving unverified tasks untouched')
    return true
  }
  const xmls = decodeTaskOutput(output)
  if (!xmls.some(xml => isLegacyWindowsStartupTaskOwnedByAccount(xml, accountKey))) {
    if (!xmls.some(hasSidUserId)) return true
    let currentUserSid: string | undefined
    try {
      const { stdout } = await run('whoami.exe', ['/user', '/fo', 'csv', '/nh'], TASK_OPTIONS)
      currentUserSid = parseWhoamiUserSid(stdout)
    } catch {
      logDiag('STARTUP', 'Current Windows user SID unavailable; leaving unverified legacy tasks untouched')
    }
    if (!xmls.some(xml => isLegacyWindowsStartupTaskOwnedByAccount(xml, accountKey, currentUserSid))) return true
  }
  try {
    await run('schtasks.exe', buildWindowsStartupTaskArgs(false, '', TASK_NAME_PREFIX), TASK_OPTIONS)
    logDiag('STARTUP', 'Removed the verified current-account legacy logon task')
    return true
  } catch (err) {
    if (isTaskNotFoundError(err)) return true
    logDiag('STARTUP', 'Could not remove the verified current-account legacy logon task; retry from startup settings')
    return false
  }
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
    await run('schtasks.exe', buildWindowsStartupTaskArgs(enabled, executable, taskName), TASK_OPTIONS)
  } catch (err) {
    if (!enabled && isTaskNotFoundError(err)) {
      logDiag('STARTUP', `Scheduled logon task already absent (${taskName})`)
    } else {
      logDiag('STARTUP', `Could not update logon task (enabled=${enabled}, task=${taskName}); retry from startup settings`)
      return false
    }
  }
  const legacyCleaned = await cleanOwnedLegacyTask(accountKey)
  if (!enabled && !legacyCleaned) return false
  disableLegacyRegistryLoginItem()
  logDiag('STARTUP', `Scheduled logon task enabled=${enabled} (${taskName})`)
  return true
}
