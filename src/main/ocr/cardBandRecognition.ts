import { nativeImage } from 'electron'
import {
  buildResolutionAwareCardSlots,
  computeGameAugmentCardBoxesForCount,
  computeOcrTitleStripCropRect
} from '@shared/layoutGeometry'
import type {
  AugmentMeta,
  AugmentOfferSlotIndex,
  CardSlotAnchor,
  HudCaptureMaskRect,
  OcrEngineMode,
  WindowBoundsRect
} from '@shared/types'
import { getIconFingerprintCount } from './iconFingerprintStore'
import { recordOcrTelemetry } from './ocrTelemetry'
import type { ParsedOcrPass } from './ocrColumnMatcher'
import {
  mergeIconAndOcrPasses,
  rerunIconMatchForCardCount,
  runIconMatchOnCardBand,
  type IconBandMatchPass
} from './iconFusionPass'
import { runBestAvailableOcrOnBuffer, runBestAvailableOcrOnBgra } from './ocrEngineRouter'
import { recoverMissingOcrSlots } from './ocrRecoveryPipeline'
import { maskHudPixelsFromCapture } from './ocrCaptureMask'
import {
  computeBgraVisualSignature,
  hasVisualFrameChanged
} from './tesseractOcrAdapter'
import {
  cropBgraSubRegion
} from './win32ScreenCapture'
import { getWinNativeOcrSupportState } from './winrtOcrAdapter'
import { isTwoCharacterAugmentName } from '@shared/pinyin'
import { perfTelemetry } from '../logger/perfTelemetry'

let lastOcrStatsSummary = '尚未触发选卡识屏'
let lastAutoStripSig: Uint8Array | null = null
let lastCombatShortCircuit = false
let skippedCombatFrames = 0
let lastTextFallbackAt = -Infinity
let combatFrameFirstAt: number | null = null
let lastHotWindowKey = ''
export function getLastOcrStatsSummary(): string { return lastOcrStatsSummary }
export function resetAutoOcrVisualCache(resetSession = false): void {
  lastAutoStripSig = null
  if (resetSession) {
    lastCombatShortCircuit = false
    skippedCombatFrames = 0
    lastTextFallbackAt = -Infinity
    lastHotWindowKey = ''
    combatFrameFirstAt = null
  }
}
import type { ExtendedOcrResult } from './augmentOcr'

export function buildResultFromPass(
  finalPass: ParsedOcrPass,
  gameW: number,
  gameH: number,
  startMs: number,
  channelTag: string,
  visualChanged: boolean,
  isAutoPoll: boolean,
  iconEvidence?: { count: number; confidence: number }
): ExtendedOcrResult {
  const totalSlots: 2 | 3 | 4 =
    finalPass.totalSlots ?? (finalPass.matchedIds.length >= 4 ? 4 : 3)
  const boxes = computeGameAugmentCardBoxesForCount(gameW, gameH, totalSlots)
  const cardSlots: CardSlotAnchor[] = []
  if (finalPass.slotMap.size > 0) {
    for (let i = 0; i < totalSlots; i++) {
      const colIdx = i as AugmentOfferSlotIndex
      const aid = finalPass.slotMap.get(colIdx)
      if (!aid) continue
      const box = boxes[colIdx]
      if (!box) continue
      cardSlots.push({
        slotIndex: colIdx,
        totalSlots,
        augmentId: aid,
        xRatio: Number((finalPass.matchedIds.length >= 3 && Number.isFinite(finalPass.slotCentersRatio?.[colIdx])
          ? Math.max(0.04, Math.min(0.96, finalPass.slotCentersRatio![colIdx]!)) : box.centerXRatio).toFixed(4)),
        yRatio: 0.208,
        cardWidthRatio: Number((box.cardFrame.width / gameW).toFixed(4))
      })
    }
  } else {
    cardSlots.push(...buildResolutionAwareCardSlots(finalPass.matchedIds, gameW, gameH, totalSlots))
  }

  const elapsedMs = Date.now() - startMs
  if (finalPass.matchedIds.length > 0 || !isAutoPoll) {
    lastOcrStatsSummary = `${channelTag}命中 ${finalPass.matchedIds.length} 张 (${elapsedMs}ms, ${gameW}x${gameH})`
  }

  return {
    success: finalPass.matchedIds.length > 0,
    visualChanged,
    matchedAugmentIds: finalPass.matchedIds,
    cardSlots,
    rawTexts: finalPass.rawLines.slice(0, 8),
    confidence: finalPass.avgConf,
    totalSlots,
    elapsedMs,
    iconMatchCount: iconEvidence?.count ?? 0,
    iconConfidence: iconEvidence?.confidence ?? 0,
    error: finalPass.matchedIds.length === 0 ? '未检测到三选一海克斯卡片' : undefined
  }
}

/**
 * Dual-channel recognition on a cropped BGRA card band (Icons + Titles):
 * 1) <0.2ms visual signature gate skips unchanged frames
 * 2) ~3ms Icon ZNCC Fingerprint pass (zero OS OCR dependency, handles missing language packs!)
 * 3) On-demand OCR title strip fallback & per-slot fusion only when icon pass has < 3 confident hits
 */
export async function recognizeFromCardBandBgra(params: {
  bandBgra: Buffer
  bandRect: WindowBoundsRect
  gameW: number
  gameH: number
  augments: Record<string, AugmentMeta>
  engineMode: OcrEngineMode
  isAutoPoll: boolean
  skipIfUnchanged: boolean
  skipOcrOnEmptyClickCheck?: boolean
  startMs: number
  sourceTag: string
  hudCaptureMaskRects?: HudCaptureMaskRect[]
  offerCurrentlyOpen?: boolean
  hotWindowKey?: string
}): Promise<ExtendedOcrResult> {
  const {
    bandBgra: capturedBandBgra,
    bandRect,
    gameW,
    gameH,
    augments,
    engineMode,
    isAutoPoll,
    skipIfUnchanged,
    skipOcrOnEmptyClickCheck = false,
    startMs,
    sourceTag,
    hudCaptureMaskRects = [],
    offerCurrentlyOpen = false, hotWindowKey = ''
  } = params
  const bandBgra = maskHudPixelsFromCapture(
    capturedBandBgra, bandRect.width, bandRect.height, bandRect, gameW, gameH, hudCaptureMaskRects
  )

  let visualChanged = true
  let autoStripSig: Uint8Array | null = null
  if (isAutoPoll) {
    const { sig, contrastSpan } = computeBgraVisualSignature(bandBgra, bandRect.width, bandRect.height)
    visualChanged = hasVisualFrameChanged(lastAutoStripSig, sig)
    const hotRescueDue = hotWindowKey !== '' && hotWindowKey !== lastHotWindowKey
    const staticRescueDue = lastCombatShortCircuit &&
      Date.now() - Math.max(lastTextFallbackAt, combatFrameFirstAt ?? Date.now()) >= 16_800 &&
      (hotWindowKey !== '' || Date.now() - lastTextFallbackAt >= 30_000)
    if (skipIfUnchanged && !visualChanged && !staticRescueDue && !hotRescueDue) {
      perfTelemetry.record('ocrSkippedUnchangedCount')
      return {
        success: false,
        skippedUnchanged: true,
        visualChanged: false,
        matchedAugmentIds: [],
        cardSlots: [],
        rawTexts: [],
        confidence: 0,
        elapsedMs: Date.now() - startMs
      }
    }
    autoStripSig = sig
    if (contrastSpan < 22) {
      lastAutoStripSig = sig
      return {
        success: false,
        visualChanged,
        matchedAugmentIds: [],
        cardSlots: [],
        rawTexts: [],
        confidence: 0,
        elapsedMs: Date.now() - startMs,
        diagnosticReason: 'low-contrast'
      }
    }
  }

  // An unsuccessful engine pass must leave the frame eligible for a static retry.
  const commitCompletedResult = (result: ExtendedOcrResult): ExtendedOcrResult => {
    if (autoStripSig && (result.matchedAugmentIds.length > 0 ||
        result.diagnosticReason !== 'ocr-error' && result.diagnosticReason !== 'timeout' &&
        result.diagnosticReason !== 'short-name-only-guard')) {
      lastAutoStripSig = autoStripSig
    }
    return result
  }

  // Primary channel: ~3ms illumination-invariant icon silhouette + edge ZNCC matching
  const iconPass: IconBandMatchPass = runIconMatchOnCardBand(
    bandBgra,
    bandRect.width,
    bandRect.height,
    bandRect.x,
    bandRect.y,
    gameW,
    gameH,
    augments,
    true
  )
  perfTelemetry.record('iconPassCount')

  // Fast exit ONLY when every offered slot matched with ultra-high icon confidence (prevents combat false positives & shimmer flips)
  const expectedFull = iconPass.totalSlots
  const iconConfidence = Math.max(0, ...[...iconPass.slotMatches.values()].map(match => match.score))
  if (isAutoPoll && skipOcrOnEmptyClickCheck && visualChanged && iconPass.matchedIds.length === 0) {
    return commitCompletedResult(buildResultFromPass(mergeIconAndOcrPasses(iconPass, null),
      gameW, gameH, startMs, `${sourceTag}点击后图标快判`, visualChanged, isAutoPoll,
      { count: 0, confidence: 0 }))
  }
  if (isAutoPoll && iconPass.confidentCount >= expectedFull && iconPass.avgScore >= 0.84) {
    recordOcrTelemetry('iconFastHit')
    const fused = mergeIconAndOcrPasses(iconPass, null)
    return commitCompletedResult(buildResultFromPass(fused, gameW, gameH, startMs, `${sourceTag}图标秒识`, visualChanged, isAutoPoll,
      { count: iconPass.matchedIds.length, confidence: iconConfidence }))
  }

  const winrtUnavailable = process.platform === 'win32' && getWinNativeOcrSupportState() === false
  if (isAutoPoll && engineMode === 'auto' && winrtUnavailable && iconPass.matchedIds.length === 0) {
    perfTelemetry.record('iconShortCircuitCount')
    const fused = mergeIconAndOcrPasses(iconPass, null)
    return commitCompletedResult(buildResultFromPass(fused, gameW, gameH, startMs, `${sourceTag}图标`, visualChanged, isAutoPoll,
      { count: iconPass.matchedIds.length, confidence: iconConfidence }))
  }

  if (isAutoPoll && getIconFingerprintCount() > 0 && iconPass.matchedIds.length === 0 &&
      !offerCurrentlyOpen && iconConfidence < 0.58) {
    combatFrameFirstAt ??= Date.now()
    if (visualChanged) skippedCombatFrames++
    const elapsed = Date.now() - lastTextFallbackAt
    const hotEntry = hotWindowKey !== '' && hotWindowKey !== lastHotWindowKey
    lastHotWindowKey = hotWindowKey
    const hotWindow = hotWindowKey !== ''
    const allowText = hotWindow && hotEntry || elapsed >= 4500 &&
      (hotWindow && skippedCombatFrames >= 3 || !hotWindow && skippedCombatFrames >= 10 ||
      !visualChanged && lastCombatShortCircuit &&
        Date.now() - Math.max(lastTextFallbackAt, combatFrameFirstAt) >= 16_800 &&
        (hotWindow || elapsed >= 30_000))
    lastCombatShortCircuit = true
    if (!allowText) {
      perfTelemetry.record('iconShortCircuitCount')
      return commitCompletedResult(buildResultFromPass(mergeIconAndOcrPasses(iconPass, null), gameW, gameH, startMs,
        `${sourceTag}图标短路`, visualChanged, isAutoPoll, { count: 0, confidence: iconConfidence }))
    }
    lastTextFallbackAt = Date.now()
    skippedCombatFrames = 0
  } else {
    lastCombatShortCircuit = false
    combatFrameFirstAt = null
  }

  const titleRect = computeOcrTitleStripCropRect(gameW, gameH)
  const subTitle = cropBgraSubRegion(
    bandBgra,
    bandRect.width,
    bandRect.height,
    titleRect.x - bandRect.x,
    titleRect.y - bandRect.y,
    titleRect.width,
    titleRect.height
  )

  let ocrPass: ParsedOcrPass | null = null
  if (subTitle) {
    let stripBitmap = subTitle.bgra
    let stripWidth = subTitle.width
    let stripHeight = subTitle.height
    let stripScale = 1
    if (subTitle.height < 92) {
      stripScale = 104 / Math.max(1, subTitle.height)
      stripWidth = Math.round(subTitle.width * stripScale)
      const resized = nativeImage.createFromBitmap(subTitle.bgra, {
        width: subTitle.width,
        height: subTitle.height
      }).resize({ width: stripWidth, height: 104, quality: 'good' })
      stripBitmap = resized.toBitmap()
      stripHeight = resized.getSize().height
    }
    ocrPass = await runBestAvailableOcrOnBgra(
      stripBitmap,
      stripWidth,
      stripHeight,
      augments,
      engineMode,
      isAutoPoll,
      { stripOriginX: titleRect.x, stripScale, gameW, gameH }
    )
  }

  let fused = mergeIconAndOcrPasses(iconPass, ocrPass)
  if (iconPass.confidentCount > 0 && (ocrPass?.matchedIds.length ?? 0) > 0) recordOcrTelemetry('iconFusionHit')
  const shortNameOnly = isAutoPoll && fused.matchedIds.length > 0 && fused.matchedIds.length <= 2 &&
    iconPass.matchedIds.length === 0 && fused.matchedIds.every(id => isTwoCharacterAugmentName(augments[id]?.name))
  if (shortNameOnly) return {
    success: false, visualChanged, matchedAugmentIds: [], cardSlots: [], rawTexts: [], confidence: 0,
    totalSlots: fused.totalSlots ?? 3, elapsedMs: Date.now() - startMs,
    error: '候选仅有短名 OCR 命中，已拦截文字噪声', diagnosticReason: 'short-name-only-guard',
    iconMatchCount: 0, iconConfidence: 0
  }
  const totalSlots = fused.totalSlots ?? 3
  if ((totalSlots === 3 || totalSlots === 4) && fused.matchedIds.length > 0 && fused.matchedIds.length < totalSlots) {
    const unresolved = Array.from({ length: totalSlots }, (_, index) => index)
      .filter((index) => !fused.slotMap.has(index as 0 | 1 | 2 | 3))
    const recoveredIcons = rerunIconMatchForCardCount(
      bandBgra, bandRect.width, bandRect.height, bandRect.x, bandRect.y,
      gameW, gameH, totalSlots, augments, true, unresolved
    )
    const recovery = await recoverMissingOcrSlots({
      bandBgra, bandRect, gameW, gameH,
      totalSlots,
      current: fused,
      augments,
      runOcr: (png, width, catalog, geom) =>
        runBestAvailableOcrOnBuffer(png, width, catalog, engineMode, isAutoPoll, geom),
      runOcrBgra: (bgra, width, height, catalog, geom) =>
        runBestAvailableOcrOnBgra(bgra, width, height, catalog, engineMode, isAutoPoll, geom)
    })
    const recovered = mergeIconAndOcrPasses(recoveredIcons, recovery)
    if (recovered.matchedIds.length > fused.matchedIds.length) fused = recovered
  }
  const tag =
    iconPass.confidentCount > 0 && (ocrPass?.matchedIds.length ?? 0) > 0
      ? `${sourceTag}图标+OCR融合`
      : iconPass.matchedIds.length > 0
        ? `${sourceTag}图标`
        : `${sourceTag}OCR`
  const result = buildResultFromPass(fused, gameW, gameH, startMs, tag, visualChanged, isAutoPoll,
    { count: iconPass.matchedIds.length, confidence: iconConfidence })
  return commitCompletedResult({ ...result,
    diagnosticReason: ocrPass?.diagnosticReason ?? (ocrPass?.residual !== undefined && ocrPass.residual > Math.max(52, gameH * 0.13)
      ? 'residual-too-high' : undefined),
    partialIconEvidence: iconPass.matchedIds.length > 0 && iconPass.matchedIds.length < expectedFull })
}

