import * as fs from 'node:fs/promises'
import { createHash } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  normalizePrivateKey,
  remoteQuote,
  resolveMirrorSshTools,
  validateDeployTargetEnv
} from './sync-release-mirror.mjs'

const SITE_SECRETS = [
  'SITE_SSH_HOST',
  'SITE_SSH_USER',
  'SITE_SSH_KEY',
  'SITE_SSH_KNOWN_HOSTS',
  'SITE_DEPLOY_PATH',
  'MIRROR_DEPLOY_PATH'
]
const SITE_FILES = ['index.html', 'styles.css', 'app.js', 'favicon.png', 'screenshots']
const CLOUDFLARE_CHALLENGE_SCRIPT =
  /<script\b[^>]*>(?:(?!<\/script>)[\s\S])*?(?:window\.__CF\$cv\$params=|\/cdn-cgi\/challenge-platform\/)(?:(?!<\/script>)[\s\S])*?<\/script>/gi
const safeRemotePath = (value) =>
  typeof value === 'string' &&
  /^\/(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+$/.test(value) &&
  path.posix.normalize(value) === value &&
  value !== '/' &&
  !value.split('/').some((part) => part === '.' || part === '..')

export function normalizeOnlineWebsiteHtml(html) {
  return html.replace(CLOUDFLARE_CHALLENGE_SCRIPT, '')
}

export function buildSiteCacheBustUrl(url, runId) {
  if (typeof runId !== 'string' || !/^\d+$/.test(runId))
    throw new Error('Invalid website workflow run ID')
  return url + '?v=' + encodeURIComponent(runId)
}

export function getMissingSiteSecrets(env) {
  return SITE_SECRETS.filter((name) => !env[name])
}

function isWithin(parent, candidate) {
  const relative = path.posix.relative(parent, candidate)
  return (
    relative === '' ||
    (relative !== '..' && !relative.startsWith('../') && !path.posix.isAbsolute(relative))
  )
}

export function assertDistinctDeployPaths(downloadPath, sitePath) {
  if (
    !safeRemotePath(downloadPath) ||
    !safeRemotePath(sitePath) ||
    isWithin(downloadPath, sitePath) ||
    isWithin(sitePath, downloadPath)
  ) {
    throw new Error(
      'Website and download deploy paths must be distinct, non-overlapping absolute paths'
    )
  }
}

export function buildSiteTemporaryPaths(runId, tempDirectory = os.tmpdir(), pathApi = path) {
  if (typeof runId !== 'string' || !/^\d+$/.test(runId))
    throw new Error('Invalid website workflow run ID')
  return {
    key: pathApi.join(tempDirectory, 'hexbuddy-site-' + runId + '.key'),
    knownHosts: pathApi.join(tempDirectory, 'hexbuddy-site-' + runId + '.known_hosts'),
    archive: pathApi.join(tempDirectory, 'hexbuddy-site-' + runId + '.tar.gz'),
    html: pathApi.join(tempDirectory, 'hexbuddy-site-' + runId + '.html')
  }
}

export function buildSiteTarArgs() {
  return ['-cz', '-C', 'site', ...SITE_FILES]
}

export function buildSiteScpInvocation(
  tools,
  sshArgs,
  archivePath,
  destination,
  stagePath,
  pathApi = path
) {
  return {
    command: tools.scp,
    args: [
      '-S',
      tools.ssh,
      ...sshArgs,
      pathApi.basename(archivePath),
      destination + ':' + path.posix.join(stagePath, 'site.tar.gz')
    ],
    options: { cwd: pathApi.dirname(archivePath) }
  }
}

export function isSiteMainModule(
  entryPath,
  modulePath,
  platform = process.platform,
  pathApi = path
) {
  if (!entryPath) return false
  const entry = pathApi.resolve(entryPath)
  const target = pathApi.resolve(modulePath)
  return platform === 'win32' ? entry.toLowerCase() === target.toLowerCase() : entry === target
}

export function buildSiteStagePath(runId) {
  if (typeof runId !== 'string' || !/^\d+$/.test(runId))
    throw new Error('Invalid website workflow run ID')
  return '/tmp/.hexbuddy-site-' + runId
}

export function buildSiteStageCommand(stagePath, sitePath, downloadPath, runId) {
  if (
    !safeRemotePath(sitePath) ||
    !safeRemotePath(downloadPath) ||
    stagePath !== buildSiteStagePath(runId)
  ) {
    throw new Error('Invalid website staging or deploy path')
  }
  assertDistinctDeployPaths(downloadPath, sitePath)
  assertDistinctDeployPaths(stagePath, sitePath)
  assertDistinctDeployPaths(stagePath, downloadPath)
  const stage = remoteQuote(stagePath)
  return [
    'set -eu',
    'if [ -e ' +
      stage +
      ' ] || [ -L ' +
      stage +
      ' ]; then echo "Website staging path already exists" >&2; exit 1; fi',
    'umask 077; mkdir -- ' + stage
  ].join('\n')
}

export function buildSiteDeployCommand(stagePath, sitePath, runId) {
  if (stagePath !== buildSiteStagePath(runId) || !safeRemotePath(sitePath)) {
    throw new Error('Invalid website deploy path or workflow run ID')
  }
  const htmlTemporaryPath = sitePath + '/index.html.tmp.' + runId
  const stage = remoteQuote(stagePath)
  const site = remoteQuote(sitePath)
  const screenshots = remoteQuote(sitePath + '/screenshots')
  const cleanup = [
    'rm -rf -- ' + stage,
    'rm -f -- ' +
      [
        htmlTemporaryPath,
        sitePath + '/styles.css.tmp.' + runId,
        sitePath + '/app.js.tmp.' + runId,
        sitePath + '/favicon.png.tmp.' + runId
      ]
        .map(remoteQuote)
        .join(' '),
    'rm -f -- ' + remoteQuote(sitePath + '/screenshots') + '/*.png.tmp.' + runId
  ].join('; ')
  return [
    'set -eu',
    'stage=' + stage,
    'trap ' + remoteQuote(cleanup) + ' EXIT',
    '[ "$(realpath -e -- ' + site + ')" = ' + site + ' ]',
    'test -f "$stage/index.html" && test ! -L "$stage/index.html"',
    'test -f "$stage/styles.css" && test ! -L "$stage/styles.css"',
    'test -f "$stage/app.js" && test ! -L "$stage/app.js"',
    'test -f "$stage/favicon.png" && test ! -L "$stage/favicon.png"',
    'test -d "$stage/screenshots" && test ! -L "$stage/screenshots"',
    'if find "$stage" -type l -print -quit | grep -q .; then echo "Refusing symlinked website assets" >&2; exit 1; fi',
    'if [ -L ' +
      site +
      ' ] || [ -L ' +
      screenshots +
      ' ]; then echo "Refusing symlinked website destination" >&2; exit 1; fi',
    'mkdir -p -- ' + site + ' ' + screenshots,
    'for name in styles.css app.js favicon.png; do install -m 0644 "$stage/$name" ' +
      site +
      '/"$name.tmp.' +
      runId +
      '"; done',
    'for image in "$stage"/screenshots/*.png; do [ -f "$image" ] || continue; install -m 0644 "$image" ' +
      screenshots +
      '/"' +
      '$' +
      '{image##*/}.tmp.' +
      runId +
      '"; done',
    'for name in styles.css app.js favicon.png; do mv -fT -- ' +
      site +
      '/"$name.tmp.' +
      runId +
      '" ' +
      site +
      '/"$name"; done',
    'for image in ' +
      screenshots +
      '/*.png.tmp.' +
      runId +
      '; do [ -f "$image" ] || continue; mv -fT -- "$image" "' +
      '$' +
      '{image%.tmp.' +
      runId +
      '}"; done',
    'install -m 0644 "$stage/index.html" ' + remoteQuote(htmlTemporaryPath),
    'mv -fT -- ' + remoteQuote(htmlTemporaryPath) + ' ' + site + '/index.html'
  ].join('\n')
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', ...options })
  if (result.error) throw result.error
  if (result.status !== 0)
    throw new Error(
      command + ' exited ' + result.status + ': ' + (result.stderr?.toString().trim() ?? '')
    )
  return Buffer.isBuffer(result.stdout) ? result.stdout : result.stdout.trim()
}

async function main() {
  const missing = getMissingSiteSecrets(process.env)
  if (missing.length) {
    const message = 'Website deployment skipped; missing secrets: ' + missing.join(', ') + '.'
    if (process.env.GITHUB_STEP_SUMMARY)
      await fs.appendFile(process.env.GITHUB_STEP_SUMMARY, message + '\n')
    console.log(message)
    return
  }
  const { SITE_SSH_KEY: privateKey, SITE_SSH_KNOWN_HOSTS: knownHosts } = process.env
  const {
    host,
    user,
    deployPath: sitePath,
    runId
  } = validateDeployTargetEnv({
    host: process.env.SITE_SSH_HOST,
    user: process.env.SITE_SSH_USER,
    deployPath: process.env.SITE_DEPLOY_PATH,
    runId: process.env.GITHUB_RUN_ID,
    prefix: 'SITE',
    requireNormalizedPath: true
  })
  const downloadPath =
    typeof process.env.MIRROR_DEPLOY_PATH === 'string' ? process.env.MIRROR_DEPLOY_PATH.trim() : ''
  if (!safeRemotePath(downloadPath)) {
    const hint = !downloadPath.startsWith('/')
      ? 'must start with /'
      : downloadPath.endsWith('/') && downloadPath.length > 1
        ? 'must not end with /'
        : 'must be a normalized absolute POSIX path'
    throw new Error(`Invalid MIRROR_DEPLOY_PATH (${hint})`)
  }
  assertDistinctDeployPaths(downloadPath, sitePath)
  const tools = resolveMirrorSshTools()
  const destination = user + '@' + host
  const stagePath = buildSiteStagePath(runId)
  const {
    key: keyPath,
    knownHosts: knownHostsPath,
    archive: archivePath,
    html: htmlPath
  } = buildSiteTemporaryPaths(runId)
  const sshArgs = [
    '-o',
    'StrictHostKeyChecking=yes',
    '-o',
    'UserKnownHostsFile=' + knownHostsPath,
    '-o',
    'BatchMode=yes',
    '-i',
    keyPath
  ]
  let stageCreated = false
  try {
    await fs.writeFile(keyPath, normalizePrivateKey(privateKey), { mode: 0o600 })
    await fs.writeFile(knownHostsPath, knownHosts, { mode: 0o600 })
    run(tools.ssh, [
      ...sshArgs,
      destination,
      'bash -c ' + remoteQuote(buildSiteStageCommand(stagePath, sitePath, downloadPath, runId))
    ])
    stageCreated = true
    await fs.writeFile(
      archivePath,
      run('tar', buildSiteTarArgs(), { encoding: null, maxBuffer: 64 * 1024 * 1024 })
    )
    const upload = buildSiteScpInvocation(tools, sshArgs, archivePath, destination, stagePath)
    run(upload.command, upload.args, upload.options)
    run(tools.ssh, [
      ...sshArgs,
      destination,
      'tar -xzf ' + remoteQuote(stagePath + '/site.tar.gz') + ' -C ' + remoteQuote(stagePath)
    ])
    const deploy =
      'flock -x -w 120 /tmp/.hexbuddy-site-deploy.lock bash -c ' +
      remoteQuote(buildSiteDeployCommand(stagePath, sitePath, runId))
    run(tools.ssh, [...sshArgs, destination, deploy])
    stageCreated = false
    const screenshots = await fs.readdir('site/screenshots')
    const siteFiles = [
      'index.html',
      'styles.css',
      'app.js',
      'favicon.png',
      ...screenshots
        .filter((name) => name.endsWith('.png'))
        .map((name) => path.posix.join('screenshots', name))
    ]
    for (const file of siteFiles) {
      const localPath = path.join('site', file)
      const stat = await fs.lstat(localPath)
      if (!stat.isFile() || stat.isSymbolicLink())
        throw new Error('Website asset must be a regular file: ' + file)
      const expectedBuffer = await fs.readFile(localPath)
      const expectedHash = createHash('sha256').update(expectedBuffer).digest('hex')
      const verifyOriginHash = () => {
        const originHash = run(tools.ssh, [
          ...sshArgs,
          destination,
          'sha256sum -- ' + remoteQuote(path.posix.join(sitePath, file)) + " | awk '{print $1}'"
        ])
        if (originHash !== expectedHash)
          throw new Error('Origin website asset does not match release: ' + file)
      }
      if (file === 'index.html') verifyOriginHash()
      const url = 'https://hex.vectio.cc/' + file.split('/').map(encodeURIComponent).join('/')
      run('curl', [
        '--fail',
        '--silent',
        '--show-error',
        '--max-time',
        '20',
        url,
        '--output',
        htmlPath
      ])
      const onlineBuffer = await fs.readFile(htmlPath)
      const actualHash = createHash('sha256').update(onlineBuffer).digest('hex')
      if (actualHash !== expectedHash) {
        const normalizedMatch =
          file === 'index.html' &&
          createHash('sha256')
            .update(normalizeOnlineWebsiteHtml(onlineBuffer.toString('utf8')), 'utf8')
            .digest('hex') === expectedHash
        if (!normalizedMatch) {
          if (file === 'index.html') {
            throw new Error('Online website asset does not match release: ' + file)
          }
          // Static assets carry s-maxage=86400 on Cloudflare; verify both origin disk hash and
          // live HTTPS delivery via a cache-busting query parameter before failing the release.
          verifyOriginHash()
          run('curl', [
            '--fail',
            '--silent',
            '--show-error',
            '--max-time',
            '20',
            buildSiteCacheBustUrl(url, runId),
            '--output',
            htmlPath
          ])
          const freshBuffer = await fs.readFile(htmlPath)
          const freshHash = createHash('sha256').update(freshBuffer).digest('hex')
          if (freshHash !== expectedHash) {
            throw new Error('Online website asset does not match release: ' + file)
          }
          console.log(
            `Verified ${file} via origin SSH + cache-busted HTTPS (Cloudflare edge cache still warming)`
          )
        }
      }
    }
    console.log('Website static assets deployed and verified')
    if (process.env.GITHUB_STEP_SUMMARY) {
      await fs.appendFile(
        process.env.GITHUB_STEP_SUMMARY,
        'Website static assets deployed; HTML, CSS, JavaScript and local screenshots are published.\n'
      )
    }
  } finally {
    try {
      if (stageCreated)
        run(tools.ssh, [...sshArgs, destination, 'rm -rf -- ' + remoteQuote(stagePath)])
    } finally {
      await Promise.all(
        [keyPath, knownHostsPath, archivePath, htmlPath].map((file) => fs.rm(file, { force: true }))
      )
    }
  }
}

if (isSiteMainModule(process.argv[1], fileURLToPath(import.meta.url))) {
  main().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}
