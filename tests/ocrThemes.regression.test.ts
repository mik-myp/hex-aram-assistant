import { describe, expect, it } from 'vitest'
import {
  computeOcrCardBandCropRect,
  computeOcrTitleStripCropRect,
  computeOcrWideFallbackRect
} from '../src/shared/layoutGeometry'
import { matchWordsAdaptiveColumns } from '../src/main/ocr/ocrColumnMatcher'
import { readSeedBundle } from './helpers/regressionFixtures'
const bundle = readSeedBundle()
const ids = ['1041', '1006', '1001', '1002']
const geometry = { stripOriginX: 0, stripScale: 1, gameW: 1920, gameH: 1080 }

describe('theme title rows and adaptive four-card spacing', () => {
  it('never interleaves character names above split augment title words', () => {
    const words = ids
      .slice(0, 3)
      .flatMap((id, index) => {
        const x = 960 + (index - 1) * 1080 * 0.3417
        const title = bundle.augments[id].name
        return [
          { t: '心之钢人物', x0: x - 50, x1: x + 50, y0: 4, y1: 25 },
          { t: title.slice(0, 2), x0: x - 55, x1: x - 4, y0: 55, y1: 80 },
          { t: title.slice(2), x0: x + 1, x1: x + 55, y0: 56, y1: 81 }
        ]
      })
      .reverse()
    const pass = matchWordsAdaptiveColumns(words, 1920, [], bundle.augments, geometry)
    expect([...pass.slotMap.values()]).toEqual(ids.slice(0, 3))
    expect(pass.avgConf).toBeGreaterThan(0.95)
  })
  it.each([0.3417, 0.305, 0.275])(
    'fits all four and three-of-four centers at step %s H',
    (step) => {
      for (const slots of [
        [0, 1, 2, 3],
        [0, 1, 3],
        [0, 2, 3]
      ]) {
        const words = slots.map((slot) => {
          const x = 960 + (slot - 1.5) * 1080 * step
          return { t: bundle.augments[ids[slot]].name, x0: x - 50, x1: x + 50, y0: 20, y1: 48 }
        })
        const pass = matchWordsAdaptiveColumns(words, 1920, [], bundle.augments, geometry)
        expect(pass.totalSlots).toBe(4)
        expect([...pass.slotMap.keys()]).toEqual(slots)
        for (const slot of slots)
          expect(pass.slotCentersRatio?.[slot as 0 | 1 | 2 | 3]).toBeCloseTo(
            (960 + (slot - 1.5) * 1080 * step) / 1920,
            6
          )
      }
    }
  )
  it('uses the requested expanded capture bands', () => {
    expect(computeOcrTitleStripCropRect(1920, 1000)).toMatchObject({ y: 350, height: 120 })
    expect(computeOcrCardBandCropRect(1920, 1000)).toMatchObject({ y: 220, height: 255 })
    expect(computeOcrWideFallbackRect(1920, 1000)).toEqual({
      x: 77,
      y: 180,
      width: 1766,
      height: 420
    })
  })
})
