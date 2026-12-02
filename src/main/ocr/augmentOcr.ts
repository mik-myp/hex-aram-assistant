import { nativeImage, type NativeImage } from 'electron'
import {
  buildResolutionAwareCardSlots,
  computeGameAugmentCardBoxesForCount,
  computeOcrCardBandCropRect,
  computeOcrTitleStripCropRect
} from '@shared/layoutGeometry'
import type {
  AugmentMeta,
  AugmentOfferSlotIndex,
  CardSlotAnchor,
  HudCaptureMaskRect,
  OcrEngineMode,
  OcrRecognizeResult,
  WindowBoundsRect
} from '@shared/types'
import { getIconFingerprintCount } from './iconFingerprintStore'
import type { ParsedOcrPass } from './ocrColumnMatcher'
import {
  mergeIconAndOcrPasses,
  rerunIconMatchForCardCount,
  runIconMatchOnCardBand,
  type IconBandMatchPass
} from './iconFusionPass'
import { runBestAvailableOcrOnBuffer } from './ocrEngineRouter'
import { recoverMissingOcrSlots } from './ocrRecoveryPipeline'
import { maskHudPixelsFromCapture } from './ocrCaptureMask'
import {
  computeBgraVisualSignature,
  hasVisualFrameChanged,
  terminateTesseractWorker,
  touchTesseractIdleTimer
} from './tesseractOcrAdapter'
import {
  captureDesktopFallbackImage,
  captureWin32RegionBgra,
  cropBgraSubRegion,
  isWin32FastCaptureAvailable
} from './win32ScreenCapture'
import { getWinNativeOcrSupportState, terminateWinrtOcrWorker } from './winrtOcrAdapter'

import { buildResultFromPass, recognizeFromCardBandBgra, getLastOcrStatsSummary, resetAutoOcrVisualCache } from './cardBandRecognition'
export { resetAutoOcrVisualCache } from './cardBandRecognition'

export interface CaptureOcrOptions {
  mode?: 'auto-poll' | 'manual'
  skipIfUnchanged?: boolean
  /** Raw physical pixels of the League game client area for zero-DPI-error Win32 BitBlt */
  trackedPhysicalBounds?: WindowBoundsRect
  /** Renderer label rectangles expressed as ratios of the tracked game client area. */
  hudCaptureMaskRects?: HudCaptureMaskRect[]
}

export interface ExtendedOcrResult extends OcrRecognizeResult {
  skippedUnchanged?: boolean
  visualChanged?: boolean
}

export function getOcrDiagnosticStatus(preferredMode: OcrEngineMode = 'auto'): string {
  const fpCount = getIconFingerprintCount()
  const captureTag = isWin32FastCaptureAvailable() ? 'GDI局部抓屏' : '桌面抓屏'
  const ocrTag =
    preferredMode === 'tesseract'
      ? 'Tesseract'
      : process.platform === 'win32'
        ? getWinNativeOcrSupportState() === false
          ? 'Tesseract兜底'
          : 'WinRT常驻管道'
        : 'Tesseract'
  return `${captureTag} + 图标指纹(${fpCount}张) + ${ocrTag} | ${getLastOcrStatsSummary()}`
}

export async function terminateOcrWorker(): Promise<void> {
  resetAutoOcrVisualCache()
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
      startMs: start,
      sourceTag: '',
      hudCaptureMaskRects: options.hudCaptureMaskRects
    })
    if (bandResult.skippedUnchanged || isAutoPoll || bandResult.matchedAugmentIds.length >= 2 ||
        Boolean(options.hudCaptureMaskRects?.length)) {
      return bandResult
    }
  }

  // Manual full-frame fallback (e.g. custom cropped screenshots imported in simulator)
  const fullPass = await runBestAvailableOcrOnBuffer(natImg.toPNG(), imgW, augments, engineMode, false, {
    stripOriginX: 0,
    stripScale: 1,
    gameW: imgW,
    gameH: imgH
  })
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
        return await recognizeFromCardBandBgra({
          bandBgra: captured.bgra,
          bandRect,
          gameW: phys.width,
          gameH: phys.height,
          augments,
          engineMode,
          isAutoPoll,
          skipIfUnchanged: Boolean(options.skipIfUnchanged),
          startMs: start,
          sourceTag: 'GDI·',
          hudCaptureMaskRects: options.hudCaptureMaskRects
        })
      }
    }

    // Fallback Path: desktopCapturer (macOS, exclusive fullscreen fallback, or untracked window)
    const gameImage = await captureDesktopFallbackImage(trackedGameDipBounds, isAutoPoll)
    if (!gameImage) {
      return {
        success: false,
        matchedAugmentIds: [],
        cardSlots: [],
        rawTexts: [],
        confidence: 0,
        elapsedMs: Date.now() - start,
        error: '未获取到屏幕画面（macOS 请开启屏幕录制权限，或使用原位 HUD 演练场导入截图验证）'
      }
    }

    return await recognizeAugmentsFromNativeImage(gameImage, augments, engineMode, options)
  } catch (err) {
    return {
      success: false,
      matchedAugmentIds: [],
      cardSlots: [],
      rawTexts: [],
      confidence: 0,
      elapsedMs: Date.now() - start,
      error: err instanceof Error ? err.message : '屏幕捕获失败'
    }
  }
}
