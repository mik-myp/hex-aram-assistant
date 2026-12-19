import { describe, expect, it } from 'vitest'
import {
  CURRENT_CONFIG_SCHEMA_VERSION, DEFAULT_USER_PREFERENCES, hasOlderConfigSchema,
  parseConfigBackupJson, sanitizeUserPreferences
} from '../src/shared/configSchema'

describe('v7 preferences migration and defaults', () => {
  it('enables new installations and missing fields with schema v7', () => {
    expect(CURRENT_CONFIG_SCHEMA_VERSION).toBe(7)
    expect(DEFAULT_USER_PREFERENCES.autoHideDuringCombat).toBe(true)
    expect(DEFAULT_USER_PREFERENCES.enableCnStatsContribution).toBe(true)
    expect(sanitizeUserPreferences({})).toMatchObject({ schemaVersion: 7, enableCnStatsContribution: true, autoHideDuringCombat: true, updateChannel: 'stable' })
    expect(sanitizeUserPreferences(null)).toEqual(sanitizeUserPreferences({}))
  })
  it.each([1, 2, 3])('upgrades schema %s and enables contribution once while retaining other valid choices', schemaVersion => {
    const migrated = sanitizeUserPreferences({ schemaVersion, enableCnStatsContribution: false, hudScale: 1.2,
      favoriteHeroIds: ['22'], onboardingDismissed: true })
    expect(hasOlderConfigSchema({ schemaVersion })).toBe(true)
    expect(migrated).toMatchObject({ schemaVersion: 7, enableCnStatsContribution: true,
      hudScale: 1.2, favoriteHeroIds: ['22'], onboardingDismissed: true })
    expect(sanitizeUserPreferences(migrated)).toEqual(migrated)
    expect(sanitizeUserPreferences({ ...migrated, enableCnStatsContribution: false }).enableCnStatsContribution).toBe(false)
  })
  it.each([{}, { schemaVersion: 0 }, { schemaVersion: 4 }, { schemaVersion: 5 }, { schemaVersion: 6 }, { schemaVersion: 7 }, { schemaVersion: '3' },
    { schemaVersion: NaN }, { schemaVersion: Infinity }])('respects an explicit opt-out without an older numeric schema (%j)', raw => {
    expect(hasOlderConfigSchema(raw)).toBe(raw.schemaVersion !== 7)
    expect(sanitizeUserPreferences({ ...raw, enableCnStatsContribution: false }))
      .toMatchObject({ schemaVersion: 7, enableCnStatsContribution: false })
  })
  it.each([3, 4])('keeps importing external schema %s backups conservative', schemaVersion => {
    const prefs = { schemaVersion, enableCnStatsContribution: true, hudScale: 1.1 }
    for (const raw of [prefs, { app: 'HexBuddy', schemaVersion, prefs }]) {
      expect(parseConfigBackupJson(JSON.stringify(raw)).prefs)
        .toMatchObject({ schemaVersion: 7, enableCnStatsContribution: false, hudScale: 1.1 })
    }
  })
  it('disables capture exclusion for pre-v5 configs but preserves an explicit v5 choice', () => {
    expect(sanitizeUserPreferences({ schemaVersion: 4, excludeHudFromCapture: true }).excludeHudFromCapture).toBe(false)
    expect(sanitizeUserPreferences({ schemaVersion: 5, excludeHudFromCapture: true }).excludeHudFromCapture).toBe(true)
    expect(sanitizeUserPreferences({ schemaVersion: 5, excludeHudFromCapture: false }).excludeHudFromCapture).toBe(false)
  })
  it.each([undefined, false, true])('enables combat auto-hide once for v5 while retaining capture exclusion (%s)', autoHideDuringCombat => {
    expect(sanitizeUserPreferences({ schemaVersion: 5, autoHideDuringCombat, excludeHudFromCapture: true }))
      .toMatchObject({ schemaVersion: 7, autoHideDuringCombat: true, excludeHudFromCapture: true })
  })
  it.each([5, 6])('migrates old backups and retains current combat choices in schema %s backups', schemaVersion => {
    const prefs = { schemaVersion, autoHideDuringCombat: false, excludeHudFromCapture: true }
    for (const raw of [prefs, { app: 'HexBuddy', schemaVersion, prefs }]) {
      expect(parseConfigBackupJson(JSON.stringify(raw)).prefs).toMatchObject({
        schemaVersion: 7, autoHideDuringCombat: schemaVersion < 6, excludeHudFromCapture: true
      })
    }
  })
})

