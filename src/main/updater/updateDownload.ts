import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream } from 'node:stream/web'

interface DownloadOptions {
  url: string
  destination: string
  expectedSize: number
  expectedSha256: string
  userAgent: string
  signal: AbortSignal
  allowSlowFallback?: boolean
  onProgress: (transferred: number, total: number) => void
}

export const DOWNLOAD_TIMEOUTS = {
  headers: 12_000,
  idle: 15_000,
  total: 10 * 60_000,
  speedGrace: 20_000,
  speedWindow: 10_000,
  minimumBytesPerSecond: 32 * 1024
} as const

/** Bound headers, body stalls and the whole attempt; pipeline owns stream error/close cleanup. */
export async function downloadVerifiedFile(options: DownloadOptions): Promise<void> {
  if (!/^[a-f\d]{64}$/i.test(options.expectedSha256)) throw new Error('更新包缺少可信 SHA-256 摘要')
  const controller = new AbortController()
  const signal = AbortSignal.any([options.signal, controller.signal])
  const abort = (message: string): void => controller.abort(new Error(message))
  let idleTimer: ReturnType<typeof setTimeout>
  const resetIdle = (ms: number): void => {
    clearTimeout(idleTimer)
    idleTimer = setTimeout(() => abort('更新包传输超时，请重试'), ms)
  }
  const totalTimer = setTimeout(
    () => abort('更新包下载超过最长时限，请重试'),
    DOWNLOAD_TIMEOUTS.total
  )
  let transferred = 0
  let windowBytes = 0
  const startedAt = Date.now()
  let windowAt = startedAt
  const speedTimer = options.allowSlowFallback
    ? setInterval(() => {
        const now = Date.now()
        const elapsed = now - windowAt
        if (
          now - startedAt >= DOWNLOAD_TIMEOUTS.speedGrace &&
          elapsed > 0 &&
          ((transferred - windowBytes) * 1000) / elapsed < DOWNLOAD_TIMEOUTS.minimumBytesPerSecond
        ) {
          abort('当前节点持续低速，正在尝试其他下载节点')
        }
        windowAt = now
        windowBytes = transferred
      }, DOWNLOAD_TIMEOUTS.speedWindow)
    : undefined
  resetIdle(DOWNLOAD_TIMEOUTS.headers)
  try {
    const response = await fetch(options.url, {
      headers: { 'User-Agent': options.userAgent },
      redirect: 'follow',
      signal
    })
    if (!response.ok || !response.body) {
      void response.body?.cancel().catch(() => {})
      throw new Error(`HTTP ${response.status}`)
    }
    resetIdle(DOWNLOAD_TIMEOUTS.idle)
    const total = options.expectedSize || Number(response.headers.get('content-length') || 0)
    const hash = createHash('sha256')
    const verify = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        transferred += chunk.byteLength
        if (options.expectedSize > 0 && transferred > options.expectedSize) {
          callback(new Error('更新包超过预期大小'))
          return
        }
        hash.update(chunk)
        resetIdle(DOWNLOAD_TIMEOUTS.idle)
        options.onProgress(transferred, total)
        callback(null, chunk)
      }
    })
    await pipeline(
      Readable.fromWeb(response.body as ReadableStream<Uint8Array>),
      verify,
      createWriteStream(options.destination),
      { signal }
    )
    if (transferred === 0 || (options.expectedSize > 0 && transferred !== options.expectedSize)) {
      throw new Error(`文件大小校验不一致 (${transferred} / ${options.expectedSize})`)
    }
    if (hash.digest('hex') !== options.expectedSha256.toLowerCase()) {
      throw new Error('SHA-256 完整性校验未通过，已拒绝更新包')
    }
  } catch (error) {
    if (controller.signal.aborted) throw controller.signal.reason
    throw error
  } finally {
    clearTimeout(idleTimer!)
    clearTimeout(totalTimer)
    clearInterval(speedTimer)
  }
}
