import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { app, type NativeImage } from 'electron'
import { createWorker, type Worker } from 'tesseract.js'
import type { AugmentMeta } from '@shared/types'
import { matchWordsAdaptiveColumns, type ParsedOcrPass } from './ocrColumnMatcher'
import { ensureTesseractLangData } from './tesseractLangData'
export { ensureTesseractLangData } from './tesseractLangData'
export {
  computeSignatureDiff,
  hasVisualFrameChanged,
  computeBgraVisualSignature
} from '@shared/visualSignature'

const OCR_IDLE_RELEASE_MS = 18_000

let ocrWorkerPromise: Promise<Worker> | null = null
let ocrIdleTimer: NodeJS.Timeout | null = null
let activeTesseractJobs = 0
let workerGeneration = 0

export function touchTesseractIdleTimer(onIdle?: () => void): void {
  if (ocrIdleTimer) {
    clearTimeout(ocrIdleTimer)
    ocrIdleTimer = null
  }
  if (activeTesseractJobs > 0) return
  ocrIdleTimer = setTimeout(() => {
    ocrIdleTimer = null
    if (activeTesseractJobs === 0) {
      terminateTesseractWorker().catch(() => {})
      onIdle?.()
    }
  }, OCR_IDLE_RELEASE_MS)
}

function resolveTesseractCachePath(): string | undefined {
  try {
    if (typeof app?.getPath === 'function') {
      const dir = join(app.getPath('userData'), 'tesseract-cache')
      mkdirSync(dir, { recursive: true })
      return dir
    }
  } catch {
    // ignore in tests or restricted environments
  }
  return undefined
}

async function getOcrWorker(): Promise<Worker> {
  if (!ocrWorkerPromise) {
    const cachePath = resolveTesseractCachePath()
    ocrWorkerPromise = (async () => {
      if (!cachePath) throw new Error('OCR language cache unavailable')
      const { gzip } = await ensureTesseractLangData({ cachePath })
      return createWorker('chi_sim', 1, { langPath: cachePath, cachePath, gzip, logger: () => {} })
    })().catch((err) => {
      ocrWorkerPromise = null
      throw err
    })
  }
  return ocrWorkerPromise
}

export async function terminateTesseractWorker(): Promise<void> {
  workerGeneration++
  if (ocrIdleTimer) {
    clearTimeout(ocrIdleTimer)
    ocrIdleTimer = null
  }
  if (ocrWorkerPromise) {
    const p = ocrWorkerPromise
    ocrWorkerPromise = null
    try {
      const w = await p
      await w.terminate()
    } catch {
      // ignore
    }
  }
}

export function computeStripVisualSignature(stripImg: NativeImage): {
  sig: Uint8Array
  contrastSpan: number
} {
  const tiny = stripImg.resize({ width: 24, height: 6, quality: 'good' })
  const bmp = tiny.toBitmap()
  const pixelCount = Math.min(24 * 6, Math.floor(bmp.length / 4))
  const sig = new Uint8Array(pixelCount)
  let minL = 255
  let maxL = 0
  for (let i = 0; i < pixelCount; i++) {
    const base = i * 4
    const luma = (bmp[base] * 114 + bmp[base + 1] * 587 + bmp[base + 2] * 299) / 1000
    const v = Math.round(luma)
    sig[i] = v
    if (v < minL) minL = v
    if (v > maxL) maxL = v
  }
  return { sig, contrastSpan: maxL - minL }
}

export async function runTesseractPassOnBuffer(
  buf: Buffer,
  stripWidthHint: number,
  augments: Record<string, AugmentMeta>,
  geomHint?: { stripOriginX: number; stripScale: number; gameW: number; gameH: number }
): Promise<ParsedOcrPass> {
  activeTesseractJobs++
  if (ocrIdleTimer) {
    clearTimeout(ocrIdleTimer)
    ocrIdleTimer = null
  }
  try {
    const generation = workerGeneration
    const worker = await getOcrWorker()
    if (generation !== workerGeneration || !ocrWorkerPromise) {
      throw new Error('Tesseract worker terminated before recognize')
    }
    // Tesseract v6 disables non-text outputs by default; positions live in blocks, not data.words.
    let ret: Awaited<ReturnType<Worker['recognize']>>
    try {
      ret = await worker.recognize(buf, {}, { blocks: true })
    } catch (error) {
      if (generation === workerGeneration) {
        void terminateTesseractWorker().catch(() => {})
      }
      throw error
    }
    const fullText = ret.data.text || ''
    const rawLines = fullText
      .split(/[\r\n]+/)
      .map((s) => s.trim())
      .filter(Boolean)

    const normWords = (ret.data.blocks ?? [])
      .flatMap((block) => block.paragraphs)
      .flatMap((paragraph) => paragraph.lines)
      .flatMap((line) => line.words)
      .filter(
        (w) =>
          w.text?.trim() &&
          w.bbox &&
          Number.isFinite(w.bbox.x0) &&
          Number.isFinite(w.bbox.x1) &&
          w.bbox.x1 > w.bbox.x0
      )
      .map((w) => ({
        t: w.text.trim(),
        x0: w.bbox.x0,
        x1: w.bbox.x1,
        y0: w.bbox.y0,
        y1: w.bbox.y1
      }))

    return matchWordsAdaptiveColumns(normWords, stripWidthHint, rawLines, augments, geomHint)
  } finally {
    activeTesseractJobs = Math.max(0, activeTesseractJobs - 1)
    if (activeTesseractJobs === 0 && ocrWorkerPromise) {
      touchTesseractIdleTimer()
    }
  }
}
