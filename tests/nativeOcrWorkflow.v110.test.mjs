import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const builderRequire = createRequire(require.resolve('electron-builder/package.json'))
const appRequire = createRequire(builderRequire.resolve('app-builder-lib/package.json'))
const { load } = appRequire('js-yaml')
const { getFileMatchers } = appRequire('./out/fileMatcher.js')

describe.each([
  ['verify-desktop.yml', 'verify'],
  ['build-windows.yml', 'build-windows']
])('Phase 4 OCR build gate in %s', (filename, jobName) => {
  const workflow = load(readFileSync(join(import.meta.dirname, '..', '.github', 'workflows', filename), 'utf8'))
  const job = workflow.jobs[jobName]
  const steps = job.steps

  it('requires compilation and the shared executable self-test before the production build', () => {
    const nativeBuild = steps.findIndex(step => step.run === 'node scripts/build-winrt-ocr-helper.mjs --require')
    const selfTest = steps.findIndex(step => step.run === 'node scripts/packaged-ocr-helper.mjs resources')
    const appBuild = steps.findIndex(step => step.run === 'pnpm build')
    expect(nativeBuild).toBeGreaterThan(steps.findIndex(step => step.run === 'pnpm check'))
    expect(selfTest).toBe(nativeBuild + 1)
    expect(appBuild).toBeGreaterThan(selfTest)
    for (const index of [nativeBuild, selfTest]) {
      expect(steps[index].if).toBeUndefined()
      expect(steps[index]['continue-on-error']).toBeUndefined()
    }
  })

  it('keeps Windows-only packaging and requires packaged verification after building the installers', () => {
    expect(job['runs-on']).toBe('windows-latest')
    expect(job.strategy).toBeUndefined()
    const packagedBuild = steps.findIndex(step => step.run?.includes('electron-builder --win'))
    const packageCheck = steps.findIndex(step => step.run === 'pnpm test:package')
    expect(packagedBuild).toBeGreaterThan(steps.findIndex(step => step.run === 'pnpm build'))
    expect(packageCheck).toBeGreaterThan(packagedBuild)
    expect(steps[packageCheck].if).toBeUndefined()
    expect(steps[packageCheck]['continue-on-error']).toBeUndefined()
  })
})

describe('effective electron-builder platform resources', () => {
  const root = join(import.meta.dirname, '..')
  const { build } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  function resources(platform) {
    return getFileMatchers(build, 'extraResources', join(root, 'release', platform, 'resources'), {
      defaultSrc: root, macroExpander: value => value, customBuildOptions: build[platform], globalOutDir: join(root, 'release')
    })
  }

  it.each(['win', 'mac'])('copies the complete offline seed exactly once on %s', platform => {
    const matchers = resources(platform)
    const seed = matchers.filter(matcher => matcher.from === join(root, 'resources', 'seed-data'))
    expect(seed).toHaveLength(1)
    expect(seed[0].to).toBe(join(root, 'release', platform, 'resources', 'seed-data'))
    expect(seed[0].patterns).toEqual([]) // Unfiltered directory copy retains every seed asset.
  })

  it('places the helper outside app.asar on Windows and excludes it from macOS resources', () => {
    const helper = resources('win').filter(matcher => matcher.from === join(root, 'resources', 'native', 'hexbuddy-ocr.exe'))
    expect(helper).toHaveLength(1)
    expect(helper[0].to).toBe(join(root, 'release', 'win', 'resources', 'native', 'hexbuddy-ocr.exe'))
    expect(resources('mac').some(matcher => matcher.from.endsWith('hexbuddy-ocr.exe'))).toBe(false)
    expect(build.files).toContain('!resources/native/**/*')
  })
})
