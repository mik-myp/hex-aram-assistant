import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { open, stat } from 'node:fs/promises'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream } from 'node:stream/web'

export interface ParallelDownloadConfig {
  minFileSize?: number
  chunkSize?: number
  concurrency?: number
  maxChunkRetries?: number
}

interface DownloadOptions {
  url: string
  destination: string
  expectedSize: number
  expectedSha256: string
  userAgent: string
  signal: AbortSignal
  allowSlowFallback?: boolean
  supportsRange?: boolean
  parallel?: boolean | ParallelDownloadConfig
  onProgress: (transferred: number, total: number) => void
}

export const DOWNLOAD_TIMEOUTS = {
  headers: 10_000,
  idle: 15_000,
  total: 10 * 60_000,
  speedGrace: 16_000,
  speedWindow: 8_000,
  minimumBytesPerSecond: 128 * 1024
} as const

export const PARALLEL_DOWNLOAD = {
  minFileSize: 8 * 1024 * 1024,
  chunkSize: 4 * 1024 * 1024,
  concurrency: 6,
  maxChunkRetries: 2
} as const

class RangeUnsupportedError extends Error {
  constructor() {
    super('Server returned full content instead of 206 Partial Content')
  }
}

interface ResolvedParallelConfig {
  enabled: boolean
  minFileSize: number
  chunkSize: number
  concurrency: number
  maxChunkRetries: number
}

function resolveParallelConfig(options: DownloadOptions): ResolvedParallelConfig {
  if (options.supportsRange === false || options.parallel === false || options.expectedSize <= 0) {
    return { enabled: false, ...PARALLEL_DOWNLOAD }
  }
  const overrides = typeof options.parallel === 'object' ? options.parallel : {}
  const minFileSize = Math.max(1, overrides.minFileSize ?? PARALLEL_DOWNLOAD.minFileSize)
  const chunkSize = Math.max(1024, overrides.chunkSize ?? PARALLEL_DOWNLOAD.chunkSize)
  const concurrency = Math.max(
    1,
    Math.min(8, overrides.concurrency ?? PARALLEL_DOWNLOAD.concurrency)
  )
  const maxChunkRetries = Math.max(
    0,
    overrides.maxChunkRetries ?? PARALLEL_DOWNLOAD.maxChunkRetries
  )
  const enabled = options.expectedSize >= minFileSize && options.expectedSize > chunkSize
  return { enabled, minFileSize, chunkSize, concurrency, maxChunkRetries }
}

async function verifyFileIntegrity(
  destination: string,
  expectedSize: number,
  expectedSha256: string,
  signal: AbortSignal
): Promise<void> {
  signal.throwIfAborted()
  const info = await stat(destination)
  if (info.size === 0 || (expectedSize > 0 && info.size !== expectedSize)) {
    throw new Error(`文件大小校验不一致 (${info.size} / ${expectedSize})`)
  }
  const hash = createHash('sha256')
  const stream = createReadStream(destination)
  const onAbort = (): void => {
    stream.destroy(signal.reason instanceof Error ? signal.reason : new Error('下载已取消'))
  }
  signal.addEventListener('abort', onAbort, { once: true })
  try {
    for await (const chunk of stream) {
      hash.update(chunk as Buffer)
    }
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
  signal.throwIfAborted()
  if (hash.digest('hex') !== expectedSha256.toLowerCase()) {
    throw new Error('SHA-256 完整性校验未通过，已拒绝更新包')
  }
}

async function downloadParallelRanges(
  options: DownloadOptions,
  config: ResolvedParallelConfig,
  signal: AbortSignal,
  resetIdle: (ms: number) => void,
  reportDelta: (delta: number) => void
): Promise<void> {
  const total = options.expectedSize
  const chunks: Array<{ start: number; end: number }> = []
  for (let start = 0; start < total; start += config.chunkSize) {
    chunks.push({ start, end: Math.min(total - 1, start + config.chunkSize - 1) })
  }
  const handle = await open(options.destination, 'w')
  try {
    await handle.truncate(total)
    let nextIndex = 0
    const workerCount = Math.min(config.concurrency, chunks.length)
    const fetchChunk = async (start: number, end: number): Promise<void> => {
      const expectedLength = end - start + 1
      let lastError: unknown
      for (let attempt = 0; attempt <= config.maxChunkRetries; attempt++) {
        signal.throwIfAborted()
        let written = 0
        let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
        try {
          const response = await fetch(options.url, {
            headers: {
              'User-Agent': options.userAgent,
              Range: `bytes=${start}-${end}`,
              'Accept-Encoding': 'identity'
            },
            redirect: 'follow',
            signal
          })
          if (response.status === 200) {
            void response.body?.cancel().catch(() => {})
            throw new RangeUnsupportedError()
          }
          if (!response.ok || !response.body) {
            void response.body?.cancel().catch(() => {})
            throw new Error(`HTTP ${response.status}`)
          }
          const expectedRange = `bytes ${start}-${end}/${total}`
          if (response.status !== 206 || response.headers.get('content-range') !== expectedRange) {
            void response.body.cancel().catch(() => {})
            throw new RangeUnsupportedError()
          }
          resetIdle(DOWNLOAD_TIMEOUTS.idle)
          reader = response.body.getReader()
          for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            if (!value || value.byteLength === 0) continue
            if (written + value.byteLength > expectedLength) {
              throw new Error('更新包超过预期大小')
            }
            const buf = Buffer.from(value.buffer, value.byteOffset, value.byteLength)
            await handle.write(buf, 0, buf.byteLength, start + written)
            written += buf.byteLength
            resetIdle(DOWNLOAD_TIMEOUTS.idle)
            reportDelta(buf.byteLength)
          }
          if (written !== expectedLength) {
            throw new Error(`分片大小校验不一致 (${written} / ${expectedLength})`)
          }
          return
        } catch (error) {
          if (reader) {
            await reader.cancel().catch(() => {})
            reader.releaseLock()
          }
          if (written > 0) reportDelta(-written)
          if (error instanceof RangeUnsupportedError || signal.aborted) throw error
          lastError = error
        }
      }
      throw lastError
    }

    const workers = Array.from({ length: workerCount }, async () => {
      for (;;) {
        const index = nextIndex++
        if (index >= chunks.length) return
        const chunk = chunks[index]
        await fetchChunk(chunk.start, chunk.end)
      }
    })
    await Promise.all(workers)
  } finally {
    await handle.close().catch(() => {})
  }
  await verifyFileIntegrity(options.destination, total, options.expectedSha256, signal)
}

async function downloadSingleStream(
  options: DownloadOptions,
  signal: AbortSignal,
  resetIdle: (ms: number) => void,
  reportDelta: (delta: number, total: number) => void
): Promise<void> {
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
  let transferred = 0
  const verify = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      transferred += chunk.byteLength
      if (options.expectedSize > 0 && transferred > options.expectedSize) {
        callback(new Error('更新包超过预期大小'))
        return
      }
      hash.update(chunk)
      resetIdle(DOWNLOAD_TIMEOUTS.idle)
      reportDelta(chunk.byteLength, total)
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
}

/** Bound headers, body stalls and the whole attempt; uses multi-connection Range download for large assets. */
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
  let maxReported = 0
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
  const parallel = resolveParallelConfig(options)
  try {
    if (parallel.enabled) {
      try {
        await downloadParallelRanges(options, parallel, signal, resetIdle, (delta) => {
          transferred = Math.max(0, transferred + delta)
          if (transferred > maxReported) {
            maxReported = transferred
            options.onProgress(maxReported, options.expectedSize)
          }
        })
        return
      } catch (error) {
        if (!(error instanceof RangeUnsupportedError)) throw error
        transferred = 0
        maxReported = 0
        windowBytes = 0
        resetIdle(DOWNLOAD_TIMEOUTS.headers)
      }
    }
    await downloadSingleStream(options, signal, resetIdle, (delta, total) => {
      transferred += delta
      if (transferred > maxReported) {
        maxReported = transferred
        options.onProgress(maxReported, total)
      }
    })
  } catch (error) {
    if (controller.signal.aborted) throw controller.signal.reason
    throw error
  } finally {
    clearTimeout(idleTimer!)
    clearTimeout(totalTimer)
    clearInterval(speedTimer)
  }
}
