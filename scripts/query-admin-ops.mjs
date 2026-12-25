import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const DEFAULT_BASE_URL = 'https://hex.vectio.cc'
const DEFAULT_SSH_HOST = 'root@23.94.70.75'
const DEFAULT_REMOTE_TOKEN_FILE = '/var/lib/hexbuddy-cn-stats/admin-read-token.txt'

export function parseOpsArgs(argv) {
  const [command, ...rest] = argv
  const flags = {}
  const positionals = []
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]
    if (arg.startsWith('--')) {
      const key = arg.slice(2)
      const next = rest[i + 1]
      if (!next || next.startsWith('--')) {
        flags[key] = 'true'
      } else {
        flags[key] = next
        i++
      }
    } else {
      positionals.push(arg)
    }
  }
  return { command: command ?? 'help', flags, positionals }
}

export function buildOpsApiPath(command, flags, positionals) {
  const params = new URLSearchParams()
  switch (command) {
    case 'overview':
      if (flags.days) params.set('days', flags.days)
      return `/api/v1/admin/overview${params.size ? `?${params.toString()}` : ''}`
    case 'diagnostics':
      if (flags.status) params.set('status', flags.status)
      if (flags.category) params.set('category', flags.category)
      if (flags.version) params.set('version', flags.version)
      if (flags.search) params.set('search', flags.search)
      if (flags.limit) params.set('limit', flags.limit)
      return `/api/v1/admin/diagnostics${params.size ? `?${params.toString()}` : ''}`
    case 'detail': {
      const groupKey = positionals[0] || flags.groupKey
      if (!groupKey) throw new Error('Missing <groupKey>. Usage: pnpm ops:query detail <groupKey>')
      params.set('groupKey', groupKey)
      return `/api/v1/admin/diagnostics/detail?${params.toString()}`
    }
    case 'telemetry':
      if (flags.days) params.set('days', flags.days)
      return `/api/v1/admin/telemetry${params.size ? `?${params.toString()}` : ''}`
    case 'cn-stats':
      if (flags.patch) params.set('patch', flags.patch)
      if (flags.hero) params.set('hero', flags.hero)
      return `/api/v1/admin/cn-stats${params.size ? `?${params.toString()}` : ''}`
    case 'cn-hero': {
      const heroId = positionals[0] || flags.heroId
      if (!heroId) throw new Error('Missing <heroId>. Usage: pnpm ops:query cn-hero <heroId>')
      params.set('heroId', heroId)
      if (flags.patch) params.set('patch', flags.patch)
      return `/api/v1/admin/cn-stats/hero?${params.toString()}`
    }
    default:
      return null
  }
}

export function extractTokenFromText(raw) {
  return (
    String(raw)
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line && !line.startsWith('#')) ?? null
  )
}

export function resolveLocalTokenFile(home = homedir(), pathApi = { join }) {
  return pathApi.join(home, '.hexbuddy-admin-read-token')
}

function resolveReadOnlyToken(flags) {
  if (flags.token?.trim()) return flags.token.trim()
  if (process.env.HEXBUDDY_ADMIN_READ_TOKEN?.trim()) {
    return process.env.HEXBUDDY_ADMIN_READ_TOKEN.trim()
  }
  const tokenFile = flags['token-file'] || resolveLocalTokenFile()
  if (existsSync(tokenFile)) {
    const existing = extractTokenFromText(readFileSync(tokenFile, 'utf8'))
    if (existing) return existing
  }
  const sshKey = process.env.HEXBUDDY_OPS_SSH_KEY || join(homedir(), '.ssh', 'mik-myp-GitHub')
  const sshHost = process.env.HEXBUDDY_OPS_SSH_HOST || DEFAULT_SSH_HOST
  const remotePath = process.env.HEXBUDDY_OPS_REMOTE_TOKEN || DEFAULT_REMOTE_TOKEN_FILE
  if (existsSync(sshKey)) {
    try {
      const output = execFileSync(
        'ssh',
        [
          '-i',
          sshKey,
          '-o',
          'BatchMode=yes',
          '-o',
          'ConnectTimeout=8',
          sshHost,
          `cat ${remotePath}`
        ],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
      )
      const fetched = extractTokenFromText(output)
      if (fetched) {
        try {
          writeFileSync(tokenFile, `${fetched}\n`, { encoding: 'utf8', mode: 0o600 })
        } catch {}
        return fetched
      }
    } catch {}
  }
  return null
}

function printHelp() {
  console.log(
    [
      'HexBuddy Read-Only Ops Query CLI (safe for maintainers & AI agents)',
      '',
      'Usage:',
      '  pnpm ops:query overview [--days 14]',
      '  pnpm ops:query diagnostics [--status open|resolved|ignored|all] [--category ...] [--version ...] [--search ...] [--limit 30]',
      '  pnpm ops:query detail <groupKey>',
      '  pnpm ops:query telemetry [--days 14]',
      '  pnpm ops:query cn-stats [--patch 16.24]',
      '  pnpm ops:query cn-hero <heroId> [--patch 16.24]',
      '',
      'Options / Env:',
      '  --base <url>         API origin (default: HEXBUDDY_ADMIN_API_BASE or https://hex.vectio.cc)',
      '  --token <token>      Read-only Bearer token (or env HEXBUDDY_ADMIN_READ_TOKEN / ~/.hexbuddy-admin-read-token)',
      '  --token-file <path>  Read token from a local file (e.g. /tmp/hexbuddy-local/admin-read-token.txt)'
    ].join('\n')
  )
}

async function main() {
  const { command, flags, positionals } = parseOpsArgs(process.argv.slice(2))
  if (command === 'help' || flags.help === 'true') {
    printHelp()
    return
  }
  const apiPath = buildOpsApiPath(command, flags, positionals)
  if (!apiPath) {
    console.error(`Unknown command: ${command}`)
    printHelp()
    process.exitCode = 1
    return
  }
  const baseUrl = (flags.base || process.env.HEXBUDDY_ADMIN_API_BASE || DEFAULT_BASE_URL).replace(
    /\/+$/,
    ''
  )
  const token = resolveReadOnlyToken(flags)
  if (!token) {
    console.error(
      'Unable to locate read-only admin token. Pass --token-file, set HEXBUDDY_ADMIN_READ_TOKEN, or ensure SSH access to the stats server.'
    )
    process.exitCode = 1
    return
  }
  const response = await fetch(`${baseUrl}${apiPath}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json'
    }
  })
  const text = await response.text()
  if (!response.ok) {
    console.error(`HTTP ${response.status}: ${text}`)
    process.exitCode = 1
    return
  }
  try {
    console.log(JSON.stringify(JSON.parse(text), null, 2))
  } catch {
    console.log(text)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
