import { nativeImage } from 'electron'
import type { AugmentMeta, OcrEngineMode } from '@shared/types'
import {
  runTesseractPassOnBuffer,
  touchTesseractIdleTimer,
  terminateTesseractWorker
} from './tesseractOcrAdapter'
import {
  getWinNativeOcrSupportState,
  isWinrtWorkerAlive,
  tryWindowsNativeOcrOnBuffer,
  tryWindowsNativeOcrOnBgra,
  type ParsedOcrPass,
  type WinNativeOcrOutcome
} from './winrtOcrAdapter'
import { recordOcrTelemetry } from './ocrTelemetry'
import { perfTelemetry } from '../logger/perfTelemetry'
import { isExplicitStatAnvilText } from './statAnvilTextGuard'

export interface AutoTesseractRescueOptions {
  allow: boolean
  onTriggered?: () => void
}

async function safeTesseract(
  png: Buffer,
  width: number,
  augments: Record<string, AugmentMeta>,
  geometry?: { stripOriginX: number; stripScale: number; gameW: number; gameH: number },
  prior: ParsedOcrPass = { matchedIds: [], slotMap: new Map(), rawLines: [], avgConf: 0 }
): Promise<ParsedOcrPass> {
  let timer: ReturnType<typeof setTimeout> | undefined
  let timedOut = false
  recordOcrTelemetry('tesseractTriggers')
  perfTelemetry.record('tesseractOcrCount')
  try {
    const passTask = runTesseractPassOnBuffer(png, width, augments, geometry)
    // Always observe late rejections on the raced task so a timeout + worker termination
    // never leaks TypeError("Cannot read properties of null (reading 'postMessage')") as unhandledRejection.
    void passTask.catch(() => {})
    const pass = await Promise.race([
      passTask,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          timedOut = true
          void terminateTesseractWorker().catch(() => {})
          reject(new Error('Tesseract timeout'))
        }, 4500)
      })
    ])
    recordOcrTelemetry(pass.matchedIds.length ? 'tesseractHits' : 'tesseractEmpty')
    if (pass.matchedIds.length > prior.matchedIds.length) return pass
    if (prior.matchedIds.length === 0 && pass.rawLines.length > prior.rawLines.length) return pass
    return prior
  } catch {
    recordOcrTelemetry(timedOut ? 'tesseractTimeouts' : 'tesseractFailures')
    return prior.matchedIds.length > 0
      ? prior
      : { ...prior, diagnosticReason: timedOut ? 'timeout' : 'ocr-error' }
  } finally {
    if (timer) clearTimeout(timer)
  }
}

let lastPrewarmAt = 0

/** Start the resident Windows OCR worker after mode admission, away from the first card offer. */
export function prewarmWindowsNativeOcr(): void {
  const now = Date.now()
  if (process.platform !== 'win32' || isWinrtWorkerAlive() || now - lastPrewarmAt < 25_000) return
  lastPrewarmAt = now
  const blank = Buffer.alloc(8 * 8 * 4, 255)
  void tryWindowsNativeOcrOnBgra(blank, 8, 8, {}, () => touchTesseractIdleTimer()).catch(() => {})
}

export async function runBestAvailableOcrOnBgra(
  bgra: Buffer,
  width: number,
  height: number,
  augments: Record<string, AugmentMeta>,
  engineMode: OcrEngineMode,
  isAutoPoll: boolean,
  geomHint?: { stripOriginX: number; stripScale: number; gameW: number; gameH: number },
  autoTesseractRescue?: AutoTesseractRescueOptions
): Promise<ParsedOcrPass> {
  let bitmap = bgra
  let targetWidth = width
  let targetHeight = height
  let geometry = geomHint
  if (Math.max(width, height) > 2500) {
    const factor = 2400 / Math.max(width, height)
    targetWidth = Math.max(1, Math.round(width * factor))
    targetHeight = Math.max(1, Math.round(height * factor))
    bitmap = nativeImage
      .createFromBitmap(bgra, { width, height })
      .resize({ width: targetWidth, height: targetHeight, quality: 'good' })
      .toBitmap()
    geometry = geomHint ? { ...geomHint, stripScale: geomHint.stripScale * factor } : undefined
  }
  const png = (): Buffer =>
    nativeImage.createFromBitmap(bitmap, { width: targetWidth, height: targetHeight }).toPNG()
  if (engineMode === 'tesseract') return safeTesseract(png(), targetWidth, augments, geometry)
  return routeOcrWithFallback(
    () =>
      tryWindowsNativeOcrOnBgra(
        bitmap,
        targetWidth,
        targetHeight,
        augments,
        () => touchTesseractIdleTimer(),
        geometry
      ),
    png,
    targetWidth,
    augments,
    isAutoPoll,
    geometry,
    autoTesseractRescue
  )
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
      imageBuffer = image
        .resize({ width, height: Math.max(1, Math.round(size.height * factor)), quality: 'good' })
        .toPNG()
      adjustedGeometry = geomHint
        ? { ...geomHint, stripScale: geomHint.stripScale * factor }
        : undefined
    }
  } catch {
    // Keep the original encoded strip when its dimensions cannot be decoded here.
  }

  return routeOcrWithFallback(
    () =>
      tryWindowsNativeOcrOnBuffer(
        imageBuffer,
        width,
        augments,
        () => touchTesseractIdleTimer(),
        adjustedGeometry
      ),
    () => imageBuffer,
    width,
    augments,
    isAutoPoll,
    adjustedGeometry
  )
}

async function routeOcrWithFallback(
  recognize: () => Promise<WinNativeOcrOutcome>,
  png: () => Buffer,
  width: number,
  augments: Record<string, AugmentMeta>,
  isAutoPoll: boolean,
  adjustedGeometry?: { stripOriginX: number; stripScale: number; gameW: number; gameH: number },
  autoTesseractRescue?: AutoTesseractRescueOptions
): Promise<ParsedOcrPass> {
  recordOcrTelemetry('winrtAttempts')
  const winOutcome = await recognize()
  recordOcrTelemetry(
    winOutcome.status === 'ok'
      ? winOutcome.pass?.matchedIds.length
        ? 'winrtHits'
        : 'winrtEmpty'
      : 'winrtErrors'
  )
  if (winOutcome.status === 'ok' && winOutcome.pass) {
    if (winOutcome.pass.matchedIds.length >= 2) return winOutcome.pass
    if (isAutoPoll) {
      if (
        autoTesseractRescue?.allow &&
        winOutcome.pass.matchedIds.length === 0 &&
        !isExplicitStatAnvilText(winOutcome.pass.rawLines)
      ) {
        autoTesseractRescue.onTriggered?.()
        return safeTesseract(png(), width, augments, adjustedGeometry, winOutcome.pass)
      }
      return winOutcome.pass
    }
    return safeTesseract(png(), width, augments, adjustedGeometry, winOutcome.pass)
  }

  // WinRT may disappear between capability probes, time out on cold start, or
  // fail for a single frame. Auto recognition always has the local OCR fallback.
  if (
    process.platform === 'win32' &&
    getWinNativeOcrSupportState() !== false &&
    winOutcome.errorCode === 'cold-timeout'
  ) {
    recordOcrTelemetry('winrtAttempts')
    const retry = await recognize()
    recordOcrTelemetry(
      retry.status === 'ok'
        ? retry.pass?.matchedIds.length
          ? 'winrtHits'
          : 'winrtEmpty'
        : 'winrtErrors'
    )
    if (
      retry.status === 'ok' &&
      retry.pass &&
      (retry.pass.matchedIds.length > 0 ||
        !isAutoPoll ||
        isExplicitStatAnvilText(retry.pass.rawLines))
    ) {
      return retry.pass
    }
  }
  const fallback = await safeTesseract(png(), width, augments, adjustedGeometry)
  // A readable anvil title is a successful negative result. A stale WinRT error would
  // bypass the title guard and promote the anvil's shared icons to an augment offer.
  if (
    fallback.matchedIds.length === 0 &&
    !fallback.diagnosticReason &&
    winOutcome.status === 'error' &&
    !isExplicitStatAnvilText(fallback.rawLines)
  ) {
    return {
      ...fallback,
      diagnosticReason: winOutcome.errorCode?.includes('timeout') ? 'timeout' : 'ocr-error'
    }
  }
  return fallback
}
