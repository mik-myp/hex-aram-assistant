import { fitAugmentColumnsToLayout } from '@shared/layoutGeometry'
import { matchAugmentsFromOcrText } from '@shared/pinyin'
import type { AugmentMeta, AugmentOfferSlotIndex } from '@shared/types'

export interface ParsedOcrPass {
  matchedIds: string[]
  slotMap: Map<AugmentOfferSlotIndex, string>
  totalSlots?: 2 | 3 | 4
  rawLines: string[]
  avgConf: number
}

export interface StripGeometryHint {
  stripOriginX: number
  stripScale: number
  gameW: number
  gameH: number
}

/**
 * Groups OCR words into horizontal clusters by gap separation, matches augment names per cluster,
 * and fits the matched cluster centers against real 3-pick [-1,0,+1] vs 4-pick [-1.5,-0.5,+0.5,+1.5]
 * layouts (ref: aramhex `_layout_columns`). Works across 4:3, 16:10, 16:9, 21:9, and 4K.
 */
export function matchWordsAdaptiveColumns(
  words: Array<{ t: string; x0: number; x1: number }>,
  stripWidthHint: number,
  rawLines: string[],
  augments: Record<string, AugmentMeta>,
  geomHint?: StripGeometryHint
): ParsedOcrPass {
  const maxX = Math.max(stripWidthHint, ...words.map((w) => w.x1 || 0))
  const sortedWords = words
    .filter((w) => Boolean(w.t?.trim()))
    .sort((a, b) => a.x0 - b.x0)

  const gapThreshold = Math.max(20, maxX * 0.055)
  const clusters: Array<{ text: string; x0: number; x1: number }> = []
  for (const wd of sortedWords) {
    const t = wd.t.trim()
    const prev = clusters[clusters.length - 1]
    if (!prev || wd.x0 - prev.x1 > gapThreshold) {
      clusters.push({ text: t, x0: wd.x0, x1: wd.x1 })
    } else {
      prev.text += t
      prev.x1 = Math.max(prev.x1, wd.x1)
    }
  }

  const hits: Array<{ id: string; conf: number; gameCx: number }> = []
  for (const cl of clusters) {
    const m = matchAugmentsFromOcrText([cl.text], augments, 1)
    const id = m.matchedIds[0]
    if (!id || hits.some((h) => h.id === id)) continue
    const cx = (cl.x0 + cl.x1) / 2
    const gameCx = geomHint
      ? geomHint.stripOriginX + cx / Math.max(0.01, geomHint.stripScale)
      : cx
    hits.push({ id, conf: m.confidence, gameCx })
  }

  if (hits.length >= 2) {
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
      if (matchedIds.length >= 2) {
        return {
          matchedIds,
          slotMap,
          totalSlots: fitted.totalSlots,
          rawLines,
          avgConf: Number((confSum / matchedIds.length).toFixed(3))
        }
      }
    }
  }

  // Text match ranking is not screen order. Keep raw text for diagnostics, but never invent slots.
  // The independent icon channel can still supply reliable card positions when OCR has none.
  return { matchedIds: [], slotMap: new Map(), rawLines, avgConf: 0 }
}
