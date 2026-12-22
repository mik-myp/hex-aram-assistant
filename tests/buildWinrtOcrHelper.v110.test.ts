import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
// @ts-expect-error Standalone JavaScript build tool has no application dependency.
import * as ocrBuild from '../scripts/build-winrt-ocr-helper.mjs'

const {
  buildCompilerArgs,
  buildVcvarsCommand,
  buildWinrtOcrHelper,
  getBuildMode,
  parseVcvarsEnvironment,
  resolveBuildPaths,
  resolveVcvars64Path,
  resolveVswherePath,
  VSWHERE_ARGS
} = ocrBuild

const projectRoot = 'D:\\项目 & tools\\Hex Buddy'
const installationPath = 'C:\\Program Files\\Microsoft Visual Studio\\2022\\BuildTools'
const vcvars64 = path.win32.join(installationPath, 'VC', 'Auxiliary', 'Build', 'vcvars64.bat')
const paths = resolveBuildPaths(projectRoot, path.win32)

interface CommandResult {
  status: number | null
  stdout: string
  stderr: string
  error?: Error
  signal?: string
}

function fixture(override = false) {
  const env = {
    'ProgramFiles(x86)': 'C:\\Program Files (x86)',
    ComSpec: 'C:\\Windows\\System32\\cmd.exe',
    ...(override ? { VCVARS64_PATH: vcvars64 } : {})
  }
  const fsApi = {
    existsSync: vi.fn(() => true),
    mkdirSync: vi.fn(),
    rmSync: vi.fn(),
    statSync: vi.fn((): { isFile(): boolean; size: number } => ({ isFile: () => true, size: 1024 }))
  }
  const run = vi.fn((command: string): CommandResult => {
    if (command === 'cl.exe') return { status: 0, stdout: '', stderr: '' }
    if (command === env.ComSpec)
      return {
        status: 0,
        stdout: 'Path=C:\\MSVC\\bin\r\nINCLUDE=C:\\SDK\\include\r\nLIB=C:\\SDK\\lib\r\n',
        stderr: ''
      }
    return { status: 0, stdout: `${installationPath}\r\n`, stderr: '' }
  })
  const options = {
    platform: 'win32',
    required: true,
    projectRoot,
    env,
    pathApi: path.win32,
    run,
    fsApi
  }
  return { options, env, fsApi, run }
}

describe('WinRT OCR build pure functions with path.win32', () => {
  it('normalizes a drive path and places every compiler artifact in resources/native', () => {
    expect(resolveBuildPaths(path.win32.join(projectRoot, 'sub', '..'), path.win32)).toEqual({
      root: projectRoot,
      source: path.win32.join(projectRoot, 'native', 'winrt-ocr', 'main.cpp'),
      outputDir: path.win32.join(projectRoot, 'resources', 'native'),
      output: path.win32.join(projectRoot, 'resources', 'native', 'hexbuddy-ocr.exe'),
      object: path.win32.join(projectRoot, 'resources', 'native', 'hexbuddy-ocr.obj'),
      pdb: path.win32.join(projectRoot, 'resources', 'native', 'hexbuddy-ocr.pdb')
    })
  })

  it('preserves UNC shares and literal shell characters in source/output paths', () => {
    const unc = '\\\\build-host\\共享\\100% OCR! (x64)'
    const resolved = resolveBuildPaths(unc, path.win32)
    expect(resolved.root).toBe(unc)
    expect(path.win32.relative(unc, resolved.output).replace(/\\/g, '/')).toBe(
      'resources/native/hexbuddy-ocr.exe'
    )
    const args = buildCompilerArgs(resolved)
    expect(args).toContain(resolved.source)
    expect(args).toContain(`/Fe:${resolved.output}`)
    expect(args).toContain(`/Fo${resolved.object}`)
    expect(args).toContain(`/Fd${resolved.pdb}`)
    expect(args).not.toContain(`"${resolved.source}"`)
  })

  it('locates vswhere and vcvars64 with native Windows joins and supports overrides', () => {
    expect(
      resolveVswherePath(
        { 'ProgramFiles(x86)': 'D:\\Program Files (x86)', ProgramFiles: 'C:\\Program Files' },
        path.win32
      )
    ).toBe('D:\\Program Files (x86)\\Microsoft Visual Studio\\Installer\\vswhere.exe')
    expect(resolveVswherePath({ ProgramFiles: 'D:\\Programs' }, path.win32)).toBe(
      'D:\\Programs\\Microsoft Visual Studio\\Installer\\vswhere.exe'
    )
    expect(resolveVswherePath({}, path.win32)).toBe('vswhere.exe')
    expect(
      resolveVcvars64Path({ installationPath: `${installationPath}\r\n`, pathApi: path.win32 })
    ).toBe(vcvars64)
    expect(
      resolveVcvars64Path({
        override: ' D:\\Toolchain\\child\\..\\vcvars64.bat ',
        installationPath,
        pathApi: path.win32
      })
    ).toBe('D:\\Toolchain\\vcvars64.bat')
    expect(() => resolveVcvars64Path({ installationPath: '\r\n', pathApi: path.win32 })).toThrow(
      'Build Tools not found'
    )
  })

  it('selects static CRT and the Windows SDK library without third-party toolchains', () => {
    const args = buildCompilerArgs(paths)
    for (const required of [
      '/std:c++20',
      '/EHsc',
      '/O2',
      '/MT',
      '/W4',
      '/utf-8',
      '/DUNICODE',
      '/D_UNICODE',
      '/DWIN32_LEAN_AND_MEAN',
      '/DNOMINMAX'
    ])
      expect(args).toContain(required)
    expect(args).not.toContain('/MD')
    expect(args.slice(args.indexOf('/link') + 1)).toEqual(['windowsapp.lib', '/INCREMENTAL:NO'])
  })

  it('quotes the vcvars CALL and captures Unicode environment output without delayed expansion', () => {
    const batch = 'C:\\Build Tools (x64) & SDK!\\vcvars64.bat'
    expect(buildVcvarsCommand(batch)).toEqual([
      '/d',
      '/u',
      '/v:off',
      '/s',
      '/c',
      `"call "${batch}" >nul && set"`
    ])
    for (const unsafe of [
      'C:\\100%PATH%\\vcvars64.bat',
      'C:\\bad"tool.bat',
      'C:\\bad\nfile.bat',
      'C:\\bad\rfile.bat',
      'C:\\bad\0file.bat'
    ]) {
      expect(() => buildVcvarsCommand(unsafe)).toThrow('unsupported cmd.exe characters')
    }
  })

  it('preserves Unicode and equals signs, deduplicates Windows env names, and omits drive pseudo variables', () => {
    expect(
      parseVcvarsEnvironment(
        'banner\r\n=C:=C:\\repo\r\nPATH=old\r\nPath=C:\\编译器\\bin\r\nINCLUDE=C:\\SDK=最新\\include\r\n'
      )
    ).toEqual({ Path: 'C:\\编译器\\bin', INCLUDE: 'C:\\SDK=最新\\include' })
    expect(() => parseVcvarsEnvironment('INCLUDE=only')).toThrow('compiler PATH')
    expect(() => parseVcvarsEnvironment('PATH=')).toThrow('compiler PATH')
  })

  it.each(['darwin', 'linux', 'freebsd'])(
    'skips %s by default and fails when --require is requested',
    (platform) => {
      expect(getBuildMode(platform)).toBe('skip')
      expect(() => getBuildMode(platform, true)).toThrow('requires Windows (win32)')
      const { options, run, fsApi } = fixture()
      expect(buildWinrtOcrHelper({ ...options, platform, required: false })).toEqual({
        skipped: true
      })
      expect(() => buildWinrtOcrHelper({ ...options, platform })).toThrow('requires Windows')
      expect(run).not.toHaveBeenCalled()
      for (const operation of Object.values(fsApi)) expect(operation).not.toHaveBeenCalled()
      expect(getBuildMode('win32', true)).toBe('build')
    }
  )
})

describe('WinRT OCR Windows build orchestration without a compiler dependency', () => {
  it('finds Build Tools, initializes x64, invokes cl directly, and checks the actual executable', () => {
    const { options, env, run, fsApi } = fixture()
    expect(buildWinrtOcrHelper(options)).toEqual({ skipped: false, outputPath: paths.output })
    expect(run).toHaveBeenNthCalledWith(
      1,
      resolveVswherePath(env, path.win32),
      [...VSWHERE_ARGS],
      expect.objectContaining({ encoding: 'utf8', env, timeout: 30_000 })
    )
    expect(VSWHERE_ARGS).toContain('-products')
    expect(VSWHERE_ARGS).toContain('*')
    expect(VSWHERE_ARGS).toContain('Microsoft.VisualStudio.Component.VC.Tools.x86.x64')
    expect(fsApi.existsSync).toHaveBeenCalledWith(vcvars64)
    expect(run).toHaveBeenNthCalledWith(
      2,
      env.ComSpec,
      buildVcvarsCommand(vcvars64),
      expect.objectContaining({ encoding: 'utf16le', windowsVerbatimArguments: true })
    )
    expect(run).toHaveBeenNthCalledWith(
      3,
      'cl.exe',
      buildCompilerArgs(paths),
      expect.objectContaining({
        cwd: projectRoot,
        env: { Path: 'C:\\MSVC\\bin', INCLUDE: 'C:\\SDK\\include', LIB: 'C:\\SDK\\lib' },
        stdio: 'inherit'
      })
    )
    expect(fsApi.mkdirSync).toHaveBeenCalledWith(paths.outputDir, { recursive: true })
    expect(fsApi.rmSync).toHaveBeenCalledExactlyOnceWith(paths.output, { force: true })
    expect(fsApi.statSync).toHaveBeenCalledWith(paths.output)
  })

  it('honors VCVARS64_PATH without running or requiring vswhere', () => {
    const { options, run } = fixture(true)
    buildWinrtOcrHelper(options)
    expect(run).toHaveBeenCalledTimes(2)
    expect(run.mock.calls.map((call) => call[0])).toEqual([options.env.ComSpec, 'cl.exe'])
  })

  it('does not compile after failed or missing toolchain discovery', () => {
    for (const result of [
      { status: 1, stdout: '', stderr: 'not installed' },
      { status: 0, stdout: '\r\n', stderr: '' },
      { status: null, stdout: '', stderr: '', error: new Error('ENOENT') }
    ]) {
      const { options, run, fsApi } = fixture()
      run.mockReturnValueOnce(result)
      expect(() => buildWinrtOcrHelper(options)).toThrow(/vswhere|Build Tools not found/)
      expect(run).toHaveBeenCalledTimes(1)
      expect(fsApi.mkdirSync).not.toHaveBeenCalled()
    }
    const { options, run, fsApi } = fixture(true)
    fsApi.existsSync.mockReturnValue(false)
    expect(() => buildWinrtOcrHelper(options)).toThrow('vcvars64.bat not found')
    expect(run).not.toHaveBeenCalled()
  })

  it('does not compile after vcvars failure or malformed environment output', () => {
    for (const result of [
      { status: 3, stdout: '', stderr: 'missing SDK' },
      { status: 0, stdout: 'banner only', stderr: '' }
    ]) {
      const { options, run, fsApi } = fixture(true)
      run.mockReturnValueOnce(result)
      expect(() => buildWinrtOcrHelper(options)).toThrow(/vcvars64|compiler PATH/)
      expect(run).toHaveBeenCalledTimes(1)
      expect(fsApi.mkdirSync).not.toHaveBeenCalled()
    }
  })

  it('removes stale/partial executables on compiler failure, spawn errors, signals, or missing output', () => {
    for (const result of [
      { status: 2, stdout: '', stderr: '' },
      { status: null, stdout: '', stderr: '', error: new Error('compiler timeout') },
      { status: null, stdout: '', stderr: '', signal: 'SIGTERM' }
    ]) {
      const { options, run, fsApi } = fixture(true)
      run
        .mockImplementationOnce(() => ({ status: 0, stdout: 'PATH=C:\\MSVC', stderr: '' }))
        .mockReturnValueOnce(result)
      expect(() => buildWinrtOcrHelper(options)).toThrow(/cl.exe/)
      expect(fsApi.rmSync).toHaveBeenCalledTimes(2)
      expect(fsApi.statSync).not.toHaveBeenCalled()
    }
    const { options, fsApi } = fixture()
    fsApi.statSync.mockImplementation(() => {
      throw new Error('ENOENT output')
    })
    expect(() => buildWinrtOcrHelper(options)).toThrow('ENOENT output')
    expect(fsApi.rmSync).toHaveBeenLastCalledWith(paths.output, { force: true })
  })

  it.each([
    { isFile: () => true, size: 0 },
    { isFile: () => false, size: 1024 }
  ])('rejects invalid artifacts: %o', (artifact) => {
    const { options, fsApi } = fixture()
    fsApi.statSync.mockReturnValue(artifact)
    expect(() => buildWinrtOcrHelper(options)).toThrow('non-empty hexbuddy-ocr.exe')
    expect(fsApi.rmSync).toHaveBeenCalledTimes(2)
  })

  it('rejects unsupported CLI flags before attempting a build', () => {
    const result = spawnSync(
      process.execPath,
      [path.resolve('scripts', 'build-winrt-ocr-helper.mjs'), '--invalid'],
      { encoding: 'utf8' }
    )
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('Usage:')
  })
})
