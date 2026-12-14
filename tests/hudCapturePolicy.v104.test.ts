import { describe, expect, it, vi } from 'vitest'
import {
  applyHudCaptureExclusion,
  hudOcrCaptureMasks,
  supportsWindowsExcludeFromCapture
} from '../src/main/game/hudOcrCapturePolicy'

const masks = [{ xRatio: 0.2, yRatio: 0.1, widthRatio: 0.1, heightRatio: 0.08 }]

describe('HUD capture exclusion policy', () => {
  it('never blacks out underlying cards when Windows 10 2004+ capture exclusion is enabled by default', () => {
    expect(hudOcrCaptureMasks(masks, undefined, 'win32', undefined, '10.0.19041')).toEqual([])
    expect(hudOcrCaptureMasks(masks, true, 'win32', undefined, '10.0.22621')).toEqual([])
    expect(hudOcrCaptureMasks(masks, false, 'win32', true, '10.0.22621')).toBe(masks)
    expect(hudOcrCaptureMasks(masks, true, 'darwin', true, '24.3.0')).toBe(masks)
  })

  it('keeps software OCR masks and avoids WDA_MONITOR degradation before Windows 10 2004', () => {
    expect(supportsWindowsExcludeFromCapture('win32', '10.0.18363')).toBe(false)
    expect(supportsWindowsExcludeFromCapture('win32', '6.3.9600')).toBe(false)
    expect(supportsWindowsExcludeFromCapture('win32', '10.0.19041')).toBe(true)
    expect(hudOcrCaptureMasks(masks, true, 'win32', undefined, '10.0.18363')).toBe(masks)
    expect(hudOcrCaptureMasks(masks, true, 'win32', false, '10.0.22621')).toBe(masks)

    const setContentProtection = vi.fn()
    expect(applyHudCaptureExclusion({ setContentProtection }, true, 'win32', '10.0.18363')).toBe(false)
    expect(setContentProtection).toHaveBeenCalledWith(false)

    setContentProtection.mockClear()
    expect(applyHudCaptureExclusion({ setContentProtection }, true, 'win32', '10.0.19041')).toBe(true)
    expect(setContentProtection).toHaveBeenCalledWith(true)

    const failing = { setContentProtection: () => { throw new Error('unsupported') } }
    expect(applyHudCaptureExclusion(failing, true, 'win32', '10.0.19041')).toBe(false)
  })
})
