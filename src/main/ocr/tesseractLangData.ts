import * as fs from 'node:fs/promises'
import path from 'node:path'
import { DEFAULT_CN_STATS_ENDPOINT } from '@shared/cnStatsEndpoint'
import { setTesseractLangSource } from './ocrTelemetry'

const LIMIT = 32 * 1024 * 1024
const failedUntil = new Map<string, number>()
const pending = new Map<string, Promise<{ gzip: boolean }>>()
const isGzip = (bytes: Uint8Array): boolean =>
  bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b
type LangOptions = {
  cachePath: string
  mirrorEndpoint?: string
  fetchImpl?: typeof fetch
  fsApi?: Pick<typeof fs, 'readFile' | 'mkdir' | 'writeFile' | 'rename' | 'unlink'>
  pathApi?: typeof path
  now?: () => number
}

function mirrorOrigin(endpoint: string): string | null {
  try {
    const url = new URL(endpoint)
    return url.protocol === 'https:' && !url.username && !url.password ? url.origin : null
  } catch {
    return null
  }
}

async function prepare({
  cachePath,
  mirrorEndpoint = DEFAULT_CN_STATS_ENDPOINT,
  fetchImpl = fetch,
  fsApi = fs,
  pathApi = path,
  now = Date.now
}: LangOptions): Promise<{ gzip: boolean }> {
  const compressed = pathApi.join(cachePath, 'chi_sim.traineddata.gz')
  for (const [filename, gzip] of [
    [compressed, true],
    [pathApi.join(cachePath, 'chi_sim.traineddata'), false]
  ] as const) {
    try {
      const bytes = await fsApi.readFile(filename)
      if (bytes.length && (!gzip || isGzip(bytes))) {
        setTesseractLangSource('local-cache')
        return { gzip }
      }
    } catch {}
  }
  if ((failedUntil.get(cachePath) ?? 0) > now()) throw new Error('OCR language data cooldown')
  const origin = mirrorOrigin(mirrorEndpoint)
  const suffix = '/npm/@tesseract.js-data/chi_sim/4.0.0_best_int/chi_sim.traineddata.gz'
  const sources = [
    ...(origin
      ? [{ url: origin + '/ocr-data/chi_sim.traineddata.gz', source: 'mirror' as const }]
      : []),
    { url: 'https://cdn.jsdelivr.net' + suffix, source: 'jsdelivr' as const },
    { url: 'https://fastly.jsdelivr.net' + suffix, source: 'jsdelivr' as const }
  ]
  const temporary = pathApi.join(cachePath, 'chi_sim.traineddata.gz.tmp')
  for (const { url, source } of sources) {
    try {
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(8000) })
      if (!response.ok || Number(response.headers.get('content-length') ?? 0) > LIMIT)
        throw new Error('Invalid OCR language response')
      const reader = response.body?.getReader()
      if (!reader) throw new Error('Empty OCR language response')
      const chunks: Uint8Array[] = []
      let length = 0
      try {
        while (true) {
          const chunk = await reader.read()
          if (chunk.done) break
          length += chunk.value.byteLength
          if (length > LIMIT) {
            await reader.cancel()
            throw new Error('OCR language data too large')
          }
          chunks.push(chunk.value)
        }
      } finally {
        reader.releaseLock()
      }
      const bytes = Buffer.concat(chunks)
      if (!isGzip(bytes)) throw new Error('Invalid OCR language gzip')
      await fsApi.mkdir(cachePath, { recursive: true })
      await fsApi.writeFile(temporary, bytes)
      await fsApi.rename(temporary, compressed)
      failedUntil.delete(cachePath)
      setTesseractLangSource(source)
      return { gzip: true }
    } catch {
      await fsApi.unlink(temporary).catch(() => {})
    }
  }
  setTesseractLangSource('failed')
  failedUntil.set(cachePath, now() + 60_000)
  throw new Error('OCR language data unavailable')
}

export function ensureTesseractLangData(options: LangOptions): Promise<{ gzip: boolean }> {
  const existing = pending.get(options.cachePath)
  if (existing) return existing
  const operation = prepare(options).finally(() => pending.delete(options.cachePath))
  pending.set(options.cachePath, operation)
  return operation
}
