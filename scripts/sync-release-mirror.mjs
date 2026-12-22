import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import * as fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { releaseChannelConfig, verifyReleaseVersion } from './verify-release-version.mjs'

const HASH = /^[a-f\d]{64}$/i
const safeHost = (value) => /^[A-Za-z0-9.-]+$/.test(value)
const safeUser = (value) => /^[A-Za-z_][A-Za-z0-9_-]*$/.test(value)
const safeDeployPath = (value) =>
  /^\/(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]*$/.test(value) && !value.split('/').includes('..')
const REQUIRED_SECRETS = [
  'MIRROR_SSH_HOST',
  'MIRROR_SSH_USER',
  'MIRROR_SSH_KEY',
  'MIRROR_SSH_KNOWN_HOSTS',
  'MIRROR_DEPLOY_PATH'
]

export function getMissingMirrorSecrets(env) {
  return REQUIRED_SECRETS.filter((name) => !env[name])
}

export function normalizePrivateKey(key) {
  const normalized = key.replace(/\r\n/g, '\n')
  return normalized.endsWith('\n') ? normalized : normalized + '\n'
}

export function validateDeployTargetEnv({
  host,
  user,
  deployPath,
  runId,
  prefix = 'MIRROR',
  requireNormalizedPath = false
}) {
  const cleanHost = typeof host === 'string' ? host.trim() : ''
  const cleanUser = typeof user === 'string' ? user.trim() : ''
  const cleanPath = typeof deployPath === 'string' ? deployPath.trim() : ''
  const cleanRunId = typeof runId === 'string' ? runId.trim() : ''

  if (!safeHost(cleanHost)) {
    const hint = cleanHost.includes('://')
      ? 'must not include URL scheme'
      : cleanHost.includes('@')
        ? 'must not include user@ prefix'
        : cleanHost.includes(':')
          ? 'must not include port'
          : /\s/.test(cleanHost)
            ? 'must not contain whitespace'
            : 'must be a bare hostname or IPv4'
    throw new Error(`Invalid ${prefix}_SSH_HOST (${hint})`)
  }
  if (!safeUser(cleanUser)) {
    const hint = /\s/.test(cleanUser)
      ? 'must not contain whitespace'
      : 'must be a valid POSIX username'
    throw new Error(`Invalid ${prefix}_SSH_USER (${hint})`)
  }
  const normalizedValid =
    /^\/(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+$/.test(cleanPath) &&
    path.posix.normalize(cleanPath) === cleanPath &&
    cleanPath !== '/' &&
    !cleanPath.split('/').some((part) => part === '.' || part === '..')
  if (!(requireNormalizedPath ? normalizedValid : safeDeployPath(cleanPath))) {
    const hint = !cleanPath.startsWith('/')
      ? 'must start with /'
      : cleanPath.endsWith('/') && cleanPath.length > 1
        ? 'must not end with /'
        : /\s/.test(cleanPath)
          ? 'must not contain whitespace'
          : cleanPath.includes('\\')
            ? 'must use POSIX / separators'
            : 'must be a normalized absolute POSIX path'
    throw new Error(`Invalid ${prefix}_DEPLOY_PATH (${hint})`)
  }
  if (!/^\d+$/.test(cleanRunId)) {
    throw new Error('Invalid GITHUB_RUN_ID (must be digits)')
  }
  return { host: cleanHost, user: cleanUser, deployPath: cleanPath, runId: cleanRunId }
}

export function resolveMirrorSshTools({
  platform = process.platform,
  env = process.env,
  pathApi = platform === 'win32' ? path.win32 : path,
  exists = existsSync
} = {}) {
  if (platform !== 'win32') return { ssh: env.SSH_BIN || 'ssh', scp: env.SCP_BIN || 'scp' }
  if (env.SSH_BIN) {
    const ssh = pathApi.normalize(env.SSH_BIN)
    const scp = env.SCP_BIN
      ? pathApi.normalize(env.SCP_BIN)
      : pathApi.join(pathApi.dirname(ssh), 'scp.exe')
    if (!exists(ssh) || !exists(scp))
      throw new Error('SSH_BIN and its sibling scp.exe (or SCP_BIN) must exist')
    return { ssh, scp }
  }
  const pathKey = Object.keys(env).find((key) => key.toLowerCase() === 'path')
  const directories = (env[pathKey] || '')
    .split(pathApi.delimiter)
    .filter(Boolean)
    .map((directory) => directory.replace(/^"|"$/g, ''))
  const candidates = []
  for (const directory of directories) {
    if (
      pathApi.basename(directory).toLowerCase() === 'bin' &&
      pathApi.basename(pathApi.dirname(directory)).toLowerCase() === 'usr'
    )
      candidates.push(directory)
    if (exists(pathApi.join(directory, 'git.exe'))) {
      candidates.push(
        pathApi.resolve(directory, '..', 'usr', 'bin'),
        pathApi.resolve(directory, '..', '..', 'usr', 'bin')
      )
    }
  }
  for (const directory of candidates) {
    const ssh = pathApi.join(directory, 'ssh.exe')
    const scp = pathApi.join(directory, 'scp.exe')
    if (exists(ssh) && exists(scp)) return { ssh, scp }
  }
  throw new Error(
    'Git Bash SSH tools not found; set SSH_BIN to the bundled ssh.exe and optionally SCP_BIN'
  )
}

export function buildReleaseAssetPlan(
  manifest,
  releaseTag,
  { releaseDirectory = 'release', pathApi = path } = {}
) {
  if (manifest.tag !== releaseTag) {
    throw new Error('Release manifest tag does not match the workflow tag')
  }
  verifyReleaseVersion(releaseTag, manifest.version)
  if (manifest.version !== releaseTag.slice(1))
    throw new Error('Release manifest version does not match the workflow tag')
  if (!Array.isArray(manifest.assets) || manifest.assets.length !== 2) {
    throw new Error('Release manifest must contain two assets')
  }
  return ['Setup', 'Portable'].map((kind) => {
    const name = 'HexBuddy-' + kind + '-' + manifest.version + '.exe'
    const asset = manifest.assets.find((row) => row.name === name)
    if (
      !asset ||
      !HASH.test(asset.sha256) ||
      !Number.isSafeInteger(asset.size) ||
      asset.size <= 0
    ) {
      throw new Error('Invalid release manifest entry: ' + name)
    }
    return {
      name,
      hash: asset.sha256.toLowerCase(),
      size: asset.size,
      localPath: pathApi.join(releaseDirectory, name)
    }
  })
}

export function assertMirrorArtifactMatches(asset, actual) {
  if (actual.size !== asset.size || actual.hash !== asset.hash) {
    throw new Error('Local release artifact mismatch: ' + asset.name)
  }
}

export function buildRemoteCleanupCommand(stagePath) {
  if (typeof stagePath !== 'string' || !stagePath || /[\r\n]/.test(stagePath)) {
    throw new Error('Invalid remote staging path')
  }
  return 'rm -rf -- ' + remoteQuote(stagePath)
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', ...options })
  if (result.error) throw result.error
  if (result.status !== 0)
    throw new Error(command + ' exited ' + result.status + ': ' + (result.stderr?.trim() ?? ''))
  return result.stdout.trim()
}

async function sha256(filePath) {
  const hash = createHash('sha256')
  let size = 0
  for await (const chunk of createReadStream(filePath)) {
    size += chunk.byteLength
    hash.update(chunk)
  }
  return { hash: hash.digest('hex'), size }
}

export function remoteQuote(value) {
  return "'" + value.replaceAll("'", "'\\''") + "'"
}

async function main() {
  const missing = getMissingMirrorSecrets(process.env)
  if (missing.length) {
    const summaryPath = process.env.GITHUB_STEP_SUMMARY
    if (summaryPath)
      await fs.appendFile(
        summaryPath,
        'Mirror sync skipped; missing secrets: ' + missing.join(', ') + '.\n'
      )
    console.log('Mirror sync skipped; missing secrets: ' + missing.join(', '))
    return
  }
  const sshTools = resolveMirrorSshTools()
  const remoteCommand = (args, command) => run(sshTools.ssh, [...args, command])

  const { host, user, deployPath, runId } = validateDeployTargetEnv({
    host: process.env.MIRROR_SSH_HOST,
    user: process.env.MIRROR_SSH_USER,
    deployPath: process.env.MIRROR_DEPLOY_PATH,
    runId: process.env.GITHUB_RUN_ID,
    prefix: 'MIRROR',
    requireNormalizedPath: false
  })
  const tag = (process.env.RELEASE_TAG || process.env.GITHUB_REF_NAME || '').trim()
  const { manifestName } = releaseChannelConfig(tag)
  const manifestPath = path.join('release', manifestName)
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'))
  const plannedAssets = buildReleaseAssetPlan(manifest, tag)
  const assets = []
  for (const planned of plannedAssets) {
    const actual = await sha256(planned.localPath)
    assertMirrorArtifactMatches(planned, actual)
    assets.push({
      name: planned.name,
      hash: actual.hash,
      size: actual.size,
      localPath: planned.localPath
    })
  }

  const keyPath = path.join(os.tmpdir(), 'hexbuddy-mirror-' + runId + '.key')
  const knownHostsPath = path.join(os.tmpdir(), 'hexbuddy-mirror-' + runId + '.known_hosts')
  const stagePath = deployPath + '/.tmp.' + runId
  let sshArgs = []
  let destination = ''
  let stageCreated = false
  let primaryFailure = false
  try {
    await fs.writeFile(keyPath, normalizePrivateKey(process.env.MIRROR_SSH_KEY), { mode: 0o600 })
    await fs.writeFile(knownHostsPath, process.env.MIRROR_SSH_KNOWN_HOSTS, { mode: 0o600 })
    sshArgs = [
      '-o',
      'StrictHostKeyChecking=yes',
      '-o',
      'UserKnownHostsFile=' + knownHostsPath,
      '-o',
      'BatchMode=yes',
      '-i',
      keyPath
    ]
    destination = user + '@' + host
    stageCreated = true
    remoteCommand(
      sshArgs.concat(destination),
      'mkdir -p -- ' + remoteQuote(deployPath) + ' ' + remoteQuote(stagePath)
    )

    for (const asset of assets) {
      const staged = stagePath + '/' + asset.name
      run(sshTools.scp, [
        '-S',
        sshTools.ssh,
        ...sshArgs,
        asset.localPath,
        destination + ':' + staged
      ])
      const target = deployPath + '/' + asset.name
      const command = [
        'source=' + remoteQuote(staged),
        'target=' + remoteQuote(target),
        'expected_hash=' + remoteQuote(asset.hash),
        'expected_size=' + remoteQuote(String(asset.size)),
        'if [ -e "$target" ]; then',
        '  existing_hash=$(sha256sum -- "$target" | awk \'{print $1}\')',
        '  existing_size=$(wc -c < "$target" | tr -d \' \')',
        '  if [ "$existing_hash" != "$expected_hash" ] || [ "$existing_size" != "$expected_size" ]; then echo "Refusing to overwrite conflicting release asset" >&2; exit 1; fi',
        '  rm -f -- "$source"',
        'else',
        '  mv -nT -- "$source" "$target"',
        'fi',
        'actual_hash=$(sha256sum -- "$target" | awk \'{print $1}\')',
        'actual_size=$(wc -c < "$target" | tr -d \' \')',
        '[ "$actual_hash" = "$expected_hash" ] && [ "$actual_size" = "$expected_size" ] || { echo "Promoted release asset failed integrity check" >&2; exit 1; }'
      ].join('\n')
      remoteCommand(sshArgs.concat(destination), 'bash -c ' + remoteQuote(command))
    }

    const manifestHash = (await sha256(manifestPath)).hash
    const stagedManifest = path.posix.join(stagePath, manifestName + '.tmp.' + runId)
    run(sshTools.scp, [
      '-S',
      sshTools.ssh,
      ...sshArgs,
      manifestPath,
      destination + ':' + stagedManifest
    ])
    const promoteManifest = [
      'source=' + remoteQuote(stagedManifest),
      'target=' + remoteQuote(path.posix.join(deployPath, manifestName)),
      'expected_hash=' + remoteQuote(manifestHash),
      'actual_hash=$(sha256sum -- "$source" | awk \'{print $1}\')',
      '[ "$actual_hash" = "$expected_hash" ] || { echo "Uploaded manifest failed integrity check" >&2; exit 1; }',
      'mv -fT -- "$source" "$target"'
    ].join('\n')
    remoteCommand(sshArgs.concat(destination), 'bash -c ' + remoteQuote(promoteManifest))

    remoteCommand(sshArgs.concat(destination), buildRemoteCleanupCommand(stagePath))
    stageCreated = false

    const downloadedManifest = path.join(
      os.tmpdir(),
      'hexbuddy-mirror-' + runId + '-' + manifestName
    )
    try {
      run('curl', [
        '--fail',
        '--silent',
        '--show-error',
        '--max-time',
        '20',
        'https://hex.000328.xyz/downloads/' + manifestName,
        '--output',
        downloadedManifest
      ])
      const online = JSON.parse(await fs.readFile(downloadedManifest, 'utf8'))
      if (
        online.tag !== manifest.tag ||
        assets.some(
          (asset) => online.assets?.find((row) => row.name === asset.name)?.sha256 !== asset.hash
        )
      ) {
        throw new Error('Online mirror manifest does not match the published release')
      }
    } finally {
      await fs.rm(downloadedManifest, { force: true })
    }
    console.log('Mirror synchronized and verified: ' + tag)
  } catch (error) {
    primaryFailure = true
    throw error
  } finally {
    try {
      if (stageCreated) {
        try {
          remoteCommand(sshArgs.concat(destination), buildRemoteCleanupCommand(stagePath))
        } catch (cleanupError) {
          if (!primaryFailure) throw cleanupError
          console.error('Remote staging cleanup failed: ' + String(cleanupError))
        }
      }
    } finally {
      await Promise.all([fs.rm(keyPath, { force: true }), fs.rm(knownHostsPath, { force: true })])
    }
  }
}

const entryArg = process.argv[1]
if (
  entryArg &&
  (process.platform === 'win32'
    ? path.resolve(entryArg).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()
    : path.resolve(entryArg) === fileURLToPath(import.meta.url))
) {
  main().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}
