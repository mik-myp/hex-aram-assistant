import type { OcrTelemetryStats } from '@shared/types'

const fresh = (): OcrTelemetryStats => ({
  iconFastHit: 0,
  iconFusionHit: 0,
  winrtAttempts: 0,
  winrtHits: 0,
  winrtEmpty: 0,
  winrtErrors: 0,
  tesseractTriggers: 0,
  tesseractHits: 0,
  tesseractEmpty: 0,
  tesseractFailures: 0,
  tesseractTimeouts: 0,
  tesseractLangSource: 'unused'
})
let stats = fresh()
let readinessListener: () => void = () => {}

export function setOcrReadinessListener(listener: () => void): void {
  readinessListener = listener
}

export function recordOcrTelemetry(
  key: Exclude<keyof OcrTelemetryStats, 'tesseractLangSource' | 'lastIconShadow'>
): void {
  const wasWinrtVerified = stats.winrtHits + stats.winrtEmpty > 0
  const wasTesseractVerified = stats.tesseractHits + stats.tesseractEmpty > 0
  const wasIconHit = stats.iconFastHit + stats.iconFusionHit > 0
  const wasFailed = stats.winrtErrors + stats.tesseractFailures + stats.tesseractTimeouts > 0
  stats[key]++
  const transitioned =
    (!wasWinrtVerified && stats.winrtHits + stats.winrtEmpty > 0) ||
    (!wasTesseractVerified && stats.tesseractHits + stats.tesseractEmpty > 0) ||
    (!wasIconHit && stats.iconFastHit + stats.iconFusionHit > 0) ||
    (!wasFailed && stats.winrtErrors + stats.tesseractFailures + stats.tesseractTimeouts > 0)
  if (transitioned) readinessListener()
}
export function setTesseractLangSource(source: OcrTelemetryStats['tesseractLangSource']): void {
  stats.tesseractLangSource = source
}
export function setLastIconShadow(summary: string): void {
  stats.lastIconShadow = summary
}
export function getOcrTelemetryStats(): OcrTelemetryStats {
  return { ...stats }
}
export function resetOcrTelemetryStats(): void {
  stats = fresh()
}
