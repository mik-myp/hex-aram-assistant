import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const DEFAULT_SSH_HOST = 'root@23.94.70.75'
const DEFAULT_REMOTE_BACKUP_DIR = '/var/backups/hexbuddy-cn-stats'
const DEFAULT_LOCAL_KEEP = 14

export function parseBackupArgs(argv) {
  const flags = { fresh: false, keep: DEFAULT_LOCAL_KEEP }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--fresh') flags.fresh = true
    else if (arg === '--help' || arg === '-h') flags.help = true
    else if (arg === '--out' && argv[i + 1]) {
      flags.out = argv[++i]
    } else if (arg === '--keep' && argv[i + 1]) {
      const parsed = Number(argv[++i])
      if (Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= 90) {
        flags.keep = parsed
      }
    }
  }
  return flags
}

export function resolveLocalBackupDir(overrideDir, home = homedir(), pathApi = { join, resolve }) {
  if (overrideDir?.trim()) return pathApi.resolve(overrideDir.trim())
  return pathApi.join(home, '.hexbuddy-backups')
}

export function parseSha256Line(raw) {
  const match = /^([a-f0-9]{64})\s+\*?(.+)$/i.exec(String(raw).trim())
  if (!match) return null
  return { sha256: match[1].toLowerCase(), fileName: match[2].trim() }
}

export function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex')
}

function pruneLocalBackups(dir, keepCount) {
  const files = readdirSync(dir)
    .filter((name) => /^matches-\d{4}-\d{2}-\d{2}\.db\.gz$/.test(name))
    .sort()
    .reverse()
  for (const stale of files.slice(keepCount)) {
    for (const candidate of [join(dir, stale), join(dir, `${stale}.sha256`)]) {
      if (existsSync(candidate)) unlinkSync(candidate)
    }
  }
}

function main() {
  const flags = parseBackupArgs(process.argv.slice(2))
  if (flags.help) {
    console.log(
      [
        'HexBuddy Off-Site SQLite Backup Puller',
        '',
        'Usage:',
        '  pnpm ops:backup [--fresh] [--out <dir>] [--keep 14]',
        '',
        'Options:',
        '  --fresh       Trigger an immediate hot backup on the server before downloading',
        '  --out <dir>   Local backup directory (default: ~/.hexbuddy-backups)',
        '  --keep <n>    Number of local compressed snapshots to retain (default: 14)'
      ].join('\n')
    )
    return
  }

  const sshKey = process.env.HEXBUDDY_OPS_SSH_KEY || join(homedir(), '.ssh', 'mik-myp-GitHub')
  const sshHost = process.env.HEXBUDDY_OPS_SSH_HOST || DEFAULT_SSH_HOST
  const remoteDir = process.env.HEXBUDDY_OPS_BACKUP_DIR || DEFAULT_REMOTE_BACKUP_DIR
  const sshArgs = ['-i', sshKey, '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10']

  if (!existsSync(sshKey)) {
    throw new Error(`SSH key not found: ${sshKey}`)
  }

  if (flags.fresh) {
    console.log('[ops:backup] Running immediate online hot backup on server...')
    execFileSync('ssh', [...sshArgs, sshHost, '/opt/hexbuddy-cn-stats/backup.sh'], {
      stdio: 'inherit'
    })
  }

  const latestName = execFileSync(
    'ssh',
    [
      ...sshArgs,
      sshHost,
      `ls -1 ${remoteDir}/matches-*.db.gz 2>/dev/null | sort | tail -n 1 | xargs -r basename`
    ],
    { encoding: 'utf8' }
  ).trim()

  if (!latestName || !/^matches-\d{4}-\d{2}-\d{2}\.db\.gz$/.test(latestName)) {
    throw new Error(`No compressed backup found in ${remoteDir}. Try running with --fresh.`)
  }

  const localDir = resolveLocalBackupDir(flags.out)
  mkdirSync(localDir, { recursive: true, mode: 0o700 })
  const localGz = join(localDir, latestName)
  const localSha = `${localGz}.sha256`

  execFileSync('scp', [...sshArgs, `${sshHost}:${remoteDir}/${latestName}`, localGz], {
    stdio: 'inherit'
  })
  execFileSync('scp', [...sshArgs, `${sshHost}:${remoteDir}/${latestName}.sha256`, localSha], {
    stdio: 'inherit'
  })

  const expected = parseSha256Line(readFileSync(localSha, 'utf8'))
  const actual = sha256File(localGz)
  if (!expected || expected.sha256 !== actual) {
    throw new Error(
      `SHA-256 verification failed for ${latestName} (expected=${expected?.sha256 ?? 'missing'}, actual=${actual})`
    )
  }

  pruneLocalBackups(localDir, flags.keep)
  const sizeMb = (statSync(localGz).size / (1024 * 1024)).toFixed(2)
  console.log(
    `[ops:backup] Verified off-site backup saved: ${localGz} (${sizeMb} MB, sha256=${actual.slice(0, 12)})`
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main()
  } catch (error) {
    console.error(`[ops:backup] ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  }
}
