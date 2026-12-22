import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Official references, checked 2026-12-07:
// https://github.com/microsoft/vswhere/wiki/Find-VC
// https://learn.microsoft.com/cpp/build/building-on-the-command-line
// https://learn.microsoft.com/cpp/build/reference/md-mt-ld-use-run-time-library
// https://learn.microsoft.com/cpp/build/reference/fe-name-exe-file
// https://learn.microsoft.com/cpp/build/reference/fo-object-file-name
// https://learn.microsoft.com/windows/apps/develop/cpp-winrt/get-started
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const VSWHERE_ARGS = Object.freeze([
  '-latest',
  '-products',
  '*',
  '-requires',
  'Microsoft.VisualStudio.Component.VC.Tools.x86.x64',
  '-property',
  'installationPath',
  '-utf8'
])

export function getBuildMode(platform, required = false) {
  if (platform === 'win32') return 'build'
  if (required)
    throw new Error('Native WinRT OCR helper requires Windows (win32) with MSVC and a Windows SDK')
  return 'skip'
}

export function resolveBuildPaths(projectRoot, pathApi = path) {
  const project = pathApi.resolve(projectRoot)
  const outputDir = pathApi.join(project, 'resources', 'native')
  return {
    root: project,
    source: pathApi.join(project, 'native', 'winrt-ocr', 'main.cpp'),
    outputDir,
    output: pathApi.join(outputDir, 'hexbuddy-ocr.exe'),
    object: pathApi.join(outputDir, 'hexbuddy-ocr.obj'),
    pdb: pathApi.join(outputDir, 'hexbuddy-ocr.pdb')
  }
}

export function resolveVswherePath(env = process.env, pathApi = path) {
  const programFiles = env['ProgramFiles(x86)'] || env.ProgramFiles
  return programFiles
    ? pathApi.join(programFiles, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe')
    : 'vswhere.exe'
}

export function resolveVcvars64Path({ override, installationPath, pathApi = path } = {}) {
  if (override?.trim()) return pathApi.resolve(override.trim())
  if (!installationPath?.trim())
    throw new Error(
      'Visual Studio C++ Build Tools not found; install MSVC x64 and a Windows SDK or set VCVARS64_PATH'
    )
  return pathApi.join(installationPath.trim(), 'VC', 'Auxiliary', 'Build', 'vcvars64.bat')
}

export function buildCompilerArgs(paths) {
  return [
    '/nologo',
    '/std:c++20',
    '/EHsc',
    '/O2',
    '/MT',
    '/W4',
    '/utf-8',
    '/DUNICODE',
    '/D_UNICODE',
    '/DWIN32_LEAN_AND_MEAN',
    '/DNOMINMAX',
    paths.source,
    `/Fo${paths.object}`,
    `/Fd${paths.pdb}`,
    `/Fe:${paths.output}`,
    '/link',
    'windowsapp.lib',
    '/INCREMENTAL:NO'
  ]
}

export function buildVcvarsCommand(vcvars64) {
  // CALL expands percent signs twice. Fail explicitly instead of silently mangling a toolchain path.
  // Delayed expansion is disabled, so exclamation marks, spaces, Unicode, & and parentheses stay literal.
  if (/["%\r\n\0]/.test(vcvars64))
    throw new Error('VCVARS64_PATH contains unsupported cmd.exe characters')
  return ['/d', '/u', '/v:off', '/s', '/c', `"call "${vcvars64}" >nul && set"`]
}

export function parseVcvarsEnvironment(output) {
  const entries = new Map()
  for (const line of output.split(/\r?\n/)) {
    const separator = line.indexOf('=')
    // Ignore cmd.exe's per-drive pseudo variables (=C:=...), which cannot be passed to spawn.
    if (separator <= 0) continue
    const name = line.slice(0, separator)
    entries.set(name.toUpperCase(), [name, line.slice(separator + 1)])
  }
  const values = [...entries.values()]
  if (!entries.get('PATH')?.[1]) throw new Error('vcvars64.bat did not provide a compiler PATH')
  return Object.fromEntries(values)
}

function requireSuccess(result, label) {
  if (result.error) throw new Error(`${label}: ${result.error.message}`)
  if (result.status !== 0) {
    throw new Error(
      `${label} failed (exit ${result.status ?? result.signal ?? 'unknown'})${result.stderr ? `: ${result.stderr.trim()}` : ''}`
    )
  }
}

export function buildWinrtOcrHelper({
  platform = process.platform,
  required = false,
  projectRoot = root,
  env = process.env,
  pathApi = path,
  run = spawnSync,
  fsApi = { existsSync, mkdirSync, rmSync, statSync }
} = {}) {
  if (getBuildMode(platform, required) === 'skip') return { skipped: true }
  const paths = resolveBuildPaths(projectRoot, pathApi)
  let vcvars64
  if (env.VCVARS64_PATH?.trim()) {
    vcvars64 = resolveVcvars64Path({ override: env.VCVARS64_PATH, pathApi })
  } else {
    const location = run(resolveVswherePath(env, pathApi), [...VSWHERE_ARGS], {
      encoding: 'utf8',
      env,
      windowsHide: true,
      timeout: 30_000
    })
    requireSuccess(
      location,
      'vswhere.exe (install Visual Studio C++ Build Tools or set VCVARS64_PATH)'
    )
    vcvars64 = resolveVcvars64Path({ installationPath: location.stdout, pathApi })
  }
  if (!fsApi.existsSync(vcvars64)) throw new Error(`vcvars64.bat not found: ${vcvars64}`)
  // Capture only cmd's Unicode SET output, then spawn cl.exe directly: source/output paths
  // are argument-array values and never interpreted as shell commands.
  const setup = run(env.ComSpec || 'cmd.exe', buildVcvarsCommand(vcvars64), {
    encoding: 'utf16le',
    env,
    windowsHide: true,
    windowsVerbatimArguments: true,
    timeout: 30_000
  })
  requireSuccess(setup, 'vcvars64.bat')
  const compilerEnv = parseVcvarsEnvironment(setup.stdout)
  fsApi.mkdirSync(paths.outputDir, { recursive: true })
  fsApi.rmSync(paths.output, { force: true })
  try {
    const compiled = run('cl.exe', buildCompilerArgs(paths), {
      cwd: paths.root,
      env: compilerEnv,
      stdio: 'inherit',
      windowsHide: true,
      timeout: 120_000
    })
    requireSuccess(compiled, 'cl.exe')
    const artifact = fsApi.statSync(paths.output)
    if (!artifact.isFile() || artifact.size <= 0)
      throw new Error('MSVC did not produce a non-empty hexbuddy-ocr.exe')
    return { skipped: false, outputPath: paths.output }
  } catch (error) {
    fsApi.rmSync(paths.output, { force: true })
    throw error
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2)
    if (args.some((arg) => arg !== '--require'))
      throw new Error('Usage: node scripts/build-winrt-ocr-helper.mjs [--require]')
    const result = buildWinrtOcrHelper({ required: args.includes('--require') })
    console.log(
      result.skipped
        ? '[ocr-native] Skipped: compilation requires Windows (win32).'
        : `[ocr-native] Built ${result.outputPath}`
    )
  } catch (error) {
    console.error(`[ocr-native] ${error.message}`)
    process.exitCode = 1
  }
}
