export type HudWindowMode = 'compact-bar' | 'full-canvas' | 'hidden'

export interface PerfTelemetrySnapshot {
  active: boolean
  elapsedSeconds: number
  hudWindowMode: HudWindowMode
  modeSeconds: Record<HudWindowMode, number>
  hudBounds: { width: number; height: number; coversFullMonitor: boolean }
  captureExclusionActive: boolean
  autoHideDuringCombat?: boolean
  exclusiveFullscreenSuspected: boolean
  displays: Array<{ width: number; height: number; scalePercent: number; displayFrequency: number }>
  gdiCaptureCount: number
  gdiAvgMs: number
  gdiP95Ms: number
  gdiMaxMs: number
  gdiBlackFrameCount: number
  desktopFallbackCount: number
  desktopFallbackAvgMs: number
  iconPassCount: number
  iconShortCircuitCount: number
  winrtOcrCount: number
  winrtAvgMs: number
  winrtP95Ms: number
  tesseractOcrCount: number
  ocrSkippedUnchangedCount: number
  hudBroadcastSentCount: number
  hudBroadcastSuppressedCount: number
  topmostRaiseCount: number
  hudBoundsResizeCount: number
  livePollCount: number
  livePollAvgMs: number
  lcuModePollCount: number
  lcuModeSkippedByLatchCount: number
  eventLoopLagP50Ms: number
  eventLoopLagP95Ms: number
  eventLoopLagMaxMs: number
  recent60sCounts: Record<string, number>
  recent60sPerSecond: Record<string, number>
}
