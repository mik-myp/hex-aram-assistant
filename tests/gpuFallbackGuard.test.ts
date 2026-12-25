import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  CrashRateWindow,
  GPU_CRASH_LOOP_THRESHOLD,
  GPU_CRASH_LOOP_WINDOW_MS,
  GPU_FALLBACK_MAX_AGE_MS,
  persistGpuSoftwareFallback,
  resolveGpuFallbackMarkerPath,
  shouldEnableGpuSoftwareFallback
} from '../src/main/window/gpuFallbackGuard'

const tempDirs: string[] = []
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'hexbuddy-gpu-guard-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('GPU software-rendering fallback & crash-rate guard (Issues #11 / #13)', () => {
  it('persists and activates software fallback for the same version, and cleans up version-mismatched/expired/corrupt markers', () => {
    const dir = makeTempDir()
    const now = 1_800_000_000_000

    expect(shouldEnableGpuSoftwareFallback(dir, '1.1.6', now)).toBe(false)
    expect(persistGpuSoftwareFallback(dir, '1.1.6', 'crashed:5', now)).toBe(true)
    expect(shouldEnableGpuSoftwareFallback(dir, '1.1.6', now + 1000)).toBe(true)

    // Upgrading to a new app version clears the old marker automatically
    expect(shouldEnableGpuSoftwareFallback(dir, '1.1.7', now + 2000)).toBe(false)
    expect(shouldEnableGpuSoftwareFallback(dir, '1.1.6', now + 3000)).toBe(false)

    // Expired marker (> 14 days) is cleared
    persistGpuSoftwareFallback(dir, '1.1.6', 'crashed:5', now)
    expect(
      shouldEnableGpuSoftwareFallback(dir, '1.1.6', now + GPU_FALLBACK_MAX_AGE_MS + 1000)
    ).toBe(false)

    // Corrupt marker JSON is safely cleaned up without throwing
    writeFileSync(resolveGpuFallbackMarkerPath(dir), '{not-json', 'utf-8')
    expect(shouldEnableGpuSoftwareFallback(dir, '1.1.6', now)).toBe(false)
  })

  it('triggers GPU crash-loop threshold on 3 crashes within 15s and bounds renderer auto-recovery per minute', () => {
    const gpuWindow = new CrashRateWindow(GPU_CRASH_LOOP_THRESHOLD, GPU_CRASH_LOOP_WINDOW_MS)
    expect(gpuWindow.record(1000).reachedThreshold).toBe(false)
    expect(gpuWindow.record(1200).reachedThreshold).toBe(false)
    expect(gpuWindow.record(1500).reachedThreshold).toBe(true)

    const recoveryBudget = new CrashRateWindow(2, 60_000)
    expect(recoveryBudget.canConsume(10_000)).toBe(true)
    expect(recoveryBudget.canConsume(20_000)).toBe(true)
    expect(recoveryBudget.canConsume(30_000)).toBe(false)
    // After the 60s window slides past the first timestamp, recovery is permitted again
    expect(recoveryBudget.canConsume(75_000)).toBe(true)
  })
})
