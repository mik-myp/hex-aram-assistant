import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { releaseChannelConfig, verifyReleaseVersion } from '../scripts/verify-release-version.mjs'
import { buildReleaseBody } from '../scripts/extract-changelog.mjs'
import {
  assertMirrorArtifactMatches,
  buildReleaseAssetPlan,
  buildRemoteCleanupCommand,
  getMissingMirrorSecrets,
  normalizePrivateKey,
  validateDeployTargetEnv
} from '../scripts/sync-release-mirror.mjs'
import * as mirrorTools from '../scripts/sync-release-mirror.mjs'
import {
  assertDistinctDeployPaths,
  buildSiteCacheBustUrl,
  buildSiteDeployCommand,
  buildSiteStageCommand,
  buildSiteStagePath,
  buildSiteTemporaryPaths,
  buildSiteTarArgs,
  buildSiteScpInvocation,
  isSiteMainModule,
  getMissingSiteSecrets,
  normalizeOnlineWebsiteHtml
} from '../scripts/sync-release-site.mjs'

const require = createRequire(import.meta.url)
const builderRequire = createRequire(require.resolve('electron-builder/package.json'))
const appRequire = createRequire(builderRequire.resolve('app-builder-lib/package.json'))
const { load } = appRequire('js-yaml')
const workflow = load(
  readFileSync(new URL('../.github/workflows/build-windows.yml', import.meta.url), 'utf8')
)
const steps = workflow.jobs['build-windows'].steps

describe('release workflow safety contracts', () => {
  it('archives through stdout and uploads only a basename from the Windows temporary directory', () => {
    const directory = path.win32.join('C:\\', 'Users', 'runner', 'AppData', 'Local', 'Temp')
    const archive = path.win32.join(directory, 'hexbuddy-site-42.tar.gz')
    expect(buildSiteTarArgs()).toEqual([
      '-cz',
      '-C',
      'site',
      'index.html',
      'styles.css',
      'app.js',
      'favicon.png',
      'screenshots'
    ])
    expect(
      buildSiteTarArgs().some((argument) => argument.includes(':') || argument.includes('-f'))
    ).toBe(false)
    const tools = { ssh: 'ssh.exe', scp: 'scp.exe' }
    expect(
      buildSiteScpInvocation(
        tools,
        ['-o', 'BatchMode=yes'],
        archive,
        'user@example.test',
        '/tmp/.hexbuddy-site-42',
        path.win32
      )
    ).toEqual({
      command: 'scp.exe',
      args: [
        '-S',
        'ssh.exe',
        '-o',
        'BatchMode=yes',
        'hexbuddy-site-42.tar.gz',
        'user@example.test:/tmp/.hexbuddy-site-42/site.tar.gz'
      ],
      options: { cwd: directory }
    })
  })
  it('compares the Windows CLI module path case-insensitively without changing POSIX semantics', () => {
    const entry = path.win32.join('c:\\', 'Repo', 'scripts', 'sync-release-site.mjs')
    const modulePath = path.win32.join('C:\\', 'repo', 'scripts', 'sync-release-site.mjs')
    expect(isSiteMainModule(entry, modulePath, 'win32', path.win32)).toBe(true)
    expect(isSiteMainModule(undefined, modulePath, 'win32', path.win32)).toBe(false)
    expect(
      isSiteMainModule(
        path.win32.join('C:\\', 'repo', 'other.mjs'),
        modulePath,
        'win32',
        path.win32
      )
    ).toBe(false)
    expect(isSiteMainModule('/Repo/script.mjs', '/repo/script.mjs', 'linux', path.posix)).toBe(
      false
    )
  })
  it('rejects a mismatching or invalid tag before release-note extraction and building', () => {
    expect(() => verifyReleaseVersion('v0.5.3', '0.5.3')).not.toThrow()
    for (const tag of [undefined, '', 'v0.5.2', 'v0.5.3-beta.1', 'v0.5.3\n']) {
      expect(() => verifyReleaseVersion(tag, '0.5.3')).toThrow()
    }
    expect(() => verifyReleaseVersion('v1.1.0-beta.1', '1.1.0-beta.1')).not.toThrow()
    expect(releaseChannelConfig('v1.1.0-beta.1')).toEqual({
      prerelease: true,
      manifestName: 'prerelease.json',
      electronChannel: 'beta',
      updateMetadata: 'beta.yml'
    })
    expect(() => releaseChannelConfig('v1.1.0-0.1')).toThrow(/start with a letter/i)
    const versionGuard = steps.findIndex(
      (step) => step.run === 'node scripts/verify-release-version.mjs'
    )
    expect(versionGuard).toBeGreaterThanOrEqual(0)
    expect(versionGuard).toBeLessThan(steps.findIndex((step) => step.run === 'pnpm check'))
  })
  it('BUG-022 gates publishing on checks, audit, real native smoke and the actual packaged output', () => {
    const publish = steps.findIndex((step) => step.uses?.startsWith('softprops/action-gh-release@'))
    expect(publish).toBeGreaterThan(0)
    for (const command of [
      'pnpm check',
      'pnpm audit:deps',
      'pnpm build',
      'pnpm test:native',
      'pnpm test:package',
      'pnpm test:install'
    ]) {
      const index = steps.findIndex((step) => step.run === command)
      expect(index, command).toBeGreaterThanOrEqual(0)
      expect(index, command).toBeLessThan(publish)
      expect(steps[index]['continue-on-error']).not.toBe(true)
      expect(steps[index].if).toBeUndefined()
    }
    const packageIndex = steps.findIndex((step) => step.run?.includes('electron-builder --win'))
    const packageCheck = steps.findIndex((step) => step.run === 'pnpm test:package')
    expect(packageIndex).toBeGreaterThan(steps.findIndex((step) => step.run === 'pnpm test:native'))
    expect(packageIndex).toBeLessThan(packageCheck)
    expect(steps[packageIndex].run).toContain('--publish never')
    expect(steps.findIndex((step) => step.run === 'pnpm test:install')).toBeGreaterThan(
      packageCheck
    )
    expect(steps.some((step) => step.run?.includes('fetch-seed'))).toBe(false)
  })
  it('BUG-023 uses a short-circuit check command instead of multiple unguarded PowerShell commands', () => {
    expect(steps.some((step) => step.run === 'pnpm check')).toBe(true)
    expect(steps.some((step) => /pnpm check:arch\s+pnpm typecheck/.test(step.run ?? ''))).toBe(
      false
    )
    const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
    expect(manifest.scripts.check).toBe(
      'pnpm check:arch && pnpm check:rules && pnpm lint && pnpm format:check && pnpm typecheck && pnpm test'
    )
  })
  it('publishes tag builds according to the selected release channel', () => {
    const publish = steps.find((step) => step.uses?.startsWith('softprops/action-gh-release@'))
    expect(publish.name).toBe('Publish GitHub release for selected channel')
    expect(publish.with.prerelease).toContain('steps.release_channel.outputs.prerelease')
    expect(publish.with.make_latest).toContain('steps.release_channel.outputs.prerelease')
  })
  it('serves and caches both release manifest filenames in the Caddy example', () => {
    const caddy = readFileSync(
      new URL('../server/cn-stats/Caddyfile.example', import.meta.url),
      'utf8'
    )
    expect(caddy).toContain('@releaseManifest path /latest.json /prerelease.json')
    expect(caddy).toContain('header @releaseManifest Cache-Control "public, max-age=60"')
  })
  it.each([
    ['v1.1.0', 'latest', 'latest.json', false],
    ['v1.1.0-beta.1', 'beta', 'prerelease.json', true],
    ['v1.1.0-rc.2', 'rc', 'prerelease.json', true]
  ])(
    'generates the same electron-builder metadata channel that %s uploads',
    (tag, channel, manifestName, prerelease) => {
      expect(releaseChannelConfig(tag)).toEqual({
        electronChannel: channel,
        updateMetadata: `${channel}.yml`,
        manifestName,
        prerelease
      })
      const packaging = steps.find((step) => step.run?.includes('electron-builder --win'))
      expect(packaging.run).toContain('--config.publish.provider=github')
      expect(packaging.run).toContain(
        '--config.publish.channel="${{ steps.release_channel.outputs.electronChannel }}"'
      )
    }
  )
  it.each(['v1.1.0-beta.01', 'v01.1.0-beta.1', 'v1.1.0-beta..1', 'v1.1.0-beta_1'])(
    'rejects invalid channel tag %s',
    (tag) => {
      expect(() => releaseChannelConfig(tag)).toThrow()
    }
  )
  it('refuses to publish an empty version section without falling back to Unreleased', () => {
    const md =
      '## [Unreleased]\n- pending\n\n## [v0.6.2] - 2026-12-01\n\n## [v0.6.1] - 2026-12-01\n- ok\n'
    expect(() => buildReleaseBody(md, 'v0.6.2')).toThrow(/empty/i)
  })
  it('points release downloads to the current settings section', () => {
    const body = buildReleaseBody(
      '## [v1.0.5] - 2026-12-15\n- Fixed native smoke checks\n',
      'v1.0.5'
    )
    expect(body).toContain('助手设置 → 诊断与关于')
    expect(body).not.toContain('版本更新与环境自检')
  })
  it.each([
    ['verify-desktop.yml', 'verify'],
    ['build-windows.yml', 'build-windows']
  ])('uploads privacy and shopping drawer evidence in %s', (filename, jobName) => {
    const current = load(
      readFileSync(new URL('../.github/workflows/' + filename, import.meta.url), 'utf8')
    )
    const evidence = current.jobs[jobName].steps.find(
      (step) => step.name === 'Keep native QA evidence'
    )
    expect(evidence.if).toBe('always()')
    expect(evidence.with['include-hidden-files']).toBe(true)
    expect(evidence.with.path).toContain('.qa/native-*/cn-stats-privacy.png')
    expect(evidence.with.path).toContain('.qa/native-*/hud-shopping-drawer.png')
  })
  it('enforces Windows-only verification in verify-desktop.yml and pre-commit hook', () => {
    const verifyWorkflow = load(
      readFileSync(new URL('../.github/workflows/verify-desktop.yml', import.meta.url), 'utf8')
    )
    expect(verifyWorkflow.jobs.verify['runs-on']).toBe('windows-latest')
    expect(verifyWorkflow.jobs.verify.strategy).toBeUndefined()
    const hook = readFileSync(new URL('../.githooks/pre-commit', import.meta.url), 'utf8')
    expect(hook).toContain('pnpm check:win')
  })
  it('guards multiline commands in Windows workflows with fail-fast Bash shells', () => {
    for (const workflowName of ['verify-desktop.yml', 'deploy-cn-stats.yml']) {
      const current = load(
        readFileSync(new URL('../.github/workflows/' + workflowName, import.meta.url), 'utf8')
      )
      for (const job of Object.values(current.jobs).filter(
        (job) => job['runs-on'] === 'windows-latest'
      )) {
        for (const step of job.steps.filter(
          (step) => typeof step.run === 'string' && step.run.includes('\n')
        )) {
          expect(step.shell, workflowName + ': ' + step.name).toBe('bash')
          expect(step.run, workflowName + ': ' + step.name).toMatch(/^\s*set -euo pipefail\b/m)
        }
      }
    }
  })
  it.each(['\n', '\r\n'])(
    'keeps mirror publication and cleanup contracts with %j source endings',
    (lineEnding) => {
      const install = steps.findIndex((step) => step.run === 'pnpm test:install')
      const manifest = steps.findIndex((step) => step.run?.includes('pnpm manifest:release'))
      const artifact = steps.findIndex((step) => step.name === 'Upload Windows .exe Artifacts')
      const publish = steps.findIndex(
        (step) => step.name === 'Publish GitHub release for selected channel'
      )
      const mirror = steps.findIndex((step) => step.run === 'node scripts/sync-release-mirror.mjs')
      expect(manifest).toBeGreaterThan(install)
      expect(manifest).toBeLessThan(artifact)
      expect(steps[artifact].with.path).toContain(
        'release/${{ steps.release_channel.outputs.manifestName }}'
      )
      expect(mirror).toBeGreaterThan(publish)
      expect(steps[mirror].shell).toBe('bash')
      expect(steps[mirror].env.MSYS2_ENV_CONV_EXCL).toContain('MIRROR_DEPLOY_PATH')
      expect(steps[mirror].env.MSYS_NO_PATHCONV).toBe('1')
      const mirrorScript = readFileSync(
        new URL('../scripts/sync-release-mirror.mjs', import.meta.url),
        'utf8'
      ).replace(/\r?\n/g, lineEnding)
      expect(mirrorScript).toContain('StrictHostKeyChecking=yes')
      expect(mirrorScript).not.toContain('StrictHostKeyChecking=no')
      expect(mirrorScript).toContain('mv -nT')
      expect(mirrorScript).toContain('mv -fT')
      expect(mirrorScript).toContain('GITHUB_STEP_SUMMARY')
      expect(mirrorScript).toContain('normalizePrivateKey(process.env.MIRROR_SSH_KEY)')
      expect(mirrorScript).toContain("path.join('release', manifestName)")
      expect(mirrorScript).toContain('if (stageCreated)')
      expect(
        mirrorScript.match(
          /remoteCommand\(sshArgs\.concat\(destination\), buildRemoteCleanupCommand\(stagePath\)\)/g
        )
      ).toHaveLength(2)
    }
  )
  it('keeps mirror secret, manifest, artifact path and cleanup checks testable', () => {
    expect(getMissingMirrorSecrets({})).toEqual([
      'MIRROR_SSH_HOST',
      'MIRROR_SSH_USER',
      'MIRROR_SSH_KEY',
      'MIRROR_SSH_KNOWN_HOSTS',
      'MIRROR_DEPLOY_PATH'
    ])
    const manifest = {
      tag: 'v1.0.5',
      version: '1.0.5',
      assets: [
        { name: 'HexBuddy-Setup-1.0.5.exe', sha256: 'a'.repeat(64), size: 10 },
        { name: 'HexBuddy-Portable-1.0.5.exe', sha256: 'b'.repeat(64), size: 20 }
      ]
    }
    expect(() => buildReleaseAssetPlan(manifest, 'v1.0.4')).toThrow(/tag/i)
    const [setup] = buildReleaseAssetPlan(manifest, 'v1.0.5', { pathApi: path.win32 })
    expect(setup.localPath).toBe(path.win32.join('release', setup.name))
    expect(() => assertMirrorArtifactMatches(setup, { hash: 'c'.repeat(64), size: 10 })).toThrow(
      /mismatch/i
    )
    expect(() =>
      buildReleaseAssetPlan(
        { ...manifest, assets: manifest.assets.map((asset) => ({ ...asset, sha256: 'bad' })) },
        'v1.0.5'
      )
    ).toThrow(/manifest entry/i)
    expect(normalizePrivateKey('private-key')).toBe('private-key\n')
    expect(normalizePrivateKey('private-key\n')).toBe('private-key\n')
    expect(normalizePrivateKey('line1\r\nline2')).toBe('line1\nline2\n')
    expect(
      validateDeployTargetEnv({
        host: '  198.51.100.10 \n',
        user: ' deploy ',
        deployPath: ' /srv/hexbuddy/site ',
        runId: ' 42 ',
        prefix: 'SITE',
        requireNormalizedPath: true
      })
    ).toEqual({
      host: '198.51.100.10',
      user: 'deploy',
      deployPath: '/srv/hexbuddy/site',
      runId: '42'
    })
    expect(() =>
      validateDeployTargetEnv({
        host: '198.51.100.10:22',
        user: 'deploy',
        deployPath: '/srv/hexbuddy/site',
        runId: '42',
        prefix: 'SITE'
      })
    ).toThrow('Invalid SITE_SSH_HOST (must not include port)')
    expect(() =>
      validateDeployTargetEnv({
        host: 'https://hex.vectio.cc',
        user: 'deploy',
        deployPath: '/srv/hexbuddy/site',
        runId: '42',
        prefix: 'MIRROR'
      })
    ).toThrow('Invalid MIRROR_SSH_HOST (must not include URL scheme)')
    expect(() =>
      validateDeployTargetEnv({
        host: 'hex.vectio.cc',
        user: 'deploy',
        deployPath: '/srv/hexbuddy/site/',
        runId: '42',
        prefix: 'SITE',
        requireNormalizedPath: true
      })
    ).toThrow('Invalid SITE_DEPLOY_PATH (must not end with /)')
    expect(() =>
      validateDeployTargetEnv({
        host: 'hex.vectio.cc',
        user: 'bad user',
        deployPath: '/srv/hexbuddy/downloads',
        runId: '42',
        prefix: 'MIRROR'
      })
    ).toThrow('Invalid MIRROR_SSH_USER (must not contain whitespace)')
    expect(buildRemoteCleanupCommand('/srv/hexbuddy/.tmp.42')).toBe(
      "rm -rf -- '/srv/hexbuddy/.tmp.42'"
    )
    expect(() => buildRemoteCleanupCommand('/srv/hexbuddy/\nrm -rf /')).toThrow(/staging path/i)
  })
  it('deploys static website files to a distinct root without touching downloads or service data', () => {
    const deploy = steps.find((step) => step.name === 'Deploy standalone website assets')
    expect(deploy.run).toBe('node scripts/sync-release-site.mjs')
    expect(deploy.env.SITE_DEPLOY_PATH).toContain('SITE_DEPLOY_PATH')
    expect(deploy.env.SITE_SSH_KEY).toContain('SITE_SSH_KEY')
    expect(deploy.env.MSYS2_ENV_CONV_EXCL).toContain('SITE_DEPLOY_PATH')
    expect(deploy.env.MSYS2_ENV_CONV_EXCL).toContain('MIRROR_DEPLOY_PATH')
    expect(deploy.env.MSYS_NO_PATHCONV).toBe('1')
    expect(deploy.if).toBe("always() && steps.publish_release.outcome == 'success'")
    expect(steps.indexOf(deploy)).toBeGreaterThan(
      steps.findIndex((step) => step.uses?.startsWith('softprops/action-gh-release@'))
    )
    expect(
      steps.find((step) => step.name === 'Publish GitHub release for selected channel').id
    ).toBe('publish_release')
    expect(getMissingSiteSecrets({})).toEqual([
      'SITE_SSH_HOST',
      'SITE_SSH_USER',
      'SITE_SSH_KEY',
      'SITE_SSH_KNOWN_HOSTS',
      'SITE_DEPLOY_PATH',
      'MIRROR_DEPLOY_PATH'
    ])
    const stagePath = buildSiteStagePath('42')
    const stageCommand = buildSiteStageCommand(
      stagePath,
      '/srv/hexbuddy/site',
      '/srv/hexbuddy/downloads',
      '42'
    )
    expect(stageCommand).toContain('umask 077; mkdir --')
    expect(stageCommand).toContain('/tmp/.hexbuddy-site-42')
    expect(stageCommand).toContain('Website staging path already exists')
    expect(() =>
      buildSiteStageCommand('/tmp/.hexbuddy-site-42', '/srv/hexbuddy/site', '/srv/hexbuddy', '42')
    ).toThrow(/distinct/i)
    expect(() => buildSiteStagePath('42;whoami')).toThrow(/run ID/i)
    const command = buildSiteDeployCommand(stagePath, '/srv/hexbuddy/site', '42')
    expect(command).toContain('Refusing symlinked website assets')
    expect(command).toContain("stage='/tmp/.hexbuddy-site-42'")
    expect(command).toContain('mv -fT')
    expect(command).toContain("'/srv/hexbuddy/site'/index.html")
    expect(command.indexOf("'/srv/hexbuddy/site'/index.html")).toBeGreaterThan(
      command.indexOf('styles.css.tmp.42')
    )
    expect(command).toContain('install -m 0644 "$stage/index.html"')
    expect(command).toContain('index.html.tmp.42')
    expect(command).not.toContain('dirname -- "$stage"')
    expect(command).not.toContain('/tmp/.hexbuddy-site-43')
    expect(command).not.toContain('/srv/hexbuddy/downloads')
    expect(command).not.toContain('matches.db')
    expect(() =>
      buildSiteDeployCommand('/srv/hexbuddy/../outside', '/srv/hexbuddy/site', '42')
    ).toThrow(/path/i)
    expect(() =>
      buildSiteDeployCommand('/srv/hexbuddy/.stage-42', '/srv/hexbuddy/site', '42')
    ).toThrow(/path/i)
    expect(
      buildSiteTemporaryPaths('42', path.win32.join('C:\\', 'runner', 'temp'), path.win32)
    ).toMatchObject({
      key: path.win32.join('C:\\', 'runner', 'temp', 'hexbuddy-site-42.key'),
      knownHosts: path.win32.join('C:\\', 'runner', 'temp', 'hexbuddy-site-42.known_hosts')
    })
    expect(() =>
      buildSiteTemporaryPaths('42;whoami', path.win32.join('C:\\', 'runner', 'temp'), path.win32)
    ).toThrow(/run ID/i)
    expect(() =>
      assertDistinctDeployPaths('/srv/hexbuddy/downloads', '/srv/hexbuddy/site')
    ).not.toThrow()
    expect(() => assertDistinctDeployPaths('/srv/hexbuddy', '/srv/hexbuddy/site')).toThrow(
      /distinct/i
    )
    expect(() =>
      assertDistinctDeployPaths('/srv/hexbuddy/downloads', '/srv/hexbuddy/downloads')
    ).toThrow(/distinct/i)
    const siteScript = readFileSync(
      new URL('../scripts/sync-release-site.mjs', import.meta.url),
      'utf8'
    )
    expect(siteScript).toContain('StrictHostKeyChecking=yes')
    expect(siteScript).toContain('SITE_DEPLOY_PATH')
    expect(siteScript).toContain('flock -x -w 120 /tmp/.hexbuddy-site-deploy.lock bash -c')
    expect(siteScript).toContain('Website deployment skipped')
    expect(siteScript).toContain(
      "['index.html', 'styles.css', 'app.js', 'favicon.png', 'screenshots']"
    )
    expect(siteScript).toContain("'https://hex.vectio.cc/' + file.split")
    const manual = load(
      readFileSync(new URL('../.github/workflows/deploy-site.yml', import.meta.url), 'utf8')
    )
    expect(manual.jobs.deploy.if).toContain('refs/heads/main')
    expect(manual.jobs.deploy.steps.find((step) => step.name === 'Checkout main').with.ref).toBe(
      'main'
    )
    const manualSiteDeploy = manual.jobs.deploy.steps.find(
      (step) => step.name === 'Deploy standalone website assets'
    )
    expect(manualSiteDeploy.run).toBe('node scripts/sync-release-site.mjs')
    expect(manualSiteDeploy.env.SITE_SSH_KEY).toContain('SITE_SSH_KEY')
    expect(manualSiteDeploy.env.MIRROR_DEPLOY_PATH).toContain('MIRROR_DEPLOY_PATH')
    const baseHtml = '<!doctype html><html><body><h1>HexBuddy</h1></body></html>'
    const cfInjectedHtml = baseHtml.replace(
      '</body>',
      "<script>(function(){window.__CF$cv$params={r:'abc123'};var u='/cdn-cgi/challenge-platform/scripts/jsd/main.js?ray=abc123';})();</script></body>"
    )
    expect(normalizeOnlineWebsiteHtml(cfInjectedHtml)).toBe(baseHtml)
    const tamperedHtml = baseHtml.replace('</body>', '<script>alert(1)</script></body>')
    expect(normalizeOnlineWebsiteHtml(tamperedHtml)).toBe(tamperedHtml)
    expect(buildSiteCacheBustUrl('https://hex.vectio.cc/screenshots/hud-3pick.png', '42')).toBe(
      'https://hex.vectio.cc/screenshots/hud-3pick.png?v=42'
    )
    expect(() =>
      buildSiteCacheBustUrl('https://hex.vectio.cc/screenshots/hud-3pick.png', '42&evil=1')
    ).toThrow(/run ID/i)
    expect(siteScript).toContain('buildSiteCacheBustUrl(url, runId)')
    const manualMirror = load(
      readFileSync(new URL('../.github/workflows/sync-mirror.yml', import.meta.url), 'utf8')
    )
    expect(manualMirror.jobs.sync.if).toContain('refs/heads/main')
    expect(
      manualMirror.jobs.sync.steps.find((step) => step.name === 'Checkout main').with.ref
    ).toBe('main')
    const manualMirrorSync = manualMirror.jobs.sync.steps.find(
      (step) => step.name === 'Sync verified release to download mirror'
    )
    expect(manualMirrorSync.run).toBe('node scripts/sync-release-mirror.mjs')
    expect(manualMirrorSync.env.RELEASE_TAG).toContain('inputs.tag')
    expect(manualMirrorSync.env.MIRROR_SSH_KEY).toContain('MIRROR_SSH_KEY')
  })
  it('keeps the CN stats deploy workflow scoped and preserves the signing policy contract', () => {
    const deploy = load(
      readFileSync(new URL('../.github/workflows/deploy-cn-stats.yml', import.meta.url), 'utf8')
    )
    expect(deploy.jobs.verify['runs-on']).toBe('windows-latest')
    expect(deploy.jobs.deploy.needs).toBe('verify')
    expect(deploy.jobs.deploy.if).toContain('refs/heads/main')
    const deployScript = deploy.jobs.deploy.steps.find(
      (step) => step.name === 'Deploy over pinned SSH'
    ).run
    expect(deployScript).toContain('StrictHostKeyChecking=yes')
    expect(deployScript).not.toContain('down -v')
    expect(deployScript).toContain('GITHUB_STEP_SUMMARY')
    expect(deployScript).toContain('printf \'%s\\n\' "$CN_STATS_SSH_KEY"')
    expect(deployScript).toContain(
      'CN stats deployment failed; missing required repository secrets'
    )
    expect(deployScript).toContain('run_id="$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"')
    expect(deployScript).toContain('"prepare $run_id"')
    expect(deployScript).toContain('"upload $run_id" < "$archive_path"')
    expect(deployScript).toContain('"deploy $run_id $CN_STATS_DEPLOY_MODE"')
    expect(deployScript).toContain(
      'trap \'rm -f "$key_path" "$known_hosts_path" "$archive_path"\' EXIT'
    )
    expect(deploy.on.push.paths).toContain('scripts/hexbuddy-cn-stats-deploy-dispatch.sh')
    const deployEnvironment = deploy.jobs.deploy.steps.find(
      (step) => step.name === 'Deploy over pinned SSH'
    ).env
    expect(
      Object.values(deployEnvironment).filter((value) => String(value).includes('secrets.'))
    ).toHaveLength(2)
    expect(deployEnvironment.CN_STATS_SSH_USER).toBe('hexbuddy-cn-deploy')
    expect(deployEnvironment.CN_STATS_DEPLOY_MODE).toBe('systemd')
    const dispatcher = readFileSync(
      new URL('../scripts/hexbuddy-cn-stats-deploy-dispatch.sh', import.meta.url),
      'utf8'
    )
    expect(dispatcher).toContain('Refusing to run as root.')
    expect(dispatcher).toContain('python3 /dev/fd/3 "$stage/payload.tar.gz" 3<<\'PY\'')
    expect(dispatcher).toContain(
      "install_file(os.path.join(compiled_directory, name), os.path.join('/opt/hexbuddy-cn-stats/dist', name))"
    )
    expect(dispatcher).toContain('sudo -n /usr/bin/systemctl restart hexbuddy-cn-stats')
    expect(dispatcher).toContain('exec 8</tmp/.hexbuddy-site-deploy.lock')
    expect(dispatcher).toContain("'site/favicon.png'")
    for (const png of readdirSync(new URL('../site/screenshots', import.meta.url)).filter((name) =>
      name.endsWith('.png')
    )) {
      expect(dispatcher).toContain(`'site/screenshots/${png}'`)
    }
    const caddy = readFileSync(
      new URL('../server/cn-stats/Caddyfile.example', import.meta.url),
      'utf8'
    )
    expect(caddy).toMatch(
      /header Cache-Control "public, max-age=31536000, immutable" \{\s+match status 200 206 304\s+\}/
    )
    expect(caddy).toMatch(
      /header Content-Type application\/gzip \{\s+match status 200 206 304\s+\}/
    )
    const security = readFileSync(new URL('../SECURITY.md', import.meta.url), 'utf8')
    expect(security).toContain('Official Windows release builds are currently unsigned.')
    expect(security).not.toContain('certificate by SignPath Foundation')
    expect(security).toContain('Approver')
  })
  it('keeps CN stats archive members relative and portable from a Windows checkout', () => {
    const deploy = load(
      readFileSync(new URL('../.github/workflows/deploy-cn-stats.yml', import.meta.url), 'utf8')
    )
    const script = deploy.jobs.deploy.steps.find(
      (step) => step.name === 'Deploy over pinned SSH'
    ).run
    const archiveMembers = script.match(/tar -czf "\$archive_path" (.+)/)[1].split(' ')
    const checkout = path.win32.join('C:\\', 'actions', 'checkout')
    for (const member of archiveMembers) {
      const absolute = path.win32.resolve(checkout, member)
      expect(path.win32.relative(checkout, absolute).replace(/\\/g, '/')).toBe(member)
      expect(member).not.toMatch(/secret|\.env|\.db|downloads/)
    }
    expect(archiveMembers).toContain('server/cn-stats/scripts/build.mjs')
    expect(archiveMembers).toContain('server/cn-stats/data/item-catalog.json')
    expect(archiveMembers).toContain('site/index.html')
  })
})

describe('mirror SSH tool selection on Windows', () => {
  const gitRoot = path.win32.join('C:\\', 'Program Files', 'Git')
  const nativeRoot = path.win32.join('C:\\', 'Windows', 'System32', 'OpenSSH')
  const gitBin = path.win32.join(gitRoot, 'usr', 'bin')
  const ssh = path.win32.join(gitBin, 'ssh.exe')
  const scp = path.win32.join(gitBin, 'scp.exe')

  function resolveTools(files, env) {
    return mirrorTools.resolveMirrorSshTools({
      platform: 'win32',
      env,
      pathApi: path.win32,
      exists: (filename) =>
        files.some(
          (file) =>
            path.win32.normalize(file).toLowerCase() ===
            path.win32.normalize(filename).toLowerCase()
        )
    })
  }

  it.each(['cmd', 'bin', path.win32.join('mingw64', 'bin')])(
    'finds the bundled pair through Git %s despite native OpenSSH preceding it',
    (gitDirectory) => {
      const gitCommandDir = path.win32.join(gitRoot, gitDirectory)
      const files = [
        ssh,
        scp,
        path.win32.join(gitCommandDir, 'git.exe'),
        path.win32.join(nativeRoot, 'ssh.exe'),
        path.win32.join(nativeRoot, 'scp.exe')
      ]
      expect(
        resolveTools(files, { Path: [nativeRoot, gitCommandDir].join(path.win32.delimiter) })
      ).toEqual({ ssh, scp })
    }
  )
  it('uses the Git Bash usr bin directory without requiring git.exe there', () => {
    expect(
      resolveTools([ssh, scp], { PATH: [nativeRoot, gitBin].join(path.win32.delimiter) })
    ).toEqual({ ssh, scp })
  })
  it('honors an explicit SSH_BIN and derives its sibling scp.exe', () => {
    expect(resolveTools([ssh, scp], { SSH_BIN: ssh, PATH: nativeRoot })).toEqual({ ssh, scp })
  })
  it('honors a matching explicit SCP_BIN', () => {
    const customScp = path.win32.join(gitRoot, 'custom', 'scp.exe')
    expect(resolveTools([ssh, customScp], { SSH_BIN: ssh, SCP_BIN: customScp })).toEqual({
      ssh,
      scp: customScp
    })
  })
  it('fails clearly when the explicit SSH pair is incomplete', () => {
    expect(() => resolveTools([ssh], { SSH_BIN: ssh })).toThrow(/SSH_BIN|SCP_BIN/)
  })
  it('refuses to fall back to native Windows OpenSSH when Git tools are missing', () => {
    const files = [path.win32.join(nativeRoot, 'ssh.exe'), path.win32.join(nativeRoot, 'scp.exe')]
    expect(() => resolveTools(files, { PATH: nativeRoot })).toThrow(/Git Bash|SSH_BIN/)
  })
  it('requires both Git executables instead of mixing SSH implementations', () => {
    const gitCmd = path.win32.join(gitRoot, 'cmd')
    expect(() => resolveTools([ssh, path.win32.join(gitCmd, 'git.exe')], { PATH: gitCmd })).toThrow(
      /Git Bash|SSH_BIN/
    )
  })
  it('retains system SSH tools on other hosts', () => {
    expect(mirrorTools.resolveMirrorSshTools({ platform: 'darwin', env: {} })).toEqual({
      ssh: 'ssh',
      scp: 'scp'
    })
  })
})
