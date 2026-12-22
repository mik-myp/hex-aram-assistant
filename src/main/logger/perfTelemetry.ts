import { monitorEventLoopDelay } from 'node:perf_hooks'
import type { HudWindowMode, PerfTelemetrySnapshot } from '@shared/perfTypes'

const COUNTERS = [
  'gdiCaptureCount',
  'gdiBlackFrameCount',
  'desktopFallbackCount',
  'iconPassCount',
  'iconShortCircuitCount',
  'winrtOcrCount',
  'tesseractOcrCount',
  'ocrSkippedUnchangedCount',
  'hudBroadcastSentCount',
  'hudBroadcastSuppressedCount',
  'topmostRaiseCount',
  'hudBoundsResizeCount',
  'livePollCount',
  'lcuModePollCount',
  'lcuModeSkippedByLatchCount'
] as const
type Counter = (typeof COUNTERS)[number]
type Environment = Pick<
  PerfTelemetrySnapshot,
  'hudBounds' | 'exclusiveFullscreenSuspected' | 'displays' | 'autoHideDuringCombat'
>
const roundMs = (value: number): number => Number((Number.isFinite(value) ? value : 0).toFixed(1))

class Durations {
  count = 0
  sum = 0
  max = 0
  buckets = new Map<number, number>()
  add(value: number): void {
    if (!Number.isFinite(value) || value < 0) return
    this.count++
    this.sum += value
    this.max = Math.max(this.max, value)
    const bucket = Math.min(60_000, Math.round(value))
    this.buckets.set(bucket, (this.buckets.get(bucket) ?? 0) + 1)
  }
  get average(): number {
    return roundMs(this.sum / (this.count || 1))
  }
  get p95(): number {
    let remaining = Math.ceil(this.count * 0.95)
    for (const [bucket, count] of [...this.buckets].sort((left, right) => left[0] - right[0])) {
      remaining -= count
      if (remaining <= 0) return bucket
    }
    return 0
  }
}

export class PerfTelemetry {
  private active = false
  private startedAt = 0
  private endedAt = 0
  private mode: HudWindowMode = 'hidden'
  private modeAt = 0
  private modeMs: Record<HudWindowMode, number> = { hidden: 0, 'compact-bar': 0, 'full-canvas': 0 }
  private counts = Object.fromEntries(COUNTERS.map((key) => [key, 0])) as Record<Counter, number>
  private recent = new Map<number, Partial<Record<Counter, number>>>()
  private durations = new Map<Counter, Durations>()
  private histogram: ReturnType<typeof monitorEventLoopDelay> | null = null
  private lag = { eventLoopLagP50Ms: 0, eventLoopLagP95Ms: 0, eventLoopLagMaxMs: 0 }
  private timer: ReturnType<typeof setInterval> | null = null
  private environment: Environment = {
    hudBounds: { width: 0, height: 0, coversFullMonitor: false },
    exclusiveFullscreenSuspected: false,
    displays: []
  }

  constructor(
    private now = Date.now,
    private write: (snapshot: PerfTelemetrySnapshot) => void = () => {},
    private onReadinessChange: () => void = () => {}
  ) {}

  setActive(active: boolean): void {
    if (this.active === active) return
    if (active) {
      this.counts = Object.fromEntries(COUNTERS.map((key) => [key, 0])) as Record<Counter, number>
      this.recent.clear()
      this.durations.clear()
      this.modeMs = { hidden: 0, 'compact-bar': 0, 'full-canvas': 0 }
      this.startedAt = this.modeAt = this.now()
      this.endedAt = 0
      this.lag = { eventLoopLagP50Ms: 0, eventLoopLagP95Ms: 0, eventLoopLagMaxMs: 0 }
      this.histogram = monitorEventLoopDelay({ resolution: 20 })
      this.histogram.enable()
      this.active = true
      this.timer = setInterval(() => this.write(this.snapshot()), 60_000)
      this.timer.unref?.()
    } else {
      this.endedAt = this.now()
      this.modeMs[this.mode] += Math.max(0, this.endedAt - this.modeAt)
      this.lag = this.readLag()
      this.histogram?.disable()
      this.histogram = null
      if (this.timer) clearInterval(this.timer)
      this.timer = null
      this.active = false
      this.write(this.snapshot())
    }
  }

  record(counter: Counter, elapsedMs?: number): void {
    if (!this.active) return
    const prev = this.counts[counter]
    this.counts[counter] = prev + 1
    const second = Math.floor(this.now() / 1000)
    for (const key of this.recent.keys()) if (key <= second - 60) this.recent.delete(key)
    const bucket = this.recent.get(second) ?? {}
    bucket[counter] = (bucket[counter] ?? 0) + 1
    this.recent.set(second, bucket)
    if (elapsedMs !== undefined) {
      const values = this.durations.get(counter) ?? new Durations()
      values.add(elapsedMs)
      this.durations.set(counter, values)
    }
    if (
      prev === 0 &&
      (counter === 'gdiCaptureCount' ||
        counter === 'gdiBlackFrameCount' ||
        counter === 'desktopFallbackCount')
    ) {
      this.onReadinessChange()
    }
  }

  setWindowMode(mode: HudWindowMode): void {
    if (mode === this.mode) return
    const now = this.now()
    if (this.active) this.modeMs[this.mode] += Math.max(0, now - this.modeAt)
    this.modeAt = now
    this.mode = mode
  }

  updateEnvironment(environment: Partial<Environment>): void {
    const prevFullscreen = this.environment.exclusiveFullscreenSuspected
    this.environment = { ...this.environment, ...environment }
    if (
      environment.exclusiveFullscreenSuspected !== undefined &&
      environment.exclusiveFullscreenSuspected !== prevFullscreen
    ) {
      this.onReadinessChange()
    }
  }

  private readLag() {
    const histogram = this.histogram
    return histogram
      ? {
          eventLoopLagP50Ms: roundMs(histogram.percentile(50) / 1e6),
          eventLoopLagP95Ms: roundMs(histogram.percentile(95) / 1e6),
          eventLoopLagMaxMs: roundMs(histogram.max / 1e6)
        }
      : this.lag
  }

  snapshot(): PerfTelemetrySnapshot {
    const now = this.active ? this.now() : this.endedAt
    const elapsedSeconds = Math.max(0, (now - this.startedAt) / 1000)
    const modeMs = { ...this.modeMs }
    if (this.active) modeMs[this.mode] += Math.max(0, now - this.modeAt)
    const recent60sCounts: Record<string, number> = Object.fromEntries(
      COUNTERS.map((key) => [key, 0])
    )
    for (const [second, bucket] of this.recent) {
      if (second <= Math.floor(now / 1000) - 60) continue
      for (const key of COUNTERS) recent60sCounts[key] += bucket[key] ?? 0
    }
    const duration = (key: Counter): Durations => this.durations.get(key) ?? new Durations()
    const gdi = duration('gdiCaptureCount'),
      winrt = duration('winrtOcrCount')
    return {
      active: this.active,
      elapsedSeconds: roundMs(elapsedSeconds),
      hudWindowMode: this.mode,
      modeSeconds: {
        hidden: roundMs(modeMs.hidden / 1000),
        'compact-bar': roundMs(modeMs['compact-bar'] / 1000),
        'full-canvas': roundMs(modeMs['full-canvas'] / 1000)
      },
      ...this.environment,
      ...this.counts,
      gdiAvgMs: gdi.average,
      gdiP95Ms: gdi.p95,
      gdiMaxMs: roundMs(gdi.max),
      desktopFallbackAvgMs: duration('desktopFallbackCount').average,
      winrtAvgMs: winrt.average,
      winrtP95Ms: winrt.p95,
      livePollAvgMs: duration('livePollCount').average,
      ...this.readLag(),
      recent60sCounts,
      recent60sPerSecond: Object.fromEntries(
        COUNTERS.map((key) => [
          key,
          roundMs(recent60sCounts[key] / Math.max(1, Math.min(60, elapsedSeconds)))
        ])
      )
    }
  }
}

export const perfTelemetry = new PerfTelemetry(
  Date.now,
  (snapshot) => perfWriter(snapshot),
  () => perfReadinessListener()
)
let perfWriter: (snapshot: PerfTelemetrySnapshot) => void = () => {}
let perfReadinessListener: () => void = () => {}
export function setPerfTelemetryWriter(writer: typeof perfWriter): void {
  perfWriter = writer
}
export function setPerfReadinessListener(listener: () => void): void {
  perfReadinessListener = listener
}
