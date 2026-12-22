import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, win32 } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  resolvePackagedOcrHelperPath,
  verifyOcrHelperSelfTestResult,
  verifyPackagedOcrHelper
} from '../scripts/packaged-ocr-helper.mjs'

const successfulResult = (stdout) => ({ status: 0, signal: null, stdout, stderr: '' })
const temporary = []
afterEach(async () => {
  await Promise.all(
    temporary.splice(0).map((directory) => rm(directory, { recursive: true, force: true }))
  )
})

describe('native OCR helper self-test protocol', () => {
  it.each([
    ['READY:zh-Hans-CN\r\n', 'READY:zh-Hans-CN'],
    ['READY:zh-Hant-TW\n', 'READY:zh-Hant-TW'],
    ['READY:zh', 'READY:zh'],
    ['UNSUPPORTED\r\n', 'UNSUPPORTED'],
    ['READY:zh-CN\nadditional diagnostics\n', 'READY:zh-CN']
  ])('accepts a successful first-line handshake: %j', (stdout, expected) => {
    expect(verifyOcrHelperSelfTestResult(successfulResult(stdout))).toBe(expected)
  })

  it.each([
    '',
    '\nREADY:zh-CN\n',
    'startup log\nREADY:zh-CN\n',
    'READY:',
    'READY: ',
    'READY:\t',
    'READY:zh CN',
    'READY:zh_CN',
    'READY:123',
    'READY:zh-CN trailing',
    'READY:zh-CN\u0000',
    ' READY:zh-CN',
    'UNSUPPORTED ',
    'UNSUPPORTED:zh',
    'unsupported',
    'ERROR:init',
    '\uFEFFUNSUPPORTED'
  ])('rejects malformed or misleading first-line output: %j', (stdout) => {
    expect(() => verifyOcrHelperSelfTestResult(successfulResult(stdout))).toThrow(/first line/)
  })

  it.each([1, -1073741515, null])('rejects exit status %s even after READY', (status) => {
    expect(() =>
      verifyOcrHelperSelfTestResult({ ...successfulResult('READY:zh-CN'), status })
    ).toThrow(/failed/)
  })

  it('rejects signal termination and non-text output', () => {
    expect(() =>
      verifyOcrHelperSelfTestResult({ ...successfulResult('UNSUPPORTED'), signal: 'SIGTERM' })
    ).toThrow(/terminated/)
    expect(() =>
      verifyOcrHelperSelfTestResult(successfulResult(Buffer.from('UNSUPPORTED')))
    ).toThrow(/text/)
  })

  it.each(['ENOENT', 'EACCES', 'ETIMEDOUT'])(
    'propagates %s instead of trusting stale success output',
    (code) => {
      const error = Object.assign(new Error(code), { code })
      expect(() =>
        verifyOcrHelperSelfTestResult({ ...successfulResult('READY:zh-CN'), error })
      ).toThrow(error)
    }
  )
})

describe('packaged OCR helper file and process gate', () => {
  it.each([
    [
      'C:\\Program Files\\海斗军师\\resources',
      'C:\\Program Files\\海斗军师\\resources\\native\\hexbuddy-ocr.exe'
    ],
    [
      'D:\\repo\\release\\win-unpacked\\resources',
      'D:\\repo\\release\\win-unpacked\\resources\\native\\hexbuddy-ocr.exe'
    ],
    ['\\\\server\\share\\resources', '\\\\server\\share\\resources\\native\\hexbuddy-ocr.exe']
  ])('uses path.win32 for %s', async (resourcesPath, helperPath) => {
    expect(resolvePackagedOcrHelperPath(resourcesPath, win32)).toBe(helperPath)
    const statFile = vi.fn().mockResolvedValue({ isFile: () => true, size: 1024 })
    const run = vi.fn().mockReturnValue(successfulResult('UNSUPPORTED\r\n'))
    await expect(
      verifyPackagedOcrHelper(resourcesPath, { pathApi: win32, statFile, run })
    ).resolves.toEqual({
      helperPath,
      handshake: 'UNSUPPORTED'
    })
    expect(statFile).toHaveBeenCalledWith(helperPath)
    expect(run).toHaveBeenCalledExactlyOnceWith(helperPath, ['--self-test'], {
      encoding: 'utf8',
      timeout: 10_000,
      windowsHide: true
    })
  })

  it.each([
    ['directory', false, 4096],
    ['symlink', false, 128],
    ['empty file', true, 0]
  ])('rejects a %s before running it', async (_kind, isFile, size) => {
    const run = vi.fn()
    const statFile = vi.fn().mockResolvedValue({ isFile: () => isFile, size })
    await expect(
      verifyPackagedOcrHelper('C:\\app\\resources', { pathApi: win32, statFile, run })
    ).rejects.toThrow(/regular file|empty/)
    expect(run).not.toHaveBeenCalled()
  })

  it('propagates a missing file before spawning', async () => {
    const error = Object.assign(new Error('missing helper'), { code: 'ENOENT' })
    const run = vi.fn()
    await expect(
      verifyPackagedOcrHelper('C:\\app\\resources', {
        pathApi: win32,
        statFile: vi.fn().mockRejectedValue(error),
        run
      })
    ).rejects.toThrow(error)
    expect(run).not.toHaveBeenCalled()
  })

  it('checks actual filesystem metadata and real subprocess results', async () => {
    const resourcesPath = await mkdtemp(join(tmpdir(), 'hexbuddy-ocr-package-'))
    temporary.push(resourcesPath)
    await mkdir(join(resourcesPath, 'native'))
    const helperPath = resolvePackagedOcrHelperPath(resourcesPath)
    const run = (source) => (_helperPath, _args, options) =>
      spawnSync(process.execPath, ['-e', source], options)

    await expect(verifyPackagedOcrHelper(resourcesPath, { run: vi.fn() })).rejects.toThrow(/ENOENT/)
    await mkdir(helperPath)
    await expect(verifyPackagedOcrHelper(resourcesPath, { run: vi.fn() })).rejects.toThrow(
      /regular file/
    )
    await rm(helperPath, { recursive: true })
    await writeFile(helperPath, '')
    await expect(verifyPackagedOcrHelper(resourcesPath, { run: vi.fn() })).rejects.toThrow(/empty/)
    await writeFile(helperPath, 'test fixture')
    await expect(
      verifyPackagedOcrHelper(resourcesPath, { run: run("console.log('UNSUPPORTED')") })
    ).resolves.toEqual({
      helperPath,
      handshake: 'UNSUPPORTED'
    })
    await expect(
      verifyPackagedOcrHelper(resourcesPath, {
        run: run("console.log('READY:zh-CN'); process.exitCode = 7")
      })
    ).rejects.toThrow(/failed/)
    await expect(
      verifyPackagedOcrHelper(resourcesPath, { run: run("console.log('READY:')") })
    ).rejects.toThrow(/first line/)
  })

  it('returns a failing CLI exit status when the compiled helper is missing', async () => {
    const resourcesPath = await mkdtemp(join(tmpdir(), 'hexbuddy-ocr-cli-'))
    temporary.push(resourcesPath)
    const script = fileURLToPath(new URL('../scripts/packaged-ocr-helper.mjs', import.meta.url))
    const result = spawnSync(process.execPath, [script, resourcesPath], {
      encoding: 'utf8',
      timeout: 10_000
    })
    expect(result.error).toBeUndefined()
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('ENOENT')
  })
})
