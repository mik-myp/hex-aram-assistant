import { describe, expect, it } from 'vitest'
import {
  CURRENT_CONFIG_SCHEMA_VERSION, DEFAULT_USER_PREFERENCES, hasOlderConfigSchema,
  parseConfigBackupJson, sanitizeUserPreferences
} from '../src/shared/configSchema'

describe('v4 contribution defaults and one-time migration', () => {
  it('enables new installations and missing fields with schema v4', () => {
    expect(CURRENT_CONFIG_SCHEMA_VERSION).toBe(4)
    expect(DEFAULT_USER_PREFERENCES.enableCnStatsContribution).toBe(true)
    expect(sanitizeUserPreferences({})).toMatchObject({ schemaVersion: 4, enableCnStatsContribution: true })
    expect(sanitizeUserPreferences(null)).toEqual(sanitizeUserPreferences({}))
  })
  it.each([1, 2, 3])('upgrades schema %s and enables contribution once while retaining other valid choices', schemaVersion => {
    const migrated = sanitizeUserPreferences({ schemaVersion, enableCnStatsContribution: false, hudScale: 1.2,
      favoriteHeroIds: ['22'], onboardingDismissed: true })
    expect(hasOlderConfigSchema({ schemaVersion })).toBe(true)
    expect(migrated).toMatchObject({ schemaVersion: 4, enableCnStatsContribution: true,
      hudScale: 1.2, favoriteHeroIds: ['22'], onboardingDismissed: true })
    expect(sanitizeUserPreferences(migrated)).toEqual(migrated)
    expect(sanitizeUserPreferences({ ...migrated, enableCnStatsContribution: false }).enableCnStatsContribution).toBe(false)
  })
  it.each([{}, { schemaVersion: 4 }, { schemaVersion: 5 }, { schemaVersion: '3' },
    { schemaVersion: NaN }, { schemaVersion: Infinity }])('respects an explicit opt-out without an older numeric schema (%j)', raw => {
    expect(hasOlderConfigSchema(raw)).toBe(false)
    expect(sanitizeUserPreferences({ ...raw, enableCnStatsContribution: false }))
      .toMatchObject({ schemaVersion: 4, enableCnStatsContribution: false })
  })
  it.each([3, 4])('keeps importing external schema %s backups conservative', schemaVersion => {
    const prefs = { schemaVersion, enableCnStatsContribution: true, hudScale: 1.1 }
    for (const raw of [prefs, { app: 'HexBuddy', schemaVersion, prefs }]) {
      expect(parseConfigBackupJson(JSON.stringify(raw)).prefs)
        .toMatchObject({ schemaVersion: 4, enableCnStatsContribution: false, hudScale: 1.1 })
    }
  })
})

