import { describe, expect, it } from 'vitest'
import {
  parseCnStatsIndex,
  parseCnStatsOverlay,
  parseCnStatsSummary,
  parseSanitizedMatch
} from '../src/shared/cnStatsSchema'
import { sanitizeLcuMatchDetail } from '../src/main/data/cnStatsSanitizer'
import { cnOverlay, rawCnMatch } from './helpers/cnStatsFixtures'
import { cnSummary } from './helpers/phase2Fixtures'

function payloads(patch: string) {
  const summary = { ...cnSummary(), patch }
  const { schemaVersion: _schema, ...row } = summary
  return {
    summary,
    overlay: cnOverlay(patch),
    match: { ...sanitizeLcuMatchDetail(rawCnMatch())!, patch },
    index: {
      schemaVersion: 1,
      generatedAt: summary.generatedAt,
      activePatch: patch,
      latestPatch: patch,
      totalMatchesCount: summary.matchesCount,
      patches: [row]
    }
  }
}

describe('Batch 4 canonical CN patch contracts', () => {
  it.each(['26.06', '26.00', '26.01', '00.1', '09.1', '026.6', '26.006', '26.100'])(
    'rejects noncanonical patch %s at every shared protocol boundary',
    (patch) => {
      const data = payloads(patch)
      expect(parseSanitizedMatch(data.match)).toBeNull()
      expect(parseCnStatsOverlay(data.overlay)).toBeNull()
      expect(parseCnStatsSummary(data.summary)).toBeNull()
      expect(parseCnStatsIndex(data.index)).toBeNull()
      const good = payloads('26.6').index
      expect(parseCnStatsIndex({ ...good, latestPatch: patch })).toBeNull()
      expect(parseCnStatsIndex({ ...good, activePatch: patch })).toBeNull()
      expect(parseCnStatsIndex({ ...good, patches: [{ ...good.patches[0], patch }] })).toBeNull()
    }
  )
  it.each(['16.23', '26.0', '26.6', '26.10', '26.99'])(
    'accepts canonical patch %s independently of the server admission window',
    (patch) => {
      const data = payloads(patch)
      expect(parseSanitizedMatch(data.match)).not.toBeNull()
      expect(parseCnStatsOverlay(data.overlay)).not.toBeNull()
      expect(parseCnStatsSummary(data.summary)).not.toBeNull()
      expect(parseCnStatsIndex(data.index)).not.toBeNull()
    }
  )
})
