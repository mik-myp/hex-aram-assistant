import { describe, expect, it } from 'vitest'
import { hudOcrCaptureMasks } from '../src/main/game/hudOcrCapturePolicy'
const masks = [{ xRatio: 0.2, yRatio: 0.1, widthRatio: 0.1, heightRatio: 0.08 }]
describe('HUD capture exclusion policy', () => {
  it('never blacks out underlying cards when Windows capture exclusion is enabled by default', () => {
    expect(hudOcrCaptureMasks(masks, undefined, 'win32')).toEqual([])
    expect(hudOcrCaptureMasks(masks, true, 'win32')).toEqual([])
    expect(hudOcrCaptureMasks(masks, false, 'win32')).toBe(masks)
    expect(hudOcrCaptureMasks(masks, true, 'darwin')).toBe(masks)
  })
})
