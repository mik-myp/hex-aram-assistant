import { describe, expect, it } from 'vitest'
import {
  CURRENT_CONFIG_SCHEMA_VERSION, DEFAULT_USER_PREFERENCES, hasOlderConfigSchema,
  parseConfigBackupJson, sanitizeUserPreferences
} from '../src/shared/configSchema'

describe('v5 preferences migration and defaults', () => {
  it('enables new installations and missing fields with schema v5', () => {
    expect(CURRENT_CONFIG_SCHEMA_VERSION).toBe(5)
    expect(DEFAULT_USER_PREFERENCES.enableCnStatsContribution).toBe(true)
    expect(sanitizeUserPreferences({})).toMatchObject({ schemaVersion: 5, enableCnStatsContribution: true })
    expect(sanitizeUserPreferences(null)).toEqual(sanitizeUserPreferences({}))
  })
  it.each([1, 2, 3])('upgrades schema %s and enables contribution once while retaining other valid choices', schemaVersion => {
    const migrated = sanitizeUserPreferences({ schemaVersion, enableCnStatsContribution: false, hudScale: 1.2,
      favoriteHeroIds: ['22'], onboardingDismissed: true })
    expect(hasOlderConfigSchema({ schemaVersion })).toBe(true)
    expect(migrated).toMatchObject({ schemaVersion: 5, enableCnStatsContribution: true,
      hudScale: 1.2, favoriteHeroIds: ['22'], onboardingDismissed: true })
    expect(sanitizeUserPreferences(migrated)).toEqual(migrated)
    expect(sanitizeUserPreferences({ ...migrated, enableCnStatsContribution: false }).enableCnStatsContribution).toBe(false)
  })
  it.each([{}, { schemaVersion: 4 }, { schemaVersion: 5 }, { schemaVersion: '3' },
    { schemaVersion: NaN }, { schemaVersion: Infinity }])('respects an explicit opt-out without an older numeric schema (%j)', raw => {
    expect(hasOlderConfigSchema(raw)).toBe(raw.schemaVersion !== 5)
    expect(sanitizeUserPreferences({ ...raw, enableCnStatsContribution: false }))
      .toMatchObject({ schemaVersion: 5, enableCnStatsContribution: false })
  })
  it.each([3, 4])('keeps importing external schema %s backups conservative', schemaVersion => {
    const prefs = { schemaVersion, enableCnStatsContribution: true, hudScale: 1.1 }
    for (const raw of [prefs, { app: 'HexBuddy', schemaVersion, prefs }]) {
      expect(parseConfigBackupJson(JSON.stringify(raw)).prefs)
        .toMatchObject({ schemaVersion: 5, enableCnStatsContribution: false, hudScale: 1.1 })
    }
  })
  it('disables capture exclusion for pre-v5 configs but preserves an explicit v5 choice', () => {
    expect(sanitizeUserPreferences({ schemaVersion: 4, excludeHudFromCapture: true }).excludeHudFromCapture).toBe(false)
    expect(sanitizeUserPreferences({ schemaVersion: 5, excludeHudFromCapture: true }).excludeHudFromCapture).toBe(true)
    expect(sanitizeUserPreferences({ schemaVersion: 5, excludeHudFromCapture: false }).excludeHudFromCapture).toBe(false)
  })
})

