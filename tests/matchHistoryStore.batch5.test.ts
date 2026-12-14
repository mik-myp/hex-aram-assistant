import { describe, expect, it, vi } from 'vitest'
vi.mock('electron', () => ({ app: {} }))
import { reconcileMatchHistoryRecords } from '../src/main/data/matchHistoryStore'
import { authoritativeSnapshot, historyCreation, historyRecord } from './helpers/lcuHistoryFixtures'

const endedAt = (delta: number) => new Date(historyCreation + 1_200_000 + delta).toISOString()
describe('Batch 5C result completion and safe legacy pairing', () => {
  it('keeps unknown results eligible, fills gameplay and later verifies the real result by game ID', () => {
    const first = reconcileMatchHistoryRecords([historyRecord()], [authoritativeSnapshot({ result: 'unknown' })])
    expect(first.records[0]).toMatchObject({ gameId: '123', kills: 12, result: 'unknown' })
    expect(first.records[0].verifiedByLcu).not.toBe(true)
    const next = reconcileMatchHistoryRecords(first.records, [authoritativeSnapshot({ result: 'loss' })])
    expect(next.records[0]).toMatchObject({ gameId: '123', result: 'loss', verifiedByLcu: true })
    expect(reconcileMatchHistoryRecords([historyRecord({ result: 'win' })], [authoritativeSnapshot({ result: 'unknown' })])
      .records[0]).toMatchObject({ result: 'win', verifiedByLcu: true })
    expect(reconcileMatchHistoryRecords([historyRecord({ verifiedByLcu: true })], [authoritativeSnapshot({ result: 'loss' })])
      .records[0]).toMatchObject({ result: 'loss', verifiedByLcu: true })
  })
  it.each([-180_001, -180_000, 180_000, 180_001])('keeps the inclusive symmetric legacy boundary at %sms without duration evidence', delta => {
    expect(reconcileMatchHistoryRecords([historyRecord({ durationSec: 1160, endedAt: endedAt(delta) })],
      [authoritativeSnapshot()]).updatedCount).toBe(Math.abs(delta) <= 180_000 ? 1 : 0)
  })
  it('matches an EoG snapshot without a game ID through its bounded approximate creation time', () => {
    const snapshot = authoritativeSnapshot({ gameId: undefined, gameCreationMs: historyCreation })
    const record = historyRecord({ durationSec: 1200, endedAt: endedAt(240_000), kills: 12, deaths: 4, assists: 18 })
    const result = reconcileMatchHistoryRecords([record], [snapshot])
    expect(result.records[0]).toMatchObject({ result: 'win', verifiedByLcu: true })
    expect(result.records[0].gameId).toBeUndefined()
  })
  it.each([180_001, 300_000, 480_000])('supports long loading at +%sms with duration and KDA evidence', delta => {
    const record = historyRecord({ durationSec: 1200, endedAt: endedAt(delta), kills: 12, deaths: 4, assists: 18 })
    expect(reconcileMatchHistoryRecords([record], [authoritativeSnapshot()]).records[0]).toMatchObject({
      gameId: '123', result: 'win', verifiedByLcu: true })
  })
  it.each([{ delta: 480_001 }, { delta: -300_000 }, { durationSec: 1169 }, { kills: 30 }, { deaths: 8 }, { assists: 30 }])
    ('rejects unsupported long-load evidence %j', overrides => {
      const { delta = 300_000, ...fields } = overrides
      const record = historyRecord({ endedAt: endedAt(delta), durationSec: 1200, kills: 12, deaths: 4, assists: 18, ...fields })
      expect(reconcileMatchHistoryRecords([record], [authoritativeSnapshot()]).updatedCount).toBe(0)
    })
  it('rejects short remakes within 180 seconds and ranks duration evidence ahead of nearby wrong games', () => {
    expect(reconcileMatchHistoryRecords([historyRecord({ durationSec: 180 })], [authoritativeSnapshot()]).updatedCount).toBe(0)
    const records = [historyRecord({ id: 'near-wrong', durationSec: 1100, endedAt: endedAt(0) }),
      historyRecord({ id: 'duration-match', durationSec: 1200, endedAt: endedAt(50_000) })]
    const result = reconcileMatchHistoryRecords(records, [authoritativeSnapshot()])
    expect(result.records[0]).toBe(records[0])
    expect(result.records[1].verifiedByLcu).toBe(true)
  })
})
