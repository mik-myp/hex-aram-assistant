import { spawn, type ChildProcessByStdio } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Readable, Writable } from 'node:stream'
import { app } from 'electron'
import type { AugmentMeta } from '@shared/types'
import { logDiag } from '../logger/diagLogger'
import {
  matchWordsAdaptiveColumns,
  type ParsedOcrPass,
  type StripGeometryHint
} from './ocrColumnMatcher'

export { matchWordsAdaptiveColumns, type ParsedOcrPass, type StripGeometryHint }

export interface WinNativeOcrOutcome {
  status: 'ok' | 'unsupported' | 'error'
  pass?: ParsedOcrPass
  errorCode?: string
}

const WINRT_WORKER_IDLE_MS = 20_000
const WINRT_REQ_TIMEOUT_MS = 3200
// First request also starts PowerShell, CLR and the OCR engine. Keep warm
// requests short while giving each newly spawned worker a bounded startup budget.
const WINRT_FIRST_REQUEST_TIMEOUT_MS = 12_000

type WinrtWorkerProc = ChildProcessByStdio<Writable, Readable, null>

let winNativeOcrSupported: boolean | null = null
let workerProc: WinrtWorkerProc | null = null
let workerIdleTimer: NodeJS.Timeout | null = null
let stdoutBuf = ''
let activeResolver: ((line: string) => void) | null = null
let requestQueue: Promise<void> = Promise.resolve()
let requestGeneration = 0
let activeRequests = 0
let stopping: Promise<void> | null = null

export function getWinNativeOcrSupportState(): boolean | null {
  return winNativeOcrSupported
}

export function isWinrtWorkerAlive(): boolean {
  return Boolean(workerProc && !workerProc.killed && workerProc.exitCode === null)
}

/**
 * Persistent on-demand PowerShell WinRT OCR worker:
 * - Reuses the Windows.Media.Ocr.OcrEngine instead of starting PowerShell + CLR
 *   on each poll. Startup and warm requests have separate bounded deadlines.
 * - Automatically terminates this worker after 20s of inactivity.
 */
const WINRT_OCR_DAEMON_SCRIPT = `
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
  $null = [Windows.Globalization.Language, Windows.Foundation, ContentType = WindowsRuntime]
  $null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]
  $null = [Windows.Storage.StorageFile, Windows.Foundation, ContentType = WindowsRuntime]

  $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'
  })[0]

  function Await($WinRtTask, $ResultType) {
    $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
    $netTask = $asTask.Invoke($null, @($WinRtTask))
    $netTask.Wait(-1) | Out-Null
    return $netTask.Result
  }

  $engine = $null
  foreach ($tag in @("zh-Hans-CN", "zh-Hans", "zh-Hant-TW", "zh-Hant-HK")) {
    if ($null -eq $engine) {
      $cand = New-Object Windows.Globalization.Language($tag)
      $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($cand)
    }
  }
  if ($null -eq $engine) {
    $avail = [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | Where-Object { $_.LanguageTag -like 'zh*' } | Select-Object -First 1
    if ($null -ne $avail) {
      $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($avail)
    }
  }
  if ($null -eq $engine) {
    $prof = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
    if ($null -ne $prof -and $prof.RecognizerLanguage.LanguageTag -like 'zh*') {
      $engine = $prof
    }
  }
  if ($null -eq $engine) {
    [Console]::Out.WriteLine("UNSUPPORTED")
    [Console]::Out.Flush()
    exit 0
  }

  while ($true) {
    $imgPath = [Console]::In.ReadLine()
    if ($null -eq $imgPath) { break }
    $imgPath = $imgPath.Trim()
    if ($imgPath -eq "__QUIT__") { break }
    if ([string]::IsNullOrEmpty($imgPath)) { continue }

    $stage = 'file'
    $stream = $null
    $bitmap = $null
    $decoder = $null
    $file = $null
    $response = 'ERROR'
    try {
      $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($imgPath)) ([Windows.Storage.StorageFile])
      $stage = 'stream'
      $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
      $stage = 'decoder'
      $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
      $stage = 'bitmap'
      $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
      $stage = 'recognize'
      $res = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])

      $outWords = @()
      foreach ($line in $res.Lines) {
        foreach ($w in $line.Words) {
          $r = $w.BoundingRect
          $outWords += @{
            t = $w.Text
            x0 = [int]$r.X
            x1 = [int]($r.X + $r.Width)
          }
        }
      }
      $payload = @{
        ok = $true
        text = $res.Text
        words = $outWords
      }
      $response = $payload | ConvertTo-Json -Compress -Depth 4
    } catch {
      $response = "ERROR:$($stage):$($_.Exception.GetBaseException().HResult)"
    } finally {
      foreach ($resource in @($bitmap, $stream)) {
        if ($null -ne $resource) {
          try { $resource.Dispose() }
          catch { $response = "ERROR:cleanup:$($_.Exception.GetBaseException().HResult)" }
        }
      }
      $resource = $null
      $bitmap = $null
      $decoder = $null
      $stream = $null
      $file = $null
    }
    # JS removes this frame's private directory after receiving the response.
    # Close all image resources before acknowledging the frame.
    [Console]::Out.WriteLine($response)
    [Console]::Out.Flush()
  }
} catch {
  [Console]::Out.WriteLine("UNSUPPORTED")
  [Console]::Out.Flush()
}
`

function touchWorkerIdleTimer(): void {
  if (workerIdleTimer) {
    clearTimeout(workerIdleTimer)
    workerIdleTimer = null
  }
  if (activeRequests > 0 || stopping) return
  workerIdleTimer = setTimeout(() => {
    workerIdleTimer = null
    if (activeRequests === 0) {
      terminateWinrtOcrWorker().catch(() => {})
    }
  }, WINRT_WORKER_IDLE_MS)
}

function killWorkerProcess(): void {
  if (workerIdleTimer) {
    clearTimeout(workerIdleTimer)
    workerIdleTimer = null
  }
  const proc = workerProc
  workerProc = null
  stdoutBuf = ''
  if (activeResolver) {
    const fn = activeResolver
    activeResolver = null
    fn('ERROR:stopped')
  }
  if (proc && !proc.killed) {
    if (proc.exitCode === null && !proc.stdin.destroyed && proc.stdin.writable) {
      try {
        proc.stdin.write('__QUIT__\n')
        proc.stdin.end()
      } catch {
        // ignore
      }
    }
    try {
      proc.kill()
    } catch {
      // ignore
    }
  }
}

export async function terminateWinrtOcrWorker(): Promise<void> {
  if (stopping) return stopping
  requestGeneration++
  killWorkerProcess()
  stopping = requestQueue.finally(() => { stopping = null })
  await stopping
}

function ensureWorkerProcess(): WinrtWorkerProc | null {
  if (workerProc && !workerProc.killed && workerProc.exitCode === null) {
    return workerProc
  }
  try {
    const encoded = Buffer.from(WINRT_OCR_DAEMON_SCRIPT, 'utf16le').toString('base64')
    const proc = spawn(
      'powershell.exe',
      [
        '-NoLogo',
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-EncodedCommand',
        encoded
      ],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }
    )

    stdoutBuf = ''
    proc.stdin.on('error', () => {
      if (workerProc === proc) {
        const fn = activeResolver
        activeResolver = null
        killWorkerProcess()
        fn?.('ERROR:write')
      }
    })
    proc.stdout.setEncoding('utf8')
    proc.stdout.on('data', (chunk: string) => {
      if (workerProc !== proc) return
      stdoutBuf += chunk
      let nl = stdoutBuf.indexOf('\n')
      while (nl !== -1) {
        const line = stdoutBuf.slice(0, nl).trim()
        stdoutBuf = stdoutBuf.slice(nl + 1)
        if (line && activeResolver) {
          const resolveFn = activeResolver
          activeResolver = null
          resolveFn(line)
        } else if (line === 'UNSUPPORTED') {
          winNativeOcrSupported = false
        }
        nl = stdoutBuf.indexOf('\n')
      }
    })

    proc.on('error', () => {
      if (workerProc === proc) killWorkerProcess()
    })
    proc.on('exit', () => {
      if (workerProc === proc) {
        workerProc = null
        if (activeResolver) {
          const fn = activeResolver
          activeResolver = null
          fn('ERROR:worker-exit')
        }
      }
    })

    workerProc = proc
    return proc
  } catch (err) {
    logDiag('OCR', `Failed to start WinRT worker: ${String(err).slice(0, 140)}`)
    return null
  }
}

function queryWinrtWorker(imgPath: string): Promise<string> {
  return new Promise<string>((resolve) => {
    const coldStart = !workerProc || workerProc.killed || workerProc.exitCode !== null
    const proc = ensureWorkerProcess()
    if (!proc) {
      resolve('ERROR:spawn')
      return
    }
    let settled = false
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true
        activeResolver = null
        killWorkerProcess()
        resolve(coldStart ? 'ERROR:cold-timeout' : 'ERROR:timeout')
      }
    }, coldStart ? WINRT_FIRST_REQUEST_TIMEOUT_MS : WINRT_REQ_TIMEOUT_MS)

    activeResolver = (line: string) => {
      if (!settled) {
        settled = true
        clearTimeout(timer)
        resolve(line)
      }
    }

    try {
      proc.stdin.write(`${imgPath}\n`)
    } catch {
      if (!settled) {
        settled = true
        clearTimeout(timer)
        activeResolver = null
        killWorkerProcess()
        resolve('ERROR:write')
      }
    }
  })
}

export async function tryWindowsNativeOcrOnBuffer(
  pngBuf: Buffer,
  stripWidthHint: number,
  augments: Record<string, AugmentMeta>,
  onActivity?: () => void,
  geomHint?: StripGeometryHint
): Promise<WinNativeOcrOutcome> {
  if (process.platform !== 'win32' || winNativeOcrSupported === false) {
    return { status: 'unsupported' }
  }
  if (stopping) return { status: 'error', errorCode: 'stopped' }

  const generation = requestGeneration
  onActivity?.()
  activeRequests++
  if (workerIdleTimer) {
    clearTimeout(workerIdleTimer)
    workerIdleTimer = null
  }

  let outcome: WinNativeOcrOutcome = { status: 'error' }
  const run = async (): Promise<void> => {
    if (generation !== requestGeneration) {
      outcome = { status: 'error', errorCode: 'stopped' }
      return
    }
    let frameDir: string | undefined
    let stage = 'image-write'
    try {
      // WinRT may retain native references beyond a response. Never overwrite a
      // previous frame or share its filename with another application instance.
      frameDir = await mkdtemp(join(app.getPath('temp'), 'hexbuddy-ocr-'))
      const tmpPath = join(frameDir, 'strip.png')
      await writeFile(tmpPath, pngBuf)
      if (generation !== requestGeneration) {
        outcome = { status: 'error', errorCode: 'stopped' }
        return
      }
      stage = 'worker-reply'
      const trimmed = (await queryWinrtWorker(tmpPath)).trim()
      if (!trimmed || trimmed === 'UNSUPPORTED') {
        winNativeOcrSupported = false
        killWorkerProcess()
        outcome = { status: 'unsupported' }
        return
      }
      if (trimmed.startsWith('ERROR')) {
        // Never expose paths, recognized content or raw PowerShell exceptions.
        const errorCode = /^ERROR:(?:file|stream|decoder|bitmap|recognize|cleanup):-?\d+$|^ERROR:(?:stopped|worker-exit|spawn|cold-timeout|timeout|write)$/.test(trimmed)
          ? trimmed.slice(6) : 'worker-error'
        outcome = { status: 'error', errorCode }
        return
      }

      stage = 'reply-parse'
      const parsed = JSON.parse(trimmed) as {
        ok?: boolean
        text?: string
        words?: Array<{ t: string; x0: number; x1: number }>
      }
      if (!parsed.ok) {
        outcome = { status: 'error' }
        return
      }
      winNativeOcrSupported = true

      const words = parsed.words || []
      const rawLines = (parsed.text || '')
        .split(/[\r\n]+/)
        .map((s) => s.trim())
        .filter(Boolean)

      stage = 'word-match'
      outcome = {
        status: 'ok',
        pass: matchWordsAdaptiveColumns(words, stripWidthHint, rawLines, augments, geomHint)
      }
    } catch (error: unknown) {
      const code = error && typeof error === 'object' && 'code' in error ? error.code : null
      const errno = typeof code === 'string' && /^(?:E(?:ACCES|BUSY|PERM|NOENT|IO|NOSPC|ROFS)|UNKNOWN)$/.test(code) ? code : null
      outcome = { status: 'error', errorCode: errno ? `${stage}:${errno}` : stage }
    } finally {
      if (frameDir) {
        await rm(frameDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
          .catch(() => logDiag('OCR', 'Could not remove a private WinRT frame directory'))
      }
    }
  }

  requestQueue = requestQueue.then(run, run)
  try {
    await requestQueue
  } finally {
    activeRequests = Math.max(0, activeRequests - 1)
    if (activeRequests === 0 && workerProc && !stopping) {
      touchWorkerIdleTimer()
    }
  }
  return outcome
}
