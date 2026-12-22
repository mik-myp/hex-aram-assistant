import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rm } from 'node:fs/promises'
import { builtinModules, createRequire } from 'node:module'
import { type as hostType } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import packageJson from '../package.json' with { type: 'json' }

const require = createRequire(import.meta.url)

export function isNativeSmokeMainModule(
  argv1,
  moduleUrl,
  { platform = process.platform, pathApi = platform === 'win32' ? path.win32 : path } = {}
) {
  if (!argv1) return false

  const normalize = (value) => {
    const resolved = pathApi.resolve(value)
    return platform === 'win32' ? resolved.replace(/\\/g, '/').toLowerCase() : resolved
  }

  return normalize(argv1) === normalize(fileURLToPath(moduleUrl, { windows: platform === 'win32' }))
}

export function finalizeNativeSmokeReport(report, { exitCode, runId }) {
  const failures = report.checks.filter((item) => item.status === 'failed')
  if (exitCode !== 0 || report.runId !== runId || !report.completed || failures.length) {
    throw new Error(
      `Native smoke did not complete (exitCode=${exitCode}): ${JSON.stringify(failures)}`
    )
  }
  return report
}

async function buildNativeSmoke(config) {
  const { build } = await import('vite')
  return build(config)
}

function launchNativeSmoke({ entryPath, reportDir, runId }) {
  const env = { ...process.env, HEXBUDDY_QA_DIR: reportDir, HEXBUDDY_QA_RUN_ID: runId }
  delete env.ELECTRON_RUN_AS_NODE
  return new Promise((resolveExit, reject) => {
    const child = spawn(require('electron'), [entryPath], {
      env,
      stdio: 'inherit',
      timeout: 90_000
    })
    child.once('error', reject)
    child.once('exit', (code, signal) => {
      if (signal) reject(new Error(`Native smoke terminated (exitCode=${code}, signal=${signal})`))
      else resolveExit(code ?? 1)
    })
  })
}

export async function runNativeSmoke({
  pathApi = path,
  buildDir = pathApi.resolve('out', 'native-smoke'),
  reportDir = pathApi.resolve('.qa', `native-${process.platform}-${process.arch}`),
  runId = randomUUID(),
  buildSmoke = buildNativeSmoke,
  launchElectron = launchNativeSmoke,
  fileSystem = { mkdir, readFile, rm }
} = {}) {
  const reportPath = pathApi.resolve(reportDir, 'report.json')
  await fileSystem.mkdir(reportDir, { recursive: true })
  try {
    await fileSystem.rm(reportPath, { force: true })
    await buildSmoke({
      configFile: false,
      resolve: { alias: { '@shared': pathApi.resolve('src', 'shared') } },
      define: {
        __dirname: JSON.stringify(pathApi.resolve('out', 'main')),
        'import.meta.url': JSON.stringify(
          pathToFileURL(pathApi.resolve('out', 'main', 'index.js')).href
        )
      },
      build: {
        outDir: buildDir,
        lib: {
          entry: pathApi.resolve('tests', 'native', 'electron-smoke.ts'),
          formats: ['cjs'],
          fileName: () => 'index.cjs'
        },
        rolldownOptions: {
          external: [
            'electron',
            ...builtinModules,
            /^node:/,
            ...Object.keys(packageJson.dependencies)
          ]
        }
      }
    })
    const exitCode = await launchElectron({
      entryPath: pathApi.resolve(buildDir, 'index.cjs'),
      reportDir,
      runId
    })
    let report
    try {
      report = JSON.parse(await fileSystem.readFile(reportPath, 'utf8'))
    } catch (error) {
      throw new Error(
        `Native smoke report could not be read (exitCode=${exitCode}): ${String(error)}`,
        { cause: error }
      )
    }
    finalizeNativeSmokeReport(report, { exitCode, runId })
    return { nativeSmoke: report.checks, report: reportPath }
  } finally {
    await fileSystem.rm(buildDir, { recursive: true, force: true })
  }
}

if (
  isNativeSmokeMainModule(process.argv[1], import.meta.url, {
    platform: hostType() === 'Windows_NT' ? 'win32' : 'posix'
  })
) {
  console.log(JSON.stringify(await runNativeSmoke(), null, 2))
}
