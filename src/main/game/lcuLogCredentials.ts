import { open, readdir, stat } from 'node:fs/promises'
import { win32 } from 'node:path'
import type { LcuCredentials } from './lcuCredentials'
import type { LeagueClientProcessInfo } from './windowTracker'

const LOG_HEAD_BYTES = 64 * 1024
const ARGUMENT_BLOCK_CHARACTERS = 16 * 1024
const MAX_LOG_FILES_PER_DIRECTORY = 8

interface ClientLogCandidate {
  path: string
  logUxPid: number
  backendPids: Set<number>
  mtime: number
}

interface LogDiscoveryResult {
  credentials: LcuCredentials | null
  diagnostic: string
}

type LogParseResult = { credentials: LcuCredentials; backendPid: number | null } | null

function parseClientLog(content: string): LogParseResult {
  const text = content.replace(/\0/g, '')
  const marker = /(?:^|\r?\n)[^\r\n]{0,200}\bCommand line arguments:[ \t]*/i.exec(text)
  if (!marker) return null
  const start = marker.index + marker[0].length
  const lines = text.slice(start, start + ARGUMENT_BLOCK_CHARACTERS).split(/\r?\n/)
  const argumentLines: string[] = []
  for (const [index, line] of lines.entries()) {
    if (index === 0 && line.trim()) return null
    if (index > 0 && line.trim() && !/^\s*["']?--/.test(line)) break
    argumentLines.push(line)
  }
  const args = new Map<string, string>()
  for (const line of argumentLines) {
    for (const argument of line.trim().split(/\s+/)) {
      const normalized = argument.replace(/^["']|["']$/g, '')
      const separator = normalized.indexOf('=')
      if (separator < 0) continue
      const name = normalized.slice(2, separator)
      if (!['app-port', 'remoting-auth-token', 'app-pid'].includes(name)) continue
      if (!normalized.startsWith('--') || args.has(name)) return null
      args.set(name, normalized.slice(separator + 1))
    }
  }
  const port = args.get('app-port') ?? ''
  const token = args.get('remoting-auth-token') ?? ''
  const backendPid = args.get('app-pid')
  if (!/^\d{1,5}$/.test(port) || Number(port) <= 0 || Number(port) > 65535 ||
      !/^[a-z\d_+/=-]{1,256}$/i.test(token)) return null
  if (backendPid !== undefined && (!/^\d+$/.test(backendPid) ||
      !Number.isSafeInteger(Number(backendPid)) || Number(backendPid) <= 0)) return null
  return { credentials: { port, token }, backendPid: backendPid === undefined ? null : Number(backendPid) }
}

async function readLogHead(path: string): Promise<string> {
  const file = await open(path, 'r')
  try {
    const buffer = Buffer.alloc(LOG_HEAD_BYTES)
    let length = 0
    while (length < buffer.length) {
      const { bytesRead } = await file.read(buffer, length, buffer.length - length, length)
      if (bytesRead === 0) break
      length += bytesRead
    }
    return buffer.subarray(0, length).toString('utf8')
  } finally {
    await file.close()
  }
}

export async function discoverLcuLogCredentials(
  processes: LeagueClientProcessInfo[],
  rejectedKeys: ReadonlySet<string>
): Promise<LogDiscoveryResult> {
  const uxProcesses = processes.filter(process => win32.basename(process.exePath).toLowerCase() === 'leagueclientux.exe')
  if (uxProcesses.length === 0) return { credentials: null, diagnostic: '' }
  const directories = new Map<string, { path: string; processes: Map<number, Set<number>>; uxPids: Set<number> }>()
  for (const process of uxProcesses) {
    const folder = win32.dirname(process.exePath)
    const backendPids = new Set(processes.filter(candidate =>
      win32.basename(candidate.exePath).toLowerCase() === 'leagueclient.exe' &&
      win32.dirname(candidate.exePath).toLowerCase() === folder.toLowerCase()).map(candidate => candidate.pid))
    for (const path of [folder, win32.join(folder, 'Logs', 'LeagueClient Logs'),
      win32.join(folder, 'Game', 'Logs', 'LeagueClient Logs'),
      win32.join(folder, '..', 'Game', 'Logs', 'LeagueClient Logs'),
      win32.join(folder, '..', 'Logs', 'LeagueClient Logs')]) {
      const key = path.toLowerCase()
      const directory = directories.get(key) ?? { path, processes: new Map<number, Set<number>>(), uxPids: new Set<number>() }
      directory.processes.set(process.pid, backendPids)
      directory.uxPids.add(process.pid)
      directories.set(key, directory)
    }
  }
  const readableDirectoryKeys = new Set<string>()
  let unreadable = 0
  let invalid = 0
  let stale = 0
  let rejected = 0
  const candidates = (await Promise.all([...directories.values()].map(async directory => {
    const entries = await readdir(directory.path, { withFileTypes: true }).catch(() => null)
    if (!entries) return []
    readableDirectoryKeys.add(directory.path.toLowerCase())
    const activeLogs = entries.flatMap(entry => {
      if (!entry.isFile() || !/^[a-z\d_.-]{1,180}_LeagueClientUx\.log$/i.test(entry.name)) return []
      const identifiers = /_(\d+)_(\d+)_LeagueClientUx\.log$/i.exec(entry.name) ??
        /_(\d+)_LeagueClientUx\.log$/i.exec(entry.name)
      const logUxPid = identifiers?.slice(1).map(Number).find(pid => directory.uxPids.has(pid))
      const backendPids = logUxPid === undefined ? undefined : directory.processes.get(logUxPid)
      if (!backendPids || logUxPid === undefined) return []
      return [{ path: win32.join(directory.path, entry.name), logUxPid, backendPids }]
    }).sort((first, second) => second.path.localeCompare(first.path)).slice(0, MAX_LOG_FILES_PER_DIRECTORY)
    return Promise.all(activeLogs.map(async candidate => {
      const metadata = await stat(candidate.path).catch(() => null)
      if (!metadata) unreadable++
      return metadata ? { ...candidate, mtime: metadata.mtimeMs } : null
    }))
  }))).flat().filter((candidate): candidate is ClientLogCandidate => candidate !== null)
  candidates.sort((first, second) => second.mtime - first.mtime || second.path.localeCompare(first.path))
  let credentials: LcuCredentials | null = null
  for (const candidate of candidates) {
    const content = await readLogHead(candidate.path).catch(() => null)
    if (content === null) { unreadable++; continue }
    const parsed = parseClientLog(content)
    if (!parsed) { invalid++; continue }
    if (candidate.backendPids.size > 0 &&
        (parsed.backendPid === null || !candidate.backendPids.has(parsed.backendPid))) { stale++; continue }
    if (rejectedKeys.has(`${parsed.credentials.port}:${parsed.credentials.token}`)) { rejected++; continue }
    credentials = parsed.credentials
    break
  }
  return {
    credentials,
    diagnostic: `logFallback=${credentials ? 'found' : 'unavailable'} logDirs=${readableDirectoryKeys.size} ` +
      `logFiles=${candidates.length} logUnreadable=${unreadable} logInvalid=${invalid} logStale=${stale} logRejected=${rejected}`
  }
}
