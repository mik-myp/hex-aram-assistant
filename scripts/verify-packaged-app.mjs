import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, normalize, resolve } from 'node:path'
import { PRODUCTION_ENTRIES, verifyPackagedEntries } from './packaged-entries.mjs'
import { verifyPackagedOcrHelper } from './packaged-ocr-helper.mjs'

const root = resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const builderRequire = createRequire(require.resolve('electron-builder/package.json'))
const appLibRequire = createRequire(builderRequire.resolve('app-builder-lib/package.json'))
const asar = appLibRequire('@electron/asar')
const mac = process.platform === 'darwin'
if (!mac && process.platform !== 'win32')
  throw new Error('Packaged QA currently supports macOS and Windows')
const cliArgs = process.argv.slice(2)
let customReportPath = null
const positionalArgs = []
for (let i = 0; i < cliArgs.length; i++) {
  if (cliArgs[i] === '--report' && cliArgs[i + 1]) {
    customReportPath = resolve(cliArgs[++i])
  } else {
    positionalArgs.push(cliArgs[i])
  }
}
const packageDir = resolve(
  positionalArgs[0] ||
    (mac
      ? join(
          root,
          'release',
          process.arch === 'x64' ? 'mac' : `mac-${process.arch}`,
          'HexBuddy.app'
        )
      : join(root, 'release', 'win-unpacked'))
)
const resources = join(packageDir, ...(mac ? ['Contents', 'Resources'] : ['resources']))
const executable = join(packageDir, ...(mac ? ['Contents', 'MacOS', 'HexBuddy'] : ['HexBuddy.exe']))
const archive = join(resources, 'app.asar')
const reportPath =
  customReportPath ||
  join(root, '.qa', `package-${process.platform}-${process.arch}`, 'report.json')
const temporary = await mkdtemp(join(tmpdir(), 'hexbuddy-packaged-'))
const checks = []
try {
  const files = verifyPackagedEntries(asar.listPackage(archive))
  for (const file of PRODUCTION_ENTRIES) {
    assert.deepEqual(
      asar.extractFile(archive, normalize(file.slice(1))),
      await readFile(join(root, file.slice(1))),
      `Packaged entry is stale: ${file}`
    )
  }
  const nodes = files.filter((file) => file.endsWith('.node'))
  assert.ok(
    nodes.some((file) => file.includes('koffi')),
    'Koffi native library is missing'
  )
  for (const file of nodes)
    assert.ok(
      (await stat(join(`${archive}.unpacked`, file.slice(1)))).isFile(),
      `Native library not unpacked: ${file}`
    )
  for (const file of ['seed-bundle.json', 'augment-icon-fingerprints.json']) {
    const packagedSeed = await readFile(join(resources, 'seed-data', file))
    assert.deepEqual(
      packagedSeed,
      await readFile(join(root, 'resources', 'seed-data', file)),
      `Offline data differs: ${file}`
    )
  }
  const source = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  const packaged = JSON.parse(asar.extractFile(archive, 'package.json').toString())
  assert.equal(packaged.version, source.version)
  checks.push({
    name: 'production entries, unpacked native library, offline seed and QA exclusion',
    status: 'passed'
  })

  if (process.platform === 'win32') {
    const helper = await verifyPackagedOcrHelper(resources)
    checks.push({ name: 'packaged WinRT OCR helper self-test', status: 'passed', ...helper })
  }

  const probePath = join(temporary, 'probe.cjs')
  await writeFile(
    probePath,
    `
    const assert = require('node:assert/strict');
    const appRequire = require('node:module').createRequire(${JSON.stringify(join(archive, 'package.json'))});
    const koffi = appRequire('koffi');
    assert.equal(typeof koffi.load, 'function');
    assert.equal(process.versions.electron, ${JSON.stringify(require('electron/package.json').version)});
    console.log('HEXBUDDY_PACKAGED_QA=' + JSON.stringify({
      electron: process.versions.electron, node: process.versions.node,
      platform: process.platform, arch: process.arch, koffi: koffi.version
    }));
  `
  )
  const result = spawnSync(executable, [probePath], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    encoding: 'utf8',
    timeout: 30_000
  })
  if (result.error) throw result.error
  assert.equal(result.status, 0, `Packaged native load failed: ${result.stderr}`)
  const output = result.stdout
    .split(/\r?\n/)
    .find((line) => line.startsWith('HEXBUDDY_PACKAGED_QA='))
  assert.ok(output, `Packaged executable did not report native load success: ${result.stdout}`)
  checks.push({
    name: 'packaged Electron executable loads its packaged Koffi library',
    status: 'passed',
    runtime: JSON.parse(output.slice('HEXBUDDY_PACKAGED_QA='.length))
  })
} catch (error) {
  checks.push({ name: 'packaged verification', status: 'failed', detail: String(error) })
  process.exitCode = 1
} finally {
  const report = { packageDir, checks }
  await mkdir(dirname(reportPath), { recursive: true })
  await writeFile(reportPath, JSON.stringify(report, null, 2))
  await rm(temporary, { recursive: true, force: true })
  console.log(JSON.stringify(report, null, 2))
}
