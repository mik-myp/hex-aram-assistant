import { readFileSync } from 'node:fs'
import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, posix, win32 } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import {
  finalizeNativeSmokeReport,
  isNativeSmokeMainModule,
  runNativeSmoke
} from '../scripts/run-native-smoke.mjs'

const require = createRequire(import.meta.url)
const builderRequire = createRequire(require.resolve('electron-builder/package.json'))
const appRequire = createRequire(builderRequire.resolve('app-builder-lib/package.json'))
const { load } = appRequire('js-yaml')
const { getFileMatchers } = appRequire('./out/fileMatcher.js')

describe.each([
  ['verify-desktop.yml', 'verify'],
  ['build-windows.yml', 'build-windows']
])('Phase 4 OCR build gate in %s', (filename, jobName) => {
  const workflow = load(
    readFileSync(join(import.meta.dirname, '..', '.github', 'workflows', filename), 'utf8')
  )
  const job = workflow.jobs[jobName]
  const steps = job.steps

  it('requires compilation and the shared executable self-test before the production build', () => {
    const nativeBuild = steps.findIndex(
      (step) => step.run === 'node scripts/build-winrt-ocr-helper.mjs --require'
    )
    const selfTest = steps.findIndex(
      (step) => step.run === 'node scripts/packaged-ocr-helper.mjs resources'
    )
    const appBuild = steps.findIndex((step) => step.run === 'pnpm build')
    expect(nativeBuild).toBeGreaterThan(steps.findIndex((step) => step.run === 'pnpm check'))
    expect(selfTest).toBe(nativeBuild + 1)
    expect(appBuild).toBeGreaterThan(selfTest)
    for (const index of [nativeBuild, selfTest]) {
      expect(steps[index].if).toBeUndefined()
      expect(steps[index]['continue-on-error']).toBeUndefined()
    }
  })

  it('checks titlebar layout with native Windows at real resize boundaries and update states', () => {
    const smoke = readFileSync(
      new URL('../tests/native/electron-smoke.ts', import.meta.url),
      'utf8'
    )
    expect(smoke).toContain(
      'titlebar controls remain separated across widths, font scales and update states'
    )
    for (const width of ['980', '1100', '1401', '1500', '1501', '1540'])
      expect(smoke).toContain(width)
    expect(smoke).toContain('刷新选人 HUD…')
    expect(smoke).toContain('v1.1.0-beta.12345678901234567890 已下载·查看替换')
    expect(smoke).toContain('Search text wraps outside titlebar')
  })

  it('keeps Windows-only packaging and requires packaged verification after building the installers', () => {
    expect(job['runs-on']).toBe('windows-latest')
    expect(job.strategy).toBeUndefined()
    const packagedBuild = steps.findIndex((step) => step.run?.includes('electron-builder --win'))
    const packageCheck = steps.findIndex((step) => step.run === 'pnpm test:package')
    expect(packagedBuild).toBeGreaterThan(steps.findIndex((step) => step.run === 'pnpm build'))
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
      defaultSrc: root,
      macroExpander: (value) => value,
      customBuildOptions: build[platform],
      globalOutDir: join(root, 'release')
    })
  }

  it('copies the complete offline seed exactly once on Windows', () => {
    const matchers = resources('win')
    const seed = matchers.filter((matcher) => matcher.from === join(root, 'resources', 'seed-data'))
    expect(seed).toHaveLength(1)
    expect(seed[0].to).toBe(join(root, 'release', 'win', 'resources', 'seed-data'))
    expect(seed[0].patterns).toEqual([]) // Unfiltered directory copy retains every seed asset.
  })

  it('places the helper outside app.asar and only configures Windows packaging', () => {
    const helper = resources('win').filter(
      (matcher) => matcher.from === join(root, 'resources', 'native', 'hexbuddy-ocr.exe')
    )
    expect(helper).toHaveLength(1)
    expect(helper[0].to).toBe(
      join(root, 'release', 'win', 'resources', 'native', 'hexbuddy-ocr.exe')
    )
    expect(build.mac).toBeUndefined()
    expect(build.files).toContain('!resources/native/**/*')
  })
})

describe('native smoke main-module detection', () => {
  const windowsModuleUrl = 'file:///D:/Work/HexBuddy/scripts/run-native-smoke.mjs'
  const windowsOptions = { platform: 'win32', pathApi: win32 }
  const posixModuleUrl = 'file:///work/HexBuddy/scripts/run-native-smoke.mjs'
  const posixOptions = { platform: 'linux', pathApi: posix }

  it.each([undefined, ''])('rejects an empty entry argument (%s)', (argv1) => {
    expect(isNativeSmokeMainModule(argv1, windowsModuleUrl, windowsOptions)).toBe(false)
  })

  it.each([
    String.raw`d:\work\hexbuddy\scripts\run-native-smoke.mjs`,
    'D:/WORK/HexBuddy/scripts/run-native-smoke.mjs',
    String.raw`d:\work\HexBuddy\scripts\..\scripts\run-native-smoke.mjs`
  ])('matches Windows drive, directory case, and separators for %s', (argv1) => {
    expect(isNativeSmokeMainModule(argv1, windowsModuleUrl, windowsOptions)).toBe(true)
  })

  it.each([
    String.raw`e:\work\HexBuddy\scripts\run-native-smoke.mjs`,
    String.raw`d:\work\OtherApp\scripts\run-native-smoke.mjs`
  ])('rejects a different Windows entry path (%s)', (argv1) => {
    expect(isNativeSmokeMainModule(argv1, windowsModuleUrl, windowsOptions)).toBe(false)
  })

  it('matches the same normalized POSIX path', () => {
    expect(
      isNativeSmokeMainModule(
        '/work/HexBuddy/scripts/../scripts/run-native-smoke.mjs',
        posixModuleUrl,
        posixOptions
      )
    ).toBe(true)
  })

  it.each([
    '/work/hexbuddy/scripts/run-native-smoke.mjs',
    '/work/HexBuddy/scripts/Run-native-smoke.mjs'
  ])('keeps POSIX entry paths case-sensitive (%s)', (argv1) => {
    expect(isNativeSmokeMainModule(argv1, posixModuleUrl, posixOptions)).toBe(false)
  })
})

describe('native smoke runner report lifecycle', () => {
  const reportDir = win32.resolve('.qa', 'native-win32-x64')
  const reportPath = win32.resolve(reportDir, 'report.json')
  const completeReport = { runId: 'current-run', completed: true, checks: [{ status: 'passed' }] }

  async function runSmoke({ exitCode = 0, report = completeReport, staleReport, readError } = {}) {
    let diskReport = staleReport
    const remove = vi.fn(async (filename) => {
      if (filename === reportPath) diskReport = undefined
    })
    const launchElectron = vi.fn(async () => {
      if (report !== null) diskReport = report
      return exitCode
    })
    const result = await runNativeSmoke({
      pathApi: win32,
      reportDir,
      runId: 'current-run',
      buildSmoke: async () => {},
      launchElectron,
      fileSystem: {
        mkdir: async () => {},
        rm: remove,
        readFile: async () => {
          if (readError) throw readError
          if (!diskReport) throw new Error('ENOENT: report.json')
          return JSON.stringify(diskReport)
        }
      }
    })
    return { result, remove, launchElectron }
  }

  it('removes the previous Windows report before starting Electron', async () => {
    const { remove, launchElectron } = await runSmoke({ staleReport: completeReport })
    expect(remove).toHaveBeenCalledWith(reportPath, { force: true })
    expect(remove.mock.invocationCallOrder[0]).toBeLessThan(
      launchElectron.mock.invocationCallOrder[0]
    )
    expect(launchElectron).toHaveBeenCalledWith({
      entryPath: win32.resolve('out', 'native-smoke', 'index.cjs'),
      reportDir,
      runId: 'current-run'
    })
  })
  it('cannot accept a leftover report when the child fails to write one', async () => {
    await expect(
      runSmoke({ report: null, staleReport: completeReport, exitCode: 7 })
    ).rejects.toThrow(/exitCode=7/)
  })
  it('includes the child exit code when report parsing fails', async () => {
    await expect(
      runSmoke({ exitCode: 9, readError: new SyntaxError('invalid JSON') })
    ).rejects.toThrow(/exitCode=9/)
  })
  it('rejects a nonzero child exit even when its report claims completion', async () => {
    await expect(runSmoke({ exitCode: 13 })).rejects.toThrow(/exitCode=13/)
  })
  it('keeps the child exit code alongside reported failures', async () => {
    const report = {
      ...completeReport,
      completed: false,
      checks: [{ status: 'failed', detail: 'renderer failure' }]
    }
    await expect(runSmoke({ exitCode: 1, report })).rejects.toThrow(/exitCode=1.*renderer failure/s)
  })
  it('accepts a completed report from the current successful child', async () => {
    const { result } = await runSmoke()
    expect(result).toEqual({ nativeSmoke: completeReport.checks, report: reportPath })
  })
  it('rejects a stale run ID even when the child exits successfully', () => {
    expect(() =>
      finalizeNativeSmokeReport(completeReport, { exitCode: 0, runId: 'next-run' })
    ).toThrow(/exitCode=0/)
  })
  it('rejects an incomplete report with no failed checks', () => {
    expect(() =>
      finalizeNativeSmokeReport(
        { ...completeReport, completed: false },
        { exitCode: 0, runId: 'current-run' }
      )
    ).toThrow(/did not complete/)
  })

  it.each([
    ['LF', '\n'],
    ['CRLF', '\r\n']
  ])('imports the %s script without building or launching Electron', async (_label, lineEnding) => {
    const temporary = await mkdtemp(join(tmpdir(), 'hexbuddy-native-import-'))
    try {
      const scriptsDir = join(temporary, 'scripts')
      const scriptPath = join(scriptsDir, 'run-native-smoke.mjs')
      await mkdir(scriptsDir)
      const source = readFileSync(
        new URL('../scripts/run-native-smoke.mjs', import.meta.url),
        'utf8'
      )
      await writeFile(scriptPath, source.replace(/\r?\n/g, lineEnding))
      await writeFile(join(temporary, 'package.json'), JSON.stringify({ dependencies: {} }))
      const probe = `
        const smoke = await import(process.argv[2])
        if (typeof smoke.runNativeSmoke !== 'function') throw new Error('Missing runner export')
        const report = { runId: 'import-check', completed: true, checks: [] }
        if (smoke.finalizeNativeSmokeReport(report, { exitCode: 0, runId: report.runId }) !== report) {
          throw new Error('Report finalization failed')
        }
        console.log('Imported without native side effects')
      `
      const result = spawnSync(
        process.execPath,
        ['--input-type=module', '-e', probe, 'import-probe', pathToFileURL(scriptPath).href],
        { cwd: temporary, encoding: 'utf8', timeout: 10_000 }
      )
      expect(result.error).toBeUndefined()
      expect(result.status, result.stderr).toBe(0)
      expect(result.stdout.trim()).toBe('Imported without native side effects')
      expect((await readdir(temporary)).sort()).toEqual(['package.json', 'scripts'])
    } finally {
      await rm(temporary, { recursive: true, force: true })
    }
  })
})
