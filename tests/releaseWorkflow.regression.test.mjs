import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { verifyReleaseVersion } from '../scripts/verify-release-version.mjs'
import { buildReleaseBody } from '../scripts/extract-changelog.mjs'

const require = createRequire(import.meta.url)
const builderRequire = createRequire(require.resolve('electron-builder/package.json'))
const appRequire = createRequire(builderRequire.resolve('app-builder-lib/package.json'))
const { load } = appRequire('js-yaml')
const workflow = load(readFileSync(new URL('../.github/workflows/build-windows.yml', import.meta.url), 'utf8'))
const steps = workflow.jobs['build-windows'].steps

describe('release workflow safety contracts', () => {
  it('rejects a mismatching or invalid tag before release-note extraction and building', () => {
    expect(() => verifyReleaseVersion('v0.5.3', '0.5.3')).not.toThrow()
    for (const tag of [undefined, '', 'v0.5.2', 'v0.5.3-beta.1', 'v0.5.3\n']) {
      expect(() => verifyReleaseVersion(tag, '0.5.3')).toThrow()
    }
    const versionGuard = steps.findIndex(step => step.run === 'node scripts/verify-release-version.mjs')
    expect(versionGuard).toBeGreaterThanOrEqual(0)
    expect(versionGuard).toBeLessThan(steps.findIndex(step => step.run === 'pnpm check'))
  })
  it('BUG-022 gates publishing on checks, audit, real native smoke and the actual packaged output', () => {
    const publish = steps.findIndex(step => step.uses?.startsWith('softprops/action-gh-release@'))
    expect(publish).toBeGreaterThan(0)
    for (const command of ['pnpm check', 'pnpm audit:deps', 'pnpm build', 'pnpm test:native', 'pnpm test:package', 'pnpm test:install']) {
      const index = steps.findIndex(step => step.run === command)
      expect(index, command).toBeGreaterThanOrEqual(0)
      expect(index, command).toBeLessThan(publish)
      expect(steps[index]['continue-on-error']).not.toBe(true)
      expect(steps[index].if).toBeUndefined()
    }
    const packageIndex = steps.findIndex(step => step.run?.includes('electron-builder --win'))
    const packageCheck = steps.findIndex(step => step.run === 'pnpm test:package')
    expect(packageIndex).toBeGreaterThan(steps.findIndex(step => step.run === 'pnpm test:native'))
    expect(packageIndex).toBeLessThan(packageCheck)
    expect(steps[packageIndex].run).toContain('--publish never')
    expect(steps.findIndex(step => step.run === 'pnpm test:install')).toBeGreaterThan(packageCheck)
    expect(steps.some(step => step.run?.includes('fetch-seed'))).toBe(false)
  })
  it('BUG-023 uses a short-circuit check command instead of multiple unguarded PowerShell commands', () => {
    expect(steps.some(step => step.run === 'pnpm check')).toBe(true)
    expect(steps.some(step => /pnpm check:arch\s+pnpm typecheck/.test(step.run ?? ''))).toBe(false)
    const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
    expect(manifest.scripts.check).toBe('pnpm check:arch && pnpm typecheck && pnpm test')
  })
  it('publishes tag builds as stable releases and promotes them to latest', () => {
    const publish = steps.find(step => step.uses?.startsWith('softprops/action-gh-release@'))
    expect(publish.name).toBe('Publish GitHub stable release')
    expect(publish.with.prerelease).toBe(false)
    expect(publish.with.make_latest).toBe(true)
  })
  it('refuses to publish an empty version section without falling back to Unreleased', () => {
    const md = '## [Unreleased]\n- pending\n\n## [v0.6.2] - 2026-12-01\n\n## [v0.6.1] - 2026-12-01\n- ok\n'
    expect(() => buildReleaseBody(md, 'v0.6.2')).toThrow(/empty/i)
  })
  it('enforces Windows-only verification in verify-desktop.yml and pre-commit hook', () => {
    const verifyWorkflow = load(readFileSync(new URL('../.github/workflows/verify-desktop.yml', import.meta.url), 'utf8'))
    expect(verifyWorkflow.jobs.verify['runs-on']).toBe('windows-latest')
    expect(verifyWorkflow.jobs.verify.strategy).toBeUndefined()
    const hook = readFileSync(new URL('../.githooks/pre-commit', import.meta.url), 'utf8')
    expect(hook).toContain('pnpm check:win')
  })
})
