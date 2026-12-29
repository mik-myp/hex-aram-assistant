import { nativeImage, type NativeImage } from 'electron'
import { computeOcrCardBandCropRect, computeOcrWideFallbackRect } from '@shared/layoutGeometry'
import type {
  AugmentMeta,
  HudCaptureMaskRect,
  OcrEngineMode,
  OcrRecognizeResult,
  WindowBoundsRect
} from '@shared/types'
import { getIconFingerprintCount } from './iconFingerprintStore'
import { runBestAvailableOcrOnBuffer, runBestAvailableOcrOnBgra } from './ocrEngineRouter'
import { maskHudPixelsFromCapture } from './ocrCaptureMask'
import { terminateTesseractWorker, touchTesseractIdleTimer } from './tesseractOcrAdapter'
import {
  captureDesktopFallbackImage,
  captureWin32RegionBgra,
  isWin32FastCaptureAvailable,
  isExclusiveFullscreenSuspected
} from './win32ScreenCapture'
import {
  getWinNativeOcrSupportState,
  getWinrtNativeOcrLastError,
  terminateWinrtOcrWorker
} from './winrtOcrAdapter'

import {
  buildResultFromPass,
  recognizeFromCardBandBgra,
  getLastOcrStatsSummary,
  resetAutoOcrVisualCache as resetBandCache
} from './cardBandRecognition'
let partialFrameKey = ''
let partialFrames = 0
let lastAutoCaptureAt = -Infinity
export function resetAutoOcrVisualCache(resetSession = false): void {
  resetBandCache(resetSession)
  partialFrames = 0
  partialFrameKey = ''
  if (resetSession) lastAutoCaptureAt = -Infinity
}

export interface CaptureOcrOptions {
  mode?: 'auto-poll' | 'manual'
  skipIfUnchanged?: boolean
  /** A recent current-offer click whose visible cards all have compiled icon fingerprints. */
  skipOcrOnEmptyClickCheck?: boolean
  /** Let a newly observed click or reroll run an open offer's title OCR promptly. */
  prioritizeOpenOfferTextOcr?: boolean
  /** Raw physical pixels of the League game client area for zero-DPI-error Win32 BitBlt */
  trackedPhysicalBounds?: WindowBoundsRect
  /** Renderer label rectangles expressed as ratios of the tracked game client area. */
  hudCaptureMaskRects?: HudCaptureMaskRect[]
  offerCurrentlyOpen?: boolean
  hotWindowKey?: string
  /** Optional cold-probe text OCR interval override to match fountain/pending poll cadence. */
  textRetryIntervalMs?: number
}

export interface ExtendedOcrResult extends OcrRecognizeResult {
  skippedUnchanged?: boolean
  textOcrDeferred?: boolean
  /** True when the icon channel saw card-like structure, even if text OCR was deferred. */
  cardEvidence?: boolean
  visualChanged?: boolean
  partialIconEvidence?: boolean
  iconMatchCount?: number
  iconConfidence?: number
  diagnosticReason?:
    | 'low-contrast'
    | 'residual-too-high'
    | 'short-name-only-guard'
    | 'non-augment-title-guard'
    | 'ocr-error'
    | 'capture-error'
    | 'timeout'
}

export function getOcrDiagnosticStatus(preferredMode: OcrEngineMode = 'auto'): string {
  const fpCount = getIconFingerprintCount()
  const captureTag = isWin32FastCaptureAvailable() ? 'GDI局部抓屏' : '桌面抓屏'
  const nativeErr =
    process.platform === 'win32' && typeof getWinrtNativeOcrLastError === 'function'
      ? getWinrtNativeOcrLastError()
      : null
  const ocrTag =
    preferredMode === 'tesseract'
      ? 'Tesseract'
      : process.platform === 'win32'
        ? getWinNativeOcrSupportState() === false
          ? 'Tesseract兜底'
          : nativeErr
            ? `WinRT常驻管道(异常:${nativeErr})`
            : 'WinRT常驻管道'
        : 'Tesseract'
  return `${captureTag} + 图标指纹(${fpCount}张) + ${ocrTag} | ${getLastOcrStatsSummary()}`
}

export async function terminateOcrWorker(): Promise<void> {
  resetAutoOcrVisualCache(true)
  await terminateWinrtOcrWorker()
  await terminateTesseractWorker()
}

async function recognizeAugmentsFromNativeImage(
  natImg: NativeImage,
  augments: Record<string, AugmentMeta>,
  engineMode: OcrEngineMode,
  options: CaptureOcrOptions = {}
): Promise<ExtendedOcrResult> {
  const start = Date.now()
  const isAutoPoll = options.mode === 'auto-poll'
  if (natImg.isEmpty()) {
    return {
      success: false,
      matchedAugmentIds: [],
      cardSlots: [],
      rawTexts: [],
      confidence: 0,
      elapsedMs: Date.now() - start,
      diagnosticReason: 'capture-error',
      error: '画面图像为空'
    }
  }

  const size = natImg.getSize()
  const imgW = Math.max(320, size.width)
  const imgH = Math.max(240, size.height)

  if (imgW >= 800 && imgH >= 480) {
    const bandRect = computeOcrCardBandCropRect(imgW, imgH)
    const bandImg = natImg.crop(bandRect)
    const bandResult = await recognizeFromCardBandBgra({
      bandBgra: bandImg.toBitmap(),
      bandRect,
      gameW: imgW,
      gameH: imgH,
      augments,
      engineMode,
      isAutoPoll,
      skipIfUnchanged: Boolean(options.skipIfUnchanged),
      skipOcrOnEmptyClickCheck: options.skipOcrOnEmptyClickCheck,
      prioritizeOpenOfferTextOcr: options.prioritizeOpenOfferTextOcr,
      startMs: start,
      sourceTag: '',
      hudCaptureMaskRects: options.hudCaptureMaskRects,
      offerCurrentlyOpen: options.offerCurrentlyOpen,
      hotWindowKey: options.hotWindowKey,
      textRetryIntervalMs: options.textRetryIntervalMs,
      captureSlotRegion: (rect) => {
        const sub = natImg.crop(rect)
        if (sub.isEmpty()) return null
        const s = sub.getSize()
        return { bgra: sub.toBitmap(), width: s.width, height: s.height }
      }
    })
    if (
      bandResult.skippedUnchanged ||
      isAutoPoll ||
      bandResult.matchedAugmentIds.length >= 2 ||
      Boolean(options.hudCaptureMaskRects?.length)
    ) {
      return bandResult
    }
  }

  // Manual full-frame fallback (e.g. custom cropped screenshots imported in simulator)
  const fullPass = await runBestAvailableOcrOnBuffer(
    natImg.toPNG(),
    imgW,
    augments,
    engineMode,
    false,
    {
      stripOriginX: 0,
      stripScale: 1,
      gameW: imgW,
      gameH: imgH
    }
  )
  return buildResultFromPass(fullPass, imgW, imgH, start, '全图OCR', true, false)
}

export async function recognizeAugmentsFromDataUrl(
  imageDataUrl: string,
  augments: Record<string, AugmentMeta>,
  engineMode: OcrEngineMode = 'auto'
): Promise<OcrRecognizeResult> {
  const start = Date.now()
  touchTesseractIdleTimer()
  try {
    const base64Match = imageDataUrl.match(/^data:image\/[a-zA-Z0-9+.-]+;base64,(.+)$/)
    const imgBuf = base64Match
      ? Buffer.from(base64Match[1], 'base64')
      : Buffer.from(imageDataUrl, 'base64')
    return await recognizeAugmentsFromNativeImage(
      nativeImage.createFromBuffer(imgBuf),
      augments,
      engineMode,
      { mode: 'manual' }
    )
  } catch (err) {
    return {
      success: false,
      matchedAugmentIds: [],
      cardSlots: [],
      rawTexts: [],
      confidence: 0,
      elapsedMs: Date.now() - start,
      error: err instanceof Error ? err.message : 'OCR 识别异常'
    }
  }
}

export async function captureScreenAndRecognizeAugments(
  augments: Record<string, AugmentMeta>,
  trackedGameDipBounds?: WindowBoundsRect,
  engineMode: OcrEngineMode = 'auto',
  options: CaptureOcrOptions = {}
): Promise<ExtendedOcrResult> {
  const start = Date.now()
  const isAutoPoll = options.mode === 'auto-poll'
  if (
    isAutoPoll &&
    !options.prioritizeOpenOfferTextOcr &&
    isExclusiveFullscreenSuspected() &&
    start - lastAutoCaptureAt < 8000
  ) {
    return {
      success: false,
      skippedUnchanged: true,
      visualChanged: false,
      matchedAugmentIds: [],
      cardSlots: [],
      rawTexts: [],
      confidence: 0,
      elapsedMs: 0
    }
  }
  if (isAutoPoll) lastAutoCaptureAt = start

  try {
    // Fast Path (Windows): Win32 BitBlt captures ONLY the ~11% card band in physical pixels (~2ms!)
    const phys = options.trackedPhysicalBounds
    if (process.platform === 'win32' && phys && phys.width >= 800 && phys.height >= 480) {
      const bandRect = computeOcrCardBandCropRect(phys.width, phys.height)
      const captured = captureWin32RegionBgra({
        x: phys.x + bandRect.x,
        y: phys.y + bandRect.y,
        width: bandRect.width,
        height: bandRect.height
      })
      if (captured) {
        try {
          const result = await recognizeFromCardBandBgra({
            bandBgra: captured.bgra,
            bandRect,
            gameW: phys.width,
            gameH: phys.height,
            augments,
            engineMode,
            isAutoPoll,
            skipIfUnchanged: Boolean(options.skipIfUnchanged),
            skipOcrOnEmptyClickCheck: options.skipOcrOnEmptyClickCheck,
            prioritizeOpenOfferTextOcr: options.prioritizeOpenOfferTextOcr,
            startMs: start,
            sourceTag: 'GDI·',
            hudCaptureMaskRects: options.hudCaptureMaskRects,
            offerCurrentlyOpen: options.offerCurrentlyOpen,
            hotWindowKey: options.hotWindowKey,
            textRetryIntervalMs: options.textRetryIntervalMs,
            captureSlotRegion: (rect) =>
              captureWin32RegionBgra({
                x: phys.x + rect.x,
                y: phys.y + rect.y,
                width: rect.width,
                height: rect.height
              })
          })
          const key = `${phys.x}:${phys.y}:${phys.width}:${phys.height}`
          if (!result.skippedUnchanged) {
            partialFrames =
              isAutoPoll && result.matchedAugmentIds.length < 2 && result.partialIconEvidence
                ? (partialFrameKey === key ? partialFrames : 0) + 1
                : 0
            partialFrameKey = key
          }
          // The wide fallback is a second-stage text probe. A deferred card-band
          // result has not earned another capture yet, so it must remain on the
          // shared hot/cold OCR budget.
          const autoWide =
            isAutoPoll &&
            !result.skippedUnchanged &&
            result.textOcrDeferred !== true &&
            partialFrames >= 2
          if (partialFrames === 1) resetBandCache()
          if ((!isAutoPoll || autoWide) && result.matchedAugmentIds.length < 2) {
            partialFrames = 0
            const wideRect = computeOcrWideFallbackRect(phys.width, phys.height)
            const wide = captureWin32RegionBgra({
              ...wideRect,
              x: phys.x + wideRect.x,
              y: phys.y + wideRect.y
            })
            if (wide) {
              try {
                const masked = maskHudPixelsFromCapture(
                  wide.bgra,
                  wideRect.width,
                  wideRect.height,
                  wideRect,
                  phys.width,
                  phys.height,
                  options.hudCaptureMaskRects ?? []
                )
                const pass = await runBestAvailableOcrOnBgra(
                  masked,
                  wideRect.width,
                  wideRect.height,
                  augments,
                  engineMode,
                  isAutoPoll,
                  { stripOriginX: wideRect.x, stripScale: 1, gameW: phys.width, gameH: phys.height }
                )
                if (pass.matchedIds.length > result.matchedAugmentIds.length) {
                  return {
                    ...buildResultFromPass(
                      pass,
                      phys.width,
                      phys.height,
                      start,
                      'GDI·宽带OCR',
                      true,
                      isAutoPoll
                    ),
                    capturedAt: start
                  }
                }
              } finally {
                wide.release?.()
              }
            }
          }
          return { ...result, capturedAt: start }
        } finally {
          captured.release?.()
        }
      }
    }

    // Fallback Path: desktopCapturer (macOS, exclusive fullscreen fallback, or untracked window)
    const fallbackCapturedAt = Date.now()
    const gameImage = await captureDesktopFallbackImage(trackedGameDipBounds, isAutoPoll)
    if (!gameImage) {
      return {
        success: false,
        matchedAugmentIds: [],
        cardSlots: [],
        rawTexts: [],
        confidence: 0,
        elapsedMs: Date.now() - start,
        capturedAt: fallbackCapturedAt,
        diagnosticReason: 'capture-error',
        error:
          '未获取到屏幕画面（请在游戏视频设置中使用无边框模式，或在 HUD 位置校准台导入截图验证）'
      }
    }

    return {
      ...(await recognizeAugmentsFromNativeImage(gameImage, augments, engineMode, options)),
      capturedAt: fallbackCapturedAt
    }
  } catch (err) {
    return {
      success: false,
      matchedAugmentIds: [],
      cardSlots: [],
      rawTexts: [],
      confidence: 0,
      elapsedMs: Date.now() - start,
      diagnosticReason: 'capture-error',
      error: err instanceof Error ? err.message : '屏幕捕获失败'
    }
  }
}
