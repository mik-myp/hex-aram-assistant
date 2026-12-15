import { nativeImage } from 'electron'
import type { AugmentMeta, OcrEngineMode } from '@shared/types'
import { runTesseractPassOnBuffer, touchTesseractIdleTimer, terminateTesseractWorker } from './tesseractOcrAdapter'
import { getWinNativeOcrSupportState, isWinrtWorkerAlive, tryWindowsNativeOcrOnBuffer, type ParsedOcrPass } from './winrtOcrAdapter'
import { recordOcrTelemetry } from './ocrTelemetry'

async function safeTesseract(
  png: Buffer, width: number, augments: Record<string, AugmentMeta>,
  geometry?: { stripOriginX: number; stripScale: number; gameW: number; gameH: number },
  prior: ParsedOcrPass = { matchedIds: [], slotMap: new Map(), rawLines: [], avgConf: 0 }
): Promise<ParsedOcrPass> {
  let timer: ReturnType<typeof setTimeout> | undefined
  let timedOut = false
  recordOcrTelemetry('tesseractTriggers')
  try {
    const pass = await Promise.race([
      runTesseractPassOnBuffer(png, width, augments, geometry),
      new Promise<never>((_, reject) => { timer = setTimeout(() => {
        timedOut = true
        void terminateTesseractWorker().catch(() => {})
        reject(new Error('Tesseract timeout'))
      }, 4500) })
    ])
    recordOcrTelemetry(pass.matchedIds.length ? 'tesseractHits' : 'tesseractEmpty')
    return pass.matchedIds.length > prior.matchedIds.length ? pass : prior
  } catch {
    recordOcrTelemetry(timedOut ? 'tesseractTimeouts' : 'tesseractFailures')
    return prior.matchedIds.length > 0 ? prior
      : { ...prior, diagnosticReason: timedOut ? 'timeout' : 'ocr-error' }
  }
  finally { if (timer) clearTimeout(timer) }
}

let lastPrewarmAt = 0

/** Start the resident Windows OCR worker after mode admission, away from the first card offer. */
export function prewarmWindowsNativeOcr(): void {
  const now = Date.now()
  if (process.platform !== 'win32' || isWinrtWorkerAlive() || now - lastPrewarmAt < 25_000) return
  lastPrewarmAt = now
  const blank = Buffer.alloc(8 * 8 * 4, 255)
  const png = nativeImage.createFromBitmap(blank, { width: 8, height: 8 }).toPNG()
  void tryWindowsNativeOcrOnBuffer(png, 8, {}, () => touchTesseractIdleTimer()).catch(() => {})
}

export async function runBestAvailableOcrOnBuffer(
  pngBuf: Buffer,
  stripWidthHint: number,
  augments: Record<string, AugmentMeta>,
  engineMode: OcrEngineMode,
  isAutoPoll: boolean,
  geomHint?: { stripOriginX: number; stripScale: number; gameW: number; gameH: number }
): Promise<ParsedOcrPass> {
  if (engineMode === 'tesseract') {
    return safeTesseract(pngBuf, stripWidthHint, augments, geomHint)
  }

  let imageBuffer = pngBuf
  let width = stripWidthHint
  let adjustedGeometry = geomHint
  try {
    const image = nativeImage.createFromBuffer(pngBuf)
    const size = image.getSize()
    const largest = Math.max(size.width, size.height)
    if (largest > 2500) {
      const factor = 2400 / largest
      width = Math.max(1, Math.round(size.width * factor))
      imageBuffer = image.resize({ width, height: Math.max(1, Math.round(size.height * factor)), quality: 'good' }).toPNG()
      adjustedGeometry = geomHint ? { ...geomHint, stripScale: geomHint.stripScale * factor } : undefined
    }
  } catch {
    // Keep the original encoded strip when its dimensions cannot be decoded here.
  }

  recordOcrTelemetry('winrtAttempts')
  const winOutcome = await tryWindowsNativeOcrOnBuffer(
    imageBuffer, width, augments, () => touchTesseractIdleTimer(), adjustedGeometry
  )
  recordOcrTelemetry(winOutcome.status === 'ok' ? (winOutcome.pass?.matchedIds.length ? 'winrtHits' : 'winrtEmpty') : 'winrtErrors')
  if (winOutcome.status === 'ok' && winOutcome.pass) {
    if (isAutoPoll || winOutcome.pass.matchedIds.length >= 2) return winOutcome.pass
    return safeTesseract(imageBuffer, width, augments, adjustedGeometry, winOutcome.pass)
  }

  // WinRT may disappear between capability probes, time out on cold start, or
  // fail for a single frame. Auto recognition always has the local OCR fallback.
  if (process.platform === 'win32' && getWinNativeOcrSupportState() !== false &&
      winOutcome.errorCode === 'cold-timeout') {
    recordOcrTelemetry('winrtAttempts')
    const retry = await tryWindowsNativeOcrOnBuffer(
      imageBuffer, width, augments, () => touchTesseractIdleTimer(), adjustedGeometry
    )
    recordOcrTelemetry(retry.status === 'ok' ? (retry.pass?.matchedIds.length ? 'winrtHits' : 'winrtEmpty') : 'winrtErrors')
    if (retry.status === 'ok' && retry.pass && (retry.pass.matchedIds.length > 0 || !isAutoPoll)) {
      return retry.pass
    }
  }
  const fallback = await safeTesseract(imageBuffer, width, augments, adjustedGeometry)
  if (fallback.matchedIds.length === 0 && !fallback.diagnosticReason && winOutcome.status === 'error') {
    return { ...fallback, diagnosticReason: winOutcome.errorCode?.includes('timeout') ? 'timeout' : 'ocr-error' }
  }
  return fallback
}
