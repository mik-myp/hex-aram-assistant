import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const GPU_FALLBACK_FILENAME = 'gpu-fallback.json'
export const GPU_FALLBACK_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000
export const GPU_CRASH_LOOP_THRESHOLD = 3
export const GPU_CRASH_LOOP_WINDOW_MS = 15_000
export const RENDERER_SOFTWARE_FALLBACK_THRESHOLD = 2
export const RENDERER_SOFTWARE_FALLBACK_WINDOW_MS = 60_000
export const RENDERER_RECOVERY_MAX_PER_WINDOW = 2
export const RENDERER_RECOVERY_WINDOW_MS = 60_000

/**
 * Formats Chromium/Windows child-process exit codes so 32-bit NTSTATUS/HRESULT codes
 * (e.g. -1073741819 -> 0xC0000005, -536870904 -> 0xE0000008) remain readable after
 * diagnostic numeric-ID redaction.
 */
export function formatProcessExitCode(exitCode: number): string {
  if (!Number.isFinite(exitCode)) return 'unknown'
  const int = Math.trunc(exitCode)
  if (int < -0xffff || int > 0xffff) {
    return `0x${(int >>> 0).toString(16).toUpperCase().padStart(8, '0')}`
  }
  return String(int)
}

/**
 * External termination (`killed`: AV/Task Manager/OS shutdown) and normal `clean-exit`
 * are not application crashes and should not open automatic renderer-crash issues.
 */
export function shouldReportRendererGone(reason: string): boolean {
  return reason !== 'clean-exit' && reason !== 'killed'
}

/**
 * Returns true when a Chromium GPU process crash occurred within `GPU_CRASH_LOOP_WINDOW_MS`,
 * indicating that an immediately following `render-process-gone` is likely GPU/driver-induced.
 */
export function isRecentGpuCrash(lastGpuCrashAt: number | null, now = Date.now()): boolean {
  return (
    lastGpuCrashAt !== null &&
    now >= lastGpuCrashAt &&
    now - lastGpuCrashAt <= GPU_CRASH_LOOP_WINDOW_MS
  )
}

interface GpuFallbackMarker {
  version: string
  createdAt: number
  reason?: string
}

export function resolveGpuFallbackMarkerPath(userDataDir: string): string {
  return join(userDataDir, GPU_FALLBACK_FILENAME)
}

/**
 * Checks whether a valid, unexpired software-rendering fallback marker exists for this app version.
 * Stale markers from previous versions or older than 14 days are automatically cleaned up.
 */
export function shouldEnableGpuSoftwareFallback(
  userDataDir: string,
  appVersion: string,
  now = Date.now()
): boolean {
  const filePath = resolveGpuFallbackMarkerPath(userDataDir)
  if (!existsSync(filePath)) return false
  try {
    const raw = JSON.parse(readFileSync(filePath, 'utf-8')) as Partial<GpuFallbackMarker>
    const valid =
      typeof raw?.version === 'string' &&
      raw.version === appVersion &&
      typeof raw.createdAt === 'number' &&
      Number.isFinite(raw.createdAt) &&
      now >= raw.createdAt &&
      now - raw.createdAt <= GPU_FALLBACK_MAX_AGE_MS
    if (!valid) {
      try {
        unlinkSync(filePath)
      } catch {
        // ignore best-effort cleanup
      }
      return false
    }
    return true
  } catch {
    try {
      unlinkSync(filePath)
    } catch {
      // ignore corrupt marker cleanup
    }
    return false
  }
}

export function persistGpuSoftwareFallback(
  userDataDir: string,
  appVersion: string,
  reason: string,
  now = Date.now()
): boolean {
  const filePath = resolveGpuFallbackMarkerPath(userDataDir)
  try {
    mkdirSync(dirname(filePath), { recursive: true })
    const payload: GpuFallbackMarker = {
      version: appVersion,
      createdAt: now,
      reason: reason.slice(0, 80)
    }
    writeFileSync(filePath, JSON.stringify(payload), 'utf-8')
    return true
  } catch {
    return false
  }
}

/** Tracks sliding-window crash timestamps to detect GPU crash loops or bound renderer auto-recovery. */
export class CrashRateWindow {
  private timestamps: number[] = []

  constructor(
    private readonly threshold: number,
    private readonly windowMs: number
  ) {}

  record(now = Date.now()): { count: number; reachedThreshold: boolean } {
    const cutoff = now - this.windowMs
    this.timestamps = this.timestamps.filter((ts) => ts >= cutoff && ts <= now)
    this.timestamps.push(now)
    return {
      count: this.timestamps.length,
      reachedThreshold: this.timestamps.length >= this.threshold
    }
  }

  canConsume(now = Date.now()): boolean {
    const cutoff = now - this.windowMs
    this.timestamps = this.timestamps.filter((ts) => ts >= cutoff && ts <= now)
    if (this.timestamps.length >= this.threshold) return false
    this.timestamps.push(now)
    return true
  }

  reset(): void {
    this.timestamps = []
  }
}
