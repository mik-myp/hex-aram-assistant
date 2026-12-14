import { release } from 'node:os'
import type { HudCaptureMaskRect } from '@shared/types'

const WIN10_2004_BUILD = 19041

export function supportsWindowsExcludeFromCapture(
  platform: NodeJS.Platform = process.platform,
  osRelease: string = release()
): boolean {
  if (platform !== 'win32') return false
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(osRelease)
  if (!match) return false
  const major = Number(match[1])
  const build = Number(match[3])
  return major > 10 || (major === 10 && build >= WIN10_2004_BUILD)
}

export function applyHudCaptureExclusion(
  target: { setContentProtection(enable: boolean): void },
  enabled: boolean,
  platform: NodeJS.Platform = process.platform,
  osRelease: string = release()
): boolean {
  if (platform !== 'win32') return false
  const shouldProtect = Boolean(enabled) && supportsWindowsExcludeFromCapture(platform, osRelease)
  try {
    target.setContentProtection(shouldProtect)
    return shouldProtect
  } catch {
    return false
  }
}

export function hudOcrCaptureMasks(
  masks: HudCaptureMaskRect[],
  excludeHudFromCapture: boolean | undefined,
  platform: NodeJS.Platform = process.platform,
  exclusionActive?: boolean,
  osRelease: string = release()
): HudCaptureMaskRect[] {
  const nativeEffective = exclusionActive ?? supportsWindowsExcludeFromCapture(platform, osRelease)
  return platform === 'win32' && excludeHudFromCapture !== false && nativeEffective ? [] : masks
}
