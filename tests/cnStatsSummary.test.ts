import { describe, expect, it } from 'vitest'
import { parseCnStatsSummary } from '../src/shared/cnStatsSchema'

const valid = () => ({
  schemaVersion: 1,
  patch: '16.23',
  generatedAt: '2026-12-07T03:00:00.000Z',
  matchesCount: 30,
  playerSamples: 300,
  coveredHeroes: 10,
  qualifiedAugmentStages: 40,
  qualifiedAugmentCombos: 60,
  qualifiedAugmentItems: 120
})

describe('aggregate-only CN summary boundary', () => {
  it('accepts the server contract, returns a fresh value and supports an empty snapshot', () => {
    const raw = valid(),
      clean = parseCnStatsSummary(raw)
    expect(clean).toEqual(raw)
    expect(clean).not.toBe(raw)
    raw.coveredHeroes = 99
    expect(clean?.coveredHeroes).toBe(10)
    expect(
      parseCnStatsSummary({
        ...valid(),
        matchesCount: 0,
        playerSamples: 0,
        coveredHeroes: 0,
        qualifiedAugmentStages: 0,
        qualifiedAugmentCombos: 0,
        qualifiedAugmentItems: 0
      })
    ).not.toBeNull()
  })
  it.each([
    'matchesCount',
    'playerSamples',
    'coveredHeroes',
    'qualifiedAugmentStages',
    'qualifiedAugmentCombos',
    'qualifiedAugmentItems'
  ])('rejects unsafe numeric %s', (field) => {
    for (const value of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '30', null]) {
      expect(parseCnStatsSummary({ ...valid(), [field]: value })).toBeNull()
    }
  })
  it('rejects inconsistent counts and impossible qualified coverage', () => {
    for (const changes of [
      { playerSamples: 299 },
      { matchesCount: 100_000_001, playerSamples: 1_000_000_010 },
      { coveredHeroes: 301 },
      { coveredHeroes: 1001, matchesCount: 1000, playerSamples: 10_000 },
      { qualifiedAugmentStages: 41 },
      { qualifiedAugmentCombos: 226 },
      { qualifiedAugmentItems: 2161 }
    ]) {
      expect(parseCnStatsSummary({ ...valid(), ...changes })).toBeNull()
    }
  })
  it('rejects shape drift, invalid versions, private fields and noncanonical timestamps', () => {
    for (const raw of [
      null,
      [],
      'summary',
      {},
      { ...valid(), schemaVersion: 2 },
      { ...valid(), patch: '16.23.1' },
      { ...valid(), generatedAt: '2026-02-30T00:00:00.000Z' },
      { ...valid(), generatedAt: 'tomorrow' },
      { ...valid(), generatedAt: '2026-12-07T03:00:00+08:00' },
      { ...valid(), clientId: 'PRIVATE' },
      { ...valid(), ip: '192.0.2.1' },
      { ...valid(), participants: [] }
    ])
      expect(parseCnStatsSummary(raw)).toBeNull()
    const missing: Partial<ReturnType<typeof valid>> = valid()
    delete missing.coveredHeroes
    expect(parseCnStatsSummary(missing)).toBeNull()
  })
})
