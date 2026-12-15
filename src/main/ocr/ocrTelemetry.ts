import type { OcrTelemetryStats } from '@shared/types'

const fresh = (): OcrTelemetryStats => ({
  iconFastHit: 0, iconFusionHit: 0, winrtAttempts: 0, winrtHits: 0, winrtEmpty: 0, winrtErrors: 0,
  tesseractTriggers: 0, tesseractHits: 0, tesseractEmpty: 0, tesseractFailures: 0, tesseractTimeouts: 0,
  tesseractLangSource: 'unused'
})
let stats = fresh()

export function recordOcrTelemetry(key: Exclude<keyof OcrTelemetryStats, 'tesseractLangSource'>): void { stats[key]++ }
export function setTesseractLangSource(source: OcrTelemetryStats['tesseractLangSource']): void { stats.tesseractLangSource = source }
export function getOcrTelemetryStats(): OcrTelemetryStats { return { ...stats } }
export function resetOcrTelemetryStats(): void { stats = fresh() }
