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
import { recordOcrTelemetry, setLastIconShadow } from './ocrTelemetry'
import type { ParsedOcrPass } from './ocrColumnMatcher'
import {
  inferConfirmedOfferRarity,
  mergeIconAndOcrPasses,
  probeOcrMatchedSlotIcon,
  rerunIconMatchForCardCount,
  runIconMatchOnCardBand,
  type IconBandMatchPass
} from './iconFusionPass'
import { runBestAvailableOcrOnBuffer, runBestAvailableOcrOnBgra } from './ocrEngineRouter'
import {
  recoverMissingOcrSlots,
  type CapturedSlotRegion,
  type SlotIconCandidateHint
} from './ocrRecoveryPipeline'
import { maskHudPixelsFromCapture } from './ocrCaptureMask'
import { computeBgraVisualSignature, hasVisualFrameChanged } from './tesseractOcrAdapter'
import { cropBgraSubRegion } from './win32ScreenCapture'
import { isTwoCharacterAugmentName } from '@shared/pinyin'
import { perfTelemetry } from '../logger/perfTelemetry'
import { logDiag } from '../logger/diagLogger'
import { isFullIconOffer } from './iconFusionPass'
import { isExplicitStatAnvilText } from './statAnvilTextGuard'

let lastOcrStatsSummary = '尚未触发选卡识屏'
let lastAutoStripSig: Uint8Array | null = null
let lastColdTextRanOnCurrentSig = false
let lastTextFallbackAt = -Infinity
let lastAutoTesseractRescueAt = -Infinity
let combatFrameFirstAt: number | null = null
let lastHotWindowKey = ''
let lastIconShadowAt = -Infinity
let lastPartialMissAt = -Infinity
let lastPartialMissKey = ''
const HOT_WINDOW_TEXT_RETRY_MS = 700
const OFFER_OPEN_TEXT_RETRY_MS = 350
const COLD_EVIDENCE_TEXT_RETRY_MS = 1_500
const COLD_TEXT_RETRY_MS = 5_000
const AUTO_TESSERACT_RESCUE_COOLDOWN_MS = 2_000
const AUTO_TESSERACT_CONFIRM_COOLDOWN_MS = 650
const ICON_SHADOW_LOG_INTERVAL_MS = 10_000
const PARTIAL_MISS_LOG_INTERVAL_MS = 6_000
export function getLastOcrStatsSummary(): string {
  return lastOcrStatsSummary
}
export function resetAutoOcrVisualCache(resetSession = false): void {
  lastAutoStripSig = null
  lastColdTextRanOnCurrentSig = false
  if (resetSession) {
    lastTextFallbackAt = -Infinity
    lastAutoTesseractRescueAt = -Infinity
    lastHotWindowKey = ''
    combatFrameFirstAt = null
    lastIconShadowAt = -Infinity
    lastPartialMissAt = -Infinity
    lastPartialMissKey = ''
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
  const totalSlots: 2 | 3 | 4 = finalPass.totalSlots ?? (finalPass.matchedIds.length >= 4 ? 4 : 3)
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
        xRatio: Number(
          (finalPass.matchedIds.length >= 3 && Number.isFinite(finalPass.slotCentersRatio?.[colIdx])
            ? Math.max(0.04, Math.min(0.96, finalPass.slotCentersRatio![colIdx]!))
            : box.centerXRatio
          ).toFixed(4)
        ),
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
  prioritizeOpenOfferTextOcr?: boolean
  hotWindowKey?: string
  textRetryIntervalMs?: number
  captureSlotRegion?: (rect: WindowBoundsRect) => CapturedSlotRegion | null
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
    offerCurrentlyOpen = false,
    prioritizeOpenOfferTextOcr = false,
    hotWindowKey = '',
    textRetryIntervalMs
  } = params
  const preOfferHotWindow = !offerCurrentlyOpen && hotWindowKey !== ''
  const coldCombatProbe = !offerCurrentlyOpen && !preOfferHotWindow
  const bandBgra = maskHudPixelsFromCapture(
    capturedBandBgra,
    bandRect.width,
    bandRect.height,
    bandRect,
    gameW,
    gameH,
    hudCaptureMaskRects
  )
  const now = Date.now()
  const elapsedSinceText = now - lastTextFallbackAt

  let visualChanged = true
  let autoStripSig: Uint8Array | null = null
  let textRetryDue = false
  if (isAutoPoll) {
    const { sig, contrastSpan } = computeBgraVisualSignature(
      bandBgra,
      bandRect.width,
      bandRect.height
    )
    visualChanged = hasVisualFrameChanged(lastAutoStripSig, sig)
    if (visualChanged) lastColdTextRanOnCurrentSig = false
    combatFrameFirstAt ??= now
    if (offerCurrentlyOpen) {
      const knownVisualChange = lastAutoStripSig !== null && visualChanged
      textRetryDue =
        prioritizeOpenOfferTextOcr ||
        knownVisualChange ||
        elapsedSinceText >= OFFER_OPEN_TEXT_RETRY_MS
    } else if (preOfferHotWindow) {
      textRetryDue =
        hotWindowKey !== lastHotWindowKey || elapsedSinceText >= HOT_WINDOW_TEXT_RETRY_MS
    } else {
      const coldRetryMs = textRetryIntervalMs ?? COLD_TEXT_RETRY_MS
      textRetryDue =
        now - combatFrameFirstAt >= coldRetryMs &&
        elapsedSinceText >= coldRetryMs &&
        (textRetryIntervalMs !== undefined || visualChanged || !lastColdTextRanOnCurrentSig)
    }
    if (skipIfUnchanged && !visualChanged && !textRetryDue) {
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
    if (
      autoStripSig &&
      (result.matchedAugmentIds.length > 0 ||
        (result.diagnosticReason !== 'ocr-error' &&
          result.diagnosticReason !== 'timeout' &&
          result.diagnosticReason !== 'short-name-only-guard'))
    ) {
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
  const iconConfidence = Math.max(
    0,
    ...[...iconPass.slotMatches.values()].map((match) => match.score)
  )
  if (
    isAutoPoll &&
    skipOcrOnEmptyClickCheck &&
    visualChanged &&
    iconPass.matchedIds.length === 0 &&
    !iconPass.hasCardEvidence
  ) {
    return commitCompletedResult(
      buildResultFromPass(
        mergeIconAndOcrPasses(iconPass, null),
        gameW,
        gameH,
        startMs,
        `${sourceTag}点击后图标快判`,
        visualChanged,
        isAutoPoll,
        { count: 0, confidence: 0 }
      )
    )
  }
  // Fast exit ONLY when an augment offer is already title-verified open, so 3-card Stat Anvils
  // (属性锻造器) that reuse Riot augment icons cannot open a false augment offer without title OCR.
  if (isAutoPoll && offerCurrentlyOpen && isFullIconOffer(iconPass)) {
    recordOcrTelemetry('iconFastHit')
    const fused = mergeIconAndOcrPasses(iconPass, null)
    return commitCompletedResult({
      ...buildResultFromPass(
        fused,
        gameW,
        gameH,
        startMs,
        `${sourceTag}图标秒识`,
        visualChanged,
        isAutoPoll,
        { count: iconPass.matchedIds.length, confidence: iconConfidence }
      ),
      cardEvidence: true
    })
  }

  let textRescueAttempted = false
  if (isAutoPoll && iconPass.matchedIds.length < expectedFull) {
    // Card-like structure (including shared-icon silhouettes) justifies a fast title probe
    // on changed frames while non-card combat frames remain on the cold retry budget.
    const coldEvidenceDue =
      coldCombatProbe &&
      iconPass.hasCardEvidence &&
      visualChanged &&
      elapsedSinceText >= COLD_EVIDENCE_TEXT_RETRY_MS
    if (!textRetryDue && !coldEvidenceDue) {
      perfTelemetry.record('iconShortCircuitCount')
      const iconOnly = buildResultFromPass(
        mergeIconAndOcrPasses(iconPass, null),
        gameW,
        gameH,
        startMs,
        `${sourceTag}图标短路`,
        visualChanged,
        isAutoPoll,
        { count: iconPass.matchedIds.length, confidence: iconConfidence }
      )
      return commitCompletedResult({
        ...iconOnly,
        textOcrDeferred: true,
        cardEvidence: iconPass.hasCardEvidence,
        partialIconEvidence: iconPass.confidentCount > 0 && iconPass.confidentCount < expectedFull
      })
    }
    textRescueAttempted = true
  } else {
    if (!isAutoPoll || offerCurrentlyOpen || iconPass.hasCardEvidence) combatFrameFirstAt = null
    else combatFrameFirstAt ??= Date.now()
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
      const resized = nativeImage
        .createFromBitmap(subTitle.bgra, {
          width: subTitle.width,
          height: subTitle.height
        })
        .resize({ width: stripWidth, height: 104, quality: 'good' })
      stripBitmap = resized.toBitmap()
      stripHeight = resized.getSize().height
    }
    const strongIconEvidence =
      iconPass.matchedIds.length >= 1 || (iconPass.hasCardEvidence && iconPass.bestScore >= 0.84)
    const rescueCooldownMs = hotWindowKey.startsWith('confirm:')
      ? AUTO_TESSERACT_CONFIRM_COOLDOWN_MS
      : AUTO_TESSERACT_RESCUE_COOLDOWN_MS
    const needsOpenOfferTextRescue =
      offerCurrentlyOpen && (prioritizeOpenOfferTextOcr || iconPass.matchedIds.length === 0)
    const allowAutoTesseractRescue =
      isAutoPoll &&
      engineMode === 'auto' &&
      strongIconEvidence &&
      (!offerCurrentlyOpen || needsOpenOfferTextRescue) &&
      Date.now() - lastAutoTesseractRescueAt >= rescueCooldownMs
    ocrPass = await runBestAvailableOcrOnBgra(
      stripBitmap,
      stripWidth,
      stripHeight,
      augments,
      engineMode,
      isAutoPoll,
      { stripOriginX: titleRect.x, stripScale, gameW, gameH },
      allowAutoTesseractRescue
        ? {
            allow: true,
            onTriggered: () => {
              lastAutoTesseractRescueAt = Date.now()
            }
          }
        : undefined
    )
  }
  if (
    textRescueAttempted &&
    ocrPass &&
    ocrPass.diagnosticReason !== 'timeout' &&
    ocrPass.diagnosticReason !== 'ocr-error'
  ) {
    lastTextFallbackAt = Date.now()
    lastHotWindowKey = preOfferHotWindow ? hotWindowKey : ''
    if (coldCombatProbe && textRetryIntervalMs === undefined) {
      lastColdTextRanOnCurrentSig = true
    }
  }

  // Stat Anvils / Prismatic Item Anvils share the same 3-card geometry and reuse some augment
  // icons, but their card titles never match Hextech Augment names. Block unverified icon-only
  // promotion into a false augment offer, while keeping an already-verified open augment offer
  // alive across shimmering Prismatic frames unless explicit Stat Anvil text appears.
  const explicitStatAnvil = ocrPass !== null && isExplicitStatAnvilText(ocrPass.rawLines)
  if (
    ocrPass !== null &&
    ocrPass.diagnosticReason !== 'timeout' &&
    ocrPass.diagnosticReason !== 'ocr-error' &&
    ((explicitStatAnvil && ocrPass.matchedIds.length <= 1) ||
      (ocrPass.matchedIds.length === 0 &&
        iconPass.matchedIds.length > 0 &&
        !offerCurrentlyOpen &&
        (ocrPass.rawLines.length > 0 || isAutoPoll)))
  ) {
    if (isAutoPoll) lastTextFallbackAt = Date.now()
    return commitCompletedResult({
      success: false,
      visualChanged,
      matchedAugmentIds: [],
      cardSlots: [],
      rawTexts: ocrPass.rawLines,
      confidence: 0,
      totalSlots: iconPass.totalSlots ?? 3,
      elapsedMs: Date.now() - startMs,
      error: '标题 OCR 未命中海克斯强化，已拦截属性锻造器等非强化界面图标误判',
      diagnosticReason: 'non-augment-title-guard',
      iconMatchCount: iconPass.matchedIds.length,
      iconConfidence,
      cardEvidence: false
    })
  }

  let fused = mergeIconAndOcrPasses(iconPass, ocrPass)
  let iconFusionContributed = fused.iconFilledCount > 0
  const shortNameOnly =
    isAutoPoll &&
    fused.matchedIds.length === 1 &&
    iconPass.matchedIds.length === 0 &&
    iconPass.bestScore < 0.78 &&
    fused.matchedIds.every((id) => isTwoCharacterAugmentName(augments[id]?.name))
  if (shortNameOnly)
    return {
      success: false,
      visualChanged,
      matchedAugmentIds: [],
      cardSlots: [],
      rawTexts: [],
      confidence: 0,
      totalSlots: fused.totalSlots ?? 3,
      elapsedMs: Date.now() - startMs,
      error: '候选仅有短名 OCR 命中，已拦截文字噪声',
      diagnosticReason: 'short-name-only-guard',
      iconMatchCount: 0,
      iconConfidence: 0
    }
  const totalSlots = fused.totalSlots ?? 3
  let recoveryMissedRaw: Partial<Record<AugmentOfferSlotIndex, string>> | undefined
  let recoveryIconCandidates: Map<AugmentOfferSlotIndex, SlotIconCandidateHint> | undefined
  if (
    (totalSlots === 3 || totalSlots === 4) &&
    fused.matchedIds.length > 0 &&
    fused.matchedIds.length < totalSlots
  ) {
    const unresolved = Array.from({ length: totalSlots }, (_, index) => index).filter(
      (index) => !fused.slotMap.has(index as 0 | 1 | 2 | 3)
    )
    const knownIds = new Set(fused.slotMap.values())
    const confirmedRarity = inferConfirmedOfferRarity(fused.slotMap, augments)
    const recoveredIcons = rerunIconMatchForCardCount(
      bandBgra,
      bandRect.width,
      bandRect.height,
      bandRect.x,
      bandRect.y,
      gameW,
      gameH,
      totalSlots,
      augments,
      true,
      unresolved,
      { excludeIds: knownIds, strictRarity: confirmedRarity }
    )
    // Apply icon exclusion/rarity-resolved hits immediately before spending time on slot OCR:
    // e.g. when "虚幻武器" (1029) is already matched on slot 2, its duplicate-icon twin "溢流" (1311)
    // becomes uniquely confident on slot 0 in ~2ms with zero OCR calls needed.
    const iconOnlyRecovered = mergeIconAndOcrPasses(recoveredIcons, fused)
    if (iconOnlyRecovered.matchedIds.length > fused.matchedIds.length) {
      fused = iconOnlyRecovered
      iconFusionContributed = iconOnlyRecovered.iconFilledCount > 0
    }

    if (fused.matchedIds.length < totalSlots) {
      recoveryIconCandidates = new Map()
      for (const [slotIdx, hit] of recoveredIcons?.slotMatches ?? []) {
        if (fused.slotMap.has(slotIdx)) continue
        if (hit.score >= 0.8 && hit.tiedCandidateIds && hit.tiedCandidateIds.length >= 2) {
          recoveryIconCandidates.set(slotIdx, {
            score: hit.score,
            candidateIds: hit.tiedCandidateIds
          })
        }
      }
      const recovery = await recoverMissingOcrSlots({
        bandBgra,
        bandRect,
        gameW,
        gameH,
        totalSlots,
        current: fused,
        augments,
        slotIconCandidates: recoveryIconCandidates,
        captureSlotRegion: params.captureSlotRegion,
        runOcr: (png, width, catalog, geom) =>
          runBestAvailableOcrOnBuffer(png, width, catalog, engineMode, isAutoPoll, geom),
        runOcrBgra: (bgra, width, height, catalog, geom, allowRescue) =>
          runBestAvailableOcrOnBgra(
            bgra,
            width,
            height,
            catalog,
            engineMode,
            isAutoPoll,
            geom,
            allowRescue &&
              isAutoPoll &&
              engineMode === 'auto' &&
              Date.now() - lastAutoTesseractRescueAt >= AUTO_TESSERACT_RESCUE_COOLDOWN_MS
              ? {
                  allow: true,
                  onTriggered: () => {
                    lastAutoTesseractRescueAt = Date.now()
                  }
                }
              : undefined
          )
      })
      recoveryMissedRaw = recovery.missedSlotRaw
      const recovered = mergeIconAndOcrPasses(recoveredIcons, recovery)
      if (recovered.matchedIds.length > fused.matchedIds.length) {
        fused = recovered
        iconFusionContributed = recovered.iconFilledCount > 0
      }
      const missedLines = Object.values(recoveryMissedRaw ?? {}).filter(
        (line): line is string => typeof line === 'string' && line.trim().length > 0
      )
      if (fused.matchedIds.length < totalSlots && isExplicitStatAnvilText(missedLines)) {
        if (isAutoPoll) lastTextFallbackAt = Date.now()
        return commitCompletedResult({
          success: false,
          visualChanged,
          matchedAugmentIds: [],
          cardSlots: [],
          rawTexts: missedLines,
          confidence: 0,
          totalSlots,
          elapsedMs: Date.now() - startMs,
          error: '单槽补扫命中属性锻造器/碎片标题，已拦截非强化界面图标误判',
          diagnosticReason: 'non-augment-title-guard',
          iconMatchCount: iconPass.matchedIds.length,
          iconConfidence,
          cardEvidence: false
        })
      }
    }
  }
  if (
    (totalSlots === 3 || totalSlots === 4) &&
    fused.matchedIds.length > 0 &&
    fused.matchedIds.length < totalSlots
  ) {
    const missingSlots = Array.from(
      { length: totalSlots },
      (_, index) => index as 0 | 1 | 2 | 3
    ).filter((slot) => !fused.slotMap.has(slot))
    const slotRawSummary = missingSlots
      .map((slot) => `${slot}:${recoveryMissedRaw?.[slot] || '<empty>'}`)
      .join(' ')
      .replace(/[\r\n\t"]+/g, ' ')
      .trim()
      .slice(0, 96)
    const iconCandSummary = missingSlots
      .flatMap((slot) => {
        const hint = recoveryIconCandidates?.get(slot)
        return hint ? [`${slot}:${hint.candidateIds.join('|')}@${hint.score.toFixed(2)}`] : []
      })
      .join(' ')
    const partialKey = `${isAutoPoll ? 'auto' : 'manual'}|${totalSlots}|${missingSlots.join(',')}|${fused.matchedIds.join(',')}|${slotRawSummary}|${iconCandSummary}`
    const now = Date.now()
    if (
      !isAutoPoll ||
      partialKey !== lastPartialMissKey ||
      now - lastPartialMissAt >= PARTIAL_MISS_LOG_INTERVAL_MS
    ) {
      lastPartialMissKey = partialKey
      lastPartialMissAt = now
      const iconCandPart = iconCandSummary ? ` iconCand=${iconCandSummary}` : ''
      logDiag(
        'OCR',
        `partial-miss mode=${isAutoPoll ? 'auto' : 'manual'} slots=${fused.matchedIds.length}/${totalSlots} missing=${missingSlots.join(',')} matched=${fused.matchedIds.join(',')} slotRaw="${slotRawSummary}"${iconCandPart} ${gameW}x${gameH}`
      )
    }
  }
  if (iconFusionContributed) recordOcrTelemetry('iconFusionHit')
  if (
    ocrPass &&
    ocrPass.matchedIds.length > 0 &&
    !isFullIconOffer(iconPass) &&
    Date.now() - lastIconShadowAt >= ICON_SHADOW_LOG_INTERVAL_MS
  ) {
    lastIconShadowAt = Date.now()
    const sampleEntry = [...ocrPass.slotMap.entries()][0]
    const probeCount: 3 | 4 = ocrPass.totalSlots === 4 ? 4 : 3
    const probe = sampleEntry
      ? probeOcrMatchedSlotIcon(
          bandBgra,
          bandRect.width,
          bandRect.height,
          bandRect.x,
          bandRect.y,
          gameW,
          gameH,
          probeCount,
          sampleEntry[0],
          sampleEntry[1],
          augments,
          true
        )
      : null
    const signed = (v: number): string => `${v >= 0 ? '+' : ''}${v.toFixed(2)}`
    const probeSuffix = probe
      ? ` probe=${probe.bestScore.toFixed(2)}@s${probe.scale.toFixed(2)},dx${signed(probe.dx)},dy${signed(probe.dy)} c=${probe.contrast}`
      : ''
    const summary =
      `matched=${iconPass.matchedIds.length}/${iconPass.totalSlots} ` +
      `best=${iconPass.bestScore.toFixed(2)} slots=${[...iconPass.slotMatches.keys()].join(',') || '-'}` +
      `${probeSuffix} ${gameW}x${gameH}`
    setLastIconShadow(summary)
    logDiag('OCR', `iconShadow ${summary}`)
  }
  const tag =
    iconPass.confidentCount > 0 && (ocrPass?.matchedIds.length ?? 0) > 0
      ? `${sourceTag}图标+OCR融合`
      : iconPass.matchedIds.length > 0
        ? `${sourceTag}图标`
        : `${sourceTag}OCR`
  const result = buildResultFromPass(fused, gameW, gameH, startMs, tag, visualChanged, isAutoPoll, {
    count: iconPass.matchedIds.length,
    confidence: iconConfidence
  })
  return commitCompletedResult({
    ...result,
    cardEvidence: iconPass.hasCardEvidence,
    diagnosticReason:
      ocrPass?.diagnosticReason ??
      (ocrPass?.residual !== undefined && ocrPass.residual > Math.max(52, gameH * 0.13)
        ? 'residual-too-high'
        : undefined),
    partialIconEvidence: iconPass.matchedIds.length > 0 && iconPass.matchedIds.length < expectedFull
  })
}
