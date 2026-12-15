import { readFileSync } from 'node:fs'
import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import { join, win32 } from 'node:path'
import { pathToFileURL } from 'node:url'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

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

  it('copies the complete offline seed exactly once on Windows', () => {
    const matchers = resources('win')
    const seed = matchers.filter(matcher => matcher.from === join(root, 'resources', 'seed-data'))
    expect(seed).toHaveLength(1)
    expect(seed[0].to).toBe(join(root, 'release', 'win', 'resources', 'seed-data'))
    expect(seed[0].patterns).toEqual([]) // Unfiltered directory copy retains every seed asset.
  })

  it('places the helper outside app.asar and only configures Windows packaging', () => {
    const helper = resources('win').filter(matcher => matcher.from === join(root, 'resources', 'native', 'hexbuddy-ocr.exe'))
    expect(helper).toHaveLength(1)
    expect(helper[0].to).toBe(join(root, 'release', 'win', 'resources', 'native', 'hexbuddy-ocr.exe'))
    expect(build.mac).toBeUndefined()
    expect(build.files).toContain('!resources/native/**/*')
  })
})

describe('native smoke runner report lifecycle', () => {
  const source = readFileSync(new URL('../scripts/run-native-smoke.mjs', import.meta.url), 'utf8')
    .replace(/^import .*\n/gm, '').replace('import.meta.url', JSON.stringify('file:///native-smoke.mjs'))
  const reportPath = win32.resolve('.qa', 'native-win32-x64', 'report.json')
  const completeReport = { runId: 'current-run', completed: true, checks: [{ status: 'passed' }] }

  async function runSmoke({ exitCode = 0, report = completeReport, staleReport, readError } = {}) {
    let diskReport = staleReport
    const processState = { platform: 'win32', arch: 'x64', env: {}, exitCode: undefined }
    const remove = vi.fn(async filename => {
      if (filename === reportPath) diskReport = undefined
    })
    const spawn = vi.fn(() => {
      const child = new EventEmitter()
      queueMicrotask(() => {
        if (report !== null) diskReport = report
        child.emit('exit', exitCode, null)
      })
      return child
    })
    await runInNewContext(`(async () => { ${source} })()`, {
      process: processState, console: { log: vi.fn() }, spawn,
      randomUUID: () => 'current-run', mkdir: async () => {}, rm: remove,
      readFile: async () => {
        if (readError) throw readError
        if (!diskReport) throw new Error('ENOENT: report.json')
        return JSON.stringify(diskReport)
      },
      createRequire: () => () => 'electron', builtinModules: [],
      resolve: win32.resolve, pathToFileURL, build: async () => {}, packageJson: { dependencies: {} }
    })
    return { processState, remove, spawn }
  }

  it('removes the previous Windows report before starting Electron', async () => {
    const { remove, spawn } = await runSmoke({ staleReport: completeReport })
    expect(remove).toHaveBeenCalledWith(reportPath, { force: true })
    expect(remove.mock.invocationCallOrder[0]).toBeLessThan(spawn.mock.invocationCallOrder[0])
  })
  it('cannot accept a leftover report when the child fails to write one', async () => {
    await expect(runSmoke({ report: null, staleReport: completeReport, exitCode: 7 })).rejects.toThrow(/exitCode=7/)
  })
  it('includes the child exit code when report parsing fails', async () => {
    await expect(runSmoke({ exitCode: 9, readError: new SyntaxError('invalid JSON') })).rejects.toThrow(/exitCode=9/)
  })
  it('rejects a nonzero child exit even when its report claims completion', async () => {
    await expect(runSmoke({ exitCode: 13 })).rejects.toThrow(/exitCode=13/)
  })
  it('keeps the child exit code alongside reported failures', async () => {
    const report = { ...completeReport, completed: false, checks: [{ status: 'failed', detail: 'renderer failure' }] }
    await expect(runSmoke({ exitCode: 1, report })).rejects.toThrow(/exitCode=1.*renderer failure/s)
  })
  it('accepts a completed report from the current successful child', async () => {
    const { processState } = await runSmoke()
    expect(processState.exitCode).toBe(0)
  })
})
