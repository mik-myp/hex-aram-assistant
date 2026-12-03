import { checkWindowsElevationParity } from './windowTracker'

const TTL_MS = 15_000
let checkedAt = -Infinity
let mismatch = false

/** Avoid synchronous process/token probes on each Live API update. */
export function cachedWindowsElevationMismatch(refresh: boolean, now = Date.now()): boolean {
  if (process.platform !== 'win32') return false
  if (refresh || now - checkedAt >= TTL_MS || now < checkedAt) {
    mismatch = checkWindowsElevationParity().leagueElevatedMismatch
    checkedAt = now
  }
  return mismatch
}
