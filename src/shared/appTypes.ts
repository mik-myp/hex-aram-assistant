export interface AppSettings {
  shortcutCommand: string
  shortcutOverlay: string
  shortcutOcr: string
}

export interface ShortcutSlotStatus {
  accelerator: string
  registered: boolean
  error?: string
}

export interface ShortcutStatusMap {
  command: ShortcutSlotStatus
  overlay: ShortcutSlotStatus
  ocr: ShortcutSlotStatus
}

export interface CacheStatsInfo {
  bundleBytes: number
  logBytes: number
  chromiumCacheBytes: number
  totalBytes: number
}

export type UpdatePhase =
  | 'idle'
  | 'checking'
  | 'available'
  | 'up-to-date'
  | 'downloading'
  | 'downloaded'
  | 'error'

export interface AppUpdateState {
  phase: UpdatePhase
  currentVersion: string
  isPortable: boolean
  latestVersion: string | null
  hasUpdate: boolean
  releaseNotes: string
  publishedAt: string | null
  releasePageUrl: string
  assetName: string | null
  assetSize: number
  hasVerifiedDigest?: boolean
  downloadPercent: number
  transferredBytes: number
  downloadSource?: string
  downloadBytesPerSecond?: number
  downloadAttempt?: number
  downloadedFilePath: string | null
  errorMessage?: string
  checkedAt: number | null
}
