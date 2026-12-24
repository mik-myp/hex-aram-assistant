import { fitAugmentColumnsToLayout, GAME_CARD_STEP_BY_H } from '@shared/layoutGeometry'
import { matchAugmentsFromOcrText } from '@shared/pinyin'
import type { AugmentMeta, AugmentOfferSlotIndex } from '@shared/types'
import { DEFAULT_OCR_ALIASES, normalizeOcrAlias } from './ocrSlotRecovery'

export interface ParsedOcrPass {
  matchedIds: string[]
  slotMap: Map<AugmentOfferSlotIndex, string>
  totalSlots?: 2 | 3 | 4
  slotCentersRatio?: Partial<Record<AugmentOfferSlotIndex, number>>
  slotOffsetsByStep?: Partial<Record<AugmentOfferSlotIndex, number>>
  rawLines: string[]
  missedSlotRaw?: Partial<Record<AugmentOfferSlotIndex, string>>
  avgConf: number
  residual?: number
  diagnosticReason?: 'ocr-error' | 'timeout'
}

export interface StripGeometryHint {
  stripOriginX: number
  stripScale: number
  gameW: number
  gameH: number
}

export interface OcrWord {
  t: string
  x0: number
  x1: number
  y0?: number
  y1?: number
}
function wordRows(words: OcrWord[]): OcrWord[][] {
  const positioned = words.filter(
    (w) => Number.isFinite(w.y0) && Number.isFinite(w.y1) && w.y1! > w.y0!
  )
  if (!positioned.length) return [words]
  const rows: Array<{ words: OcrWord[]; y0: number; y1: number }> = []
  for (const word of positioned.sort((a, b) => a.y0! - b.y0!)) {
    const y0 = word.y0!,
      y1 = word.y1!
    const row = rows.find(
      (r) =>
        Math.min(y1, r.y1) > Math.max(y0, r.y0) ||
        Math.abs((y0 + y1 - r.y0 - r.y1) / 2) <= 0.65 * Math.max(y1 - y0, r.y1 - r.y0)
    )
    if (row) row.words.push(word)
    else rows.push({ words: [word], y0, y1 })
  }
  // Legacy words with no Y coordinates remain separate from positioned lines.
  const legacy = words.filter((w) => !positioned.includes(w))
  return [...rows.map((row) => row.words), ...(legacy.length ? [legacy] : [])]
}

/**
 * Groups OCR words into horizontal clusters by gap separation, matches augment names per cluster,
 * and fits the matched cluster centers against real 3-pick [-1,0,+1] vs 4-pick [-1.5,-0.5,+0.5,+1.5]
 * layouts (ref: aramhex `_layout_columns`). Works across 4:3, 16:10, 16:9, 21:9, and 4K.
 */
export function matchWordsAdaptiveColumns(
  words: OcrWord[],
  stripWidthHint: number,
  rawLines: string[],
  augments: Record<string, AugmentMeta>,
  geomHint?: StripGeometryHint
): ParsedOcrPass {
  const maxX = Math.max(stripWidthHint, ...words.map((w) => w.x1 || 0))
  const gapThreshold = Math.max(20, maxX * 0.055)
  const clusters: Array<{ text: string; x0: number; x1: number; rowIndex: number }> = []
  const rows = wordRows(
    words.filter(
      (w) => Boolean(w.t?.trim()) && Number.isFinite(w.x0) && Number.isFinite(w.x1) && w.x1 > w.x0
    )
  )
  rows.forEach((row, rowIndex) => {
    let prev: { text: string; x0: number; x1: number; rowIndex: number } | undefined
    for (const wd of row.sort((a, b) => a.x0 - b.x0)) {
      if (!prev || wd.x0 - prev.x1 > gapThreshold) {
        prev = { text: wd.t.trim(), x0: wd.x0, x1: wd.x1, rowIndex }
        clusters.push(prev)
      } else {
        prev.text += wd.t.trim()
        prev.x1 = Math.max(prev.x1, wd.x1)
      }
    }
  })

  // Also test vertically adjacent clusters in the same card column for 2-line wrapped titles
  // (e.g. "纯粹主义者 / - 术师", "鼓声暴起 / 低音轰鸣", "王中王， / 靴中靴").
  const colAlignThreshold = Math.max(40, (geomHint?.gameH ?? maxX) * 0.14)
  const candidateClusters: Array<{ text: string; x0: number; x1: number }> = [...clusters]
  for (let i = 0; i < clusters.length; i++) {
    const top = clusters[i]
    const topCx = (top.x0 + top.x1) / 2
    for (let j = i + 1; j < clusters.length; j++) {
      const bottom = clusters[j]
      if (bottom.rowIndex !== top.rowIndex + 1) continue
      const bottomCx = (bottom.x0 + bottom.x1) / 2
      const gameDelta = geomHint
        ? Math.abs(topCx - bottomCx) / Math.max(0.01, geomHint.stripScale)
        : Math.abs(topCx - bottomCx)
      if (gameDelta <= colAlignThreshold) {
        candidateClusters.push({
          text: `${top.text}${bottom.text}`,
          x0: Math.min(top.x0, bottom.x0),
          x1: Math.max(top.x1, bottom.x1)
        })
      }
    }
  }

  const hits: Array<{ id: string; conf: number; gameCx: number }> = []
  for (const cl of candidateClusters) {
    const m = matchAugmentsFromOcrText(
      [normalizeOcrAlias(cl.text, DEFAULT_OCR_ALIASES)],
      augments,
      1
    )
    const id = m.matchedIds[0]
    if (!id) continue
    const cx = (cl.x0 + cl.x1) / 2
    const gameCx = geomHint ? geomHint.stripOriginX + cx / Math.max(0.01, geomHint.stripScale) : cx
    const sameColumn = hits.find(
      (h) =>
        h.id === id || Math.abs(h.gameCx - gameCx) < Math.max(30, (geomHint?.gameH ?? maxX) * 0.12)
    )
    if (!sameColumn) hits.push({ id, conf: m.confidence, gameCx })
    else if (m.confidence > sameColumn.conf)
      Object.assign(sameColumn, { id, conf: m.confidence, gameCx })
  }

  if (hits.length >= 1) {
    const gameW = geomHint?.gameW ?? maxX
    const gameH = geomHint?.gameH ?? Math.round((maxX / 1.35) * 1.0)
    const fitted = fitAugmentColumnsToLayout(
      hits.map((h) => h.gameCx),
      gameW,
      gameH
    )
    const maxAllowedResidual = Math.max(52, gameH * 0.13)
    if (fitted.residual <= maxAllowedResidual) {
      const slotMap = new Map<AugmentOfferSlotIndex, string>()
      const matchedIds: string[] = []
      let confSum = 0
      hits.forEach((h, idx) => {
        const col = fitted.slotIndices[idx]
        if (col !== undefined && !slotMap.has(col)) {
          slotMap.set(col, h.id)
          matchedIds.push(h.id)
          confSum += h.conf
        }
      })
      if (matchedIds.length >= 1) {
        return {
          matchedIds,
          slotMap,
          totalSlots: fitted.totalSlots,
          slotCentersRatio: Object.fromEntries(
            hits.flatMap((hit, hitIndex) => {
              const slot = fitted.slotIndices[hitIndex]
              return slot === undefined ? [] : [[slot, hit.gameCx / Math.max(1, gameW)]]
            })
          ) as Partial<Record<AugmentOfferSlotIndex, number>>,
          slotOffsetsByStep: Object.fromEntries(
            hits.flatMap((hit, hitIndex) => {
              const slot = fitted.slotIndices[hitIndex]
              const stepPx = Math.max(1, gameH * GAME_CARD_STEP_BY_H)
              return slot === undefined ? [] : [[slot, (hit.gameCx - gameW / 2) / stepPx]]
            })
          ) as Partial<Record<AugmentOfferSlotIndex, number>>,
          rawLines,
          avgConf: Number((confSum / matchedIds.length).toFixed(3))
        }
      }
    }
    return { matchedIds: [], slotMap: new Map(), rawLines, avgConf: 0, residual: fitted.residual }
  }

  // Text match ranking is not screen order. Keep raw text for diagnostics, but never invent slots.
  // A single spatially located hit is still useful: the icon channel can fill the other slots.
  return { matchedIds: [], slotMap: new Map(), rawLines, avgConf: 0 }
}
