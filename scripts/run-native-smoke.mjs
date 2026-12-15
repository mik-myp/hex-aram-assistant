import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { builtinModules } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'vite'
import packageJson from '../package.json' with { type: 'json' }

const require = createRequire(import.meta.url)
const buildDir = resolve('out/native-smoke')
const reportDir = resolve('.qa', `native-${process.platform}-${process.arch}`)
const reportPath = resolve(reportDir, 'report.json')
const runId = randomUUID()
await mkdir(reportDir, { recursive: true })
try {
  await rm(reportPath, { force: true })
  await build({
    configFile: false,
    resolve: { alias: { '@shared': resolve('src/shared') } },
    define: {
      __dirname: JSON.stringify(resolve('out/main')),
      'import.meta.url': JSON.stringify(pathToFileURL(resolve('out/main/index.js')).href)
    },
    build: {
      outDir: buildDir,
      lib: { entry: resolve('tests/native/electron-smoke.ts'), formats: ['cjs'], fileName: () => 'index.cjs' },
      rolldownOptions: { external: ['electron', ...builtinModules, /^node:/, ...Object.keys(packageJson.dependencies)] }
    }
  })
  const env = { ...process.env, HEXBUDDY_QA_DIR: reportDir, HEXBUDDY_QA_RUN_ID: runId }
  delete env.ELECTRON_RUN_AS_NODE
  const exitCode = await new Promise((resolveExit, reject) => {
    const child = spawn(require('electron'), [resolve(buildDir, 'index.cjs')], {
      env, stdio: 'inherit', timeout: 90_000
    })
    child.once('error', reject)
    child.once('exit', (code, signal) => {
      if (signal) reject(new Error(`Native smoke terminated (exitCode=${code}, signal=${signal})`))
      else resolveExit(code ?? 1)
    })
  })
  let report
  try {
    report = JSON.parse(await readFile(reportPath, 'utf8'))
  } catch (error) {
    throw new Error(`Native smoke report could not be read (exitCode=${exitCode}): ${String(error)}`, { cause: error })
  }
  const failures = report.checks.filter((item) => item.status === 'failed')
  if (exitCode !== 0 || report.runId !== runId || !report.completed || failures.length) {
    throw new Error(`Native smoke did not complete (exitCode=${exitCode}): ${JSON.stringify(failures)}`)
  }
  console.log(JSON.stringify({ nativeSmoke: report.checks, report: reportPath }, null, 2))
  process.exitCode = exitCode
} finally {
  // This directory must not be included by the application's out/**/* packaging rule.
  await rm(buildDir, { recursive: true, force: true })
}
