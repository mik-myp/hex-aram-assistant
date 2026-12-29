import { spawn, type ChildProcessByStdio } from 'node:child_process'
import type { Readable, Writable } from 'node:stream'
import { nativeImage } from 'electron'
import { logDiag } from '../logger/diagLogger'
import {
  encodeNativeOcrFrame,
  encodeNativeQuitFrame,
  MAX_NATIVE_LINE_BYTES,
  parseNativeOcrLine,
  type NativeOcrLine
} from './winrtNativeProtocol'

type Worker = ChildProcessByStdio<Writable, Readable, null>
const error = (errorCode: string): NativeOcrLine => ({ kind: 'error', errorCode })
let worker: Worker | null = null
let supported: boolean | null = null
let receive: ((line: NativeOcrLine) => void) | null = null
let abortExchange: ((line: NativeOcrLine) => void) | null = null
let idleTimer: NodeJS.Timeout | undefined
let requestQueue: Promise<void> = Promise.resolve()
let requestGeneration = 0
let pendingRequests = 0
let stopping: Promise<void> | null = null
let lastNativeOcrError: string | null = null
let lastLoggedNativeOcrError = ''

export const getNativeOcrSupportState = (): boolean | null => supported
export const getLastNativeOcrError = (): string | null => lastNativeOcrError
export const isNativeOcrWorkerAlive = (): boolean =>
  Boolean(worker && !worker.killed && worker.exitCode === null)

export function recordNativeOcrHelperError(reason: string): void {
  const clean = reason.replace(/[^A-Za-z0-9_:.-]/g, '').slice(0, 64)
  if (!clean) return
  lastNativeOcrError = clean
  if (clean !== lastLoggedNativeOcrError) {
    lastLoggedNativeOcrError = clean
    logDiag('OCR', `winrt-helper-error reason=${clean}`)
  }
}

function clearIdle(): void {
  clearTimeout(idleTimer)
  idleTimer = undefined
}

function discard(proc: Worker, reason: NativeOcrLine): void {
  if (worker !== proc) return
  worker = null
  clearIdle()
  const resolver = abortExchange
  receive = null
  resolver?.(reason)
  if (!proc.killed && proc.exitCode === null) proc.kill()
}

/** Keep the deadline until both the response and the backpressured write finish. */
function exchange(
  proc: Worker,
  timeoutMs: number,
  timeoutCode: string,
  frame?: Buffer
): Promise<NativeOcrLine> {
  return new Promise((resolve) => {
    let response: NativeOcrLine | undefined
    let flushed = !frame,
      drained = true,
      settled = false
    const finish = (line: NativeOcrLine): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      proc.stdin.removeListener('drain', onDrain)
      if (receive === onLine) receive = null
      if (abortExchange === finish) abortExchange = null
      resolve(line)
    }
    const complete = (): void => {
      if (response && flushed && drained) finish(response)
    }
    const onDrain = (): void => {
      drained = true
      complete()
    }
    const onLine = (line: NativeOcrLine): void => {
      if (line.kind === 'error' || line.kind === 'unsupported') finish(line)
      else {
        response = line
        complete()
      }
    }
    const timer = setTimeout(() => discard(proc, error(timeoutCode)), timeoutMs)
    receive = onLine
    abortExchange = finish
    if (frame) {
      proc.stdin.once('drain', onDrain)
      try {
        drained = proc.stdin.write(frame, (err) => {
          if (err) discard(proc, error('write'))
          else {
            flushed = true
            complete()
          }
        })
      } catch {
        discard(proc, error('write'))
      }
    }
  })
}

async function ensureWorker(helperPath: string): Promise<NativeOcrLine> {
  if (isNativeOcrWorkerAlive()) return { kind: 'ready', language: '' }
  let proc: Worker
  try {
    proc = spawn(helperPath, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
  } catch (err) {
    const code =
      err && typeof err === 'object' && 'code' in err && typeof err.code === 'string'
        ? err.code
        : ''
    recordNativeOcrHelperError(code ? `spawn:${code}` : 'spawn')
    return error('spawn')
  }
  worker = proc
  const ready = exchange(proc, 3000, 'handshake-timeout')
  let stdout = ''
  proc.stdin.on('error', () => discard(proc, error('write')))
  proc.stdout.on('error', () => discard(proc, error('read')))
  proc.stdout.setEncoding('utf8')
  proc.stdout.on('data', (chunk: string) => {
    if (worker !== proc) return
    stdout += chunk
    if (Buffer.byteLength(stdout, 'utf8') > MAX_NATIVE_LINE_BYTES) {
      discard(proc, error('protocol'))
      return
    }
    let newline = stdout.indexOf('\n')
    while (newline !== -1 && worker === proc) {
      const line = parseNativeOcrLine(stdout.slice(0, newline))
      stdout = stdout.slice(newline + 1)
      const resolver = receive
      if (!resolver) {
        discard(proc, error('protocol'))
        return
      }
      // A second line cannot satisfy the same request while its write is draining.
      receive = null
      resolver(line)
      newline = stdout.indexOf('\n')
    }
  })
  proc.on('error', (err) => {
    const code =
      err && typeof err === 'object' && 'code' in err && typeof err.code === 'string'
        ? err.code
        : ''
    recordNativeOcrHelperError(code ? `spawn:${code}` : 'spawn')
    discard(proc, error('spawn'))
  })
  proc.on('close', (code, signal) => {
    if (!stopping && supported !== false && code !== 0) {
      const detail =
        typeof code === 'number'
          ? `worker-exit:${code}`
          : signal
            ? `worker-exit:${signal}`
            : 'worker-exit'
      recordNativeOcrHelperError(detail)
    }
    discard(proc, error('worker-exit'))
  })
  let reply = await ready
  if (reply.kind === 'result') reply = error('protocol')
  if (reply.kind === 'unsupported') supported = false
  if (reply.kind !== 'ready') {
    if (
      reply.kind === 'error' &&
      reply.errorCode !== 'spawn' &&
      reply.errorCode !== 'worker-exit'
    ) {
      recordNativeOcrHelperError(reply.errorCode)
    }
    discard(proc, reply)
  } else {
    supported = true
    lastNativeOcrError = null
  }
  return reply
}

export function recognizeNativeOcr(png: Buffer, helperPath: string): Promise<NativeOcrLine> {
  return queueNativeOcr(() => {
    const image = nativeImage.createFromBuffer(png)
    const { width, height } = image.getSize()
    return encodeNativeOcrFrame(image.toBitmap(), width, height)
  }, helperPath)
}

export function recognizeNativeOcrBgra(
  bgra: Buffer,
  width: number,
  height: number,
  helperPath: string
): Promise<NativeOcrLine> {
  let frame: Buffer
  try {
    frame = encodeNativeOcrFrame(bgra, width, height)
  } catch {
    return Promise.resolve(error('bitmap'))
  }
  return queueNativeOcr(() => frame, helperPath)
}

function queueNativeOcr(makeFrame: () => Buffer, helperPath: string): Promise<NativeOcrLine> {
  if (stopping) return Promise.resolve(error('stopped'))
  if (supported === false) return Promise.resolve({ kind: 'unsupported' })
  const generation = requestGeneration
  clearIdle()
  pendingRequests++
  let outcome: NativeOcrLine = error('stopped')
  const run = async (): Promise<void> => {
    if (generation !== requestGeneration) return
    let frame: Buffer
    try {
      frame = makeFrame()
    } catch {
      outcome = error('bitmap')
      return
    }
    const ready = await ensureWorker(helperPath)
    if (generation !== requestGeneration) return
    if (ready.kind !== 'ready') {
      outcome = ready
      return
    }
    const proc = worker
    if (!proc) {
      outcome = error('worker-exit')
      return
    }
    outcome = await exchange(proc, 2000, 'timeout', frame)
    if (outcome.kind !== 'result') {
      if (outcome.kind === 'unsupported') supported = false
      if (outcome.kind === 'ready') outcome = error('protocol')
      discard(proc, outcome)
    }
  }
  requestQueue = requestQueue.then(run, run)
  return requestQueue
    .then(() => outcome)
    .finally(() => {
      pendingRequests--
      if (pendingRequests === 0 && worker && !stopping) {
        idleTimer = setTimeout(() => {
          void terminateNativeOcrWorker().catch(() =>
            logDiag('OCR', 'Native OCR idle shutdown failed')
          )
        }, 180_000)
        idleTimer.unref?.()
      }
    })
}

export async function terminateNativeOcrWorker(): Promise<void> {
  if (stopping) return stopping
  requestGeneration++
  clearIdle()
  const proc = worker
  worker = null
  const resolver = abortExchange
  receive = null
  resolver?.(error('stopped'))
  const closed =
    !proc || proc.killed || proc.exitCode !== null
      ? Promise.resolve()
      : new Promise<void>((resolve) => {
          const done = (): void => {
            clearTimeout(timer)
            proc.removeListener('exit', done)
            resolve()
          }
          const timer = setTimeout(() => {
            proc.kill()
            done()
          }, 500)
          proc.once('exit', done)
          try {
            proc.stdin.end(encodeNativeQuitFrame())
          } catch {
            proc.kill()
            done()
          }
        })
  stopping = Promise.all([closed, requestQueue])
    .then(() => {})
    .finally(() => {
      stopping = null
    })
  return stopping
}
