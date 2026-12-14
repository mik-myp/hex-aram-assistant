import type { HudCaptureMaskRect } from '@shared/types'

export function hudOcrCaptureMasks(
  masks: HudCaptureMaskRect[], excludeHudFromCapture: boolean | undefined, platform = process.platform
): HudCaptureMaskRect[] {
  return platform === 'win32' && excludeHudFromCapture !== false ? [] : masks
}
