import { describe, expect, it } from 'vitest'
import {
  CURRENT_CONFIG_SCHEMA_VERSION,
  DEFAULT_USER_PREFERENCES,
  hasOlderConfigSchema,
  parseConfigBackupJson,
  sanitizeUserPreferences
} from '../src/shared/configSchema'

describe('v9 preferences migration and defaults', () => {
  it('enables new installations and missing fields with schema v9', () => {
    expect(CURRENT_CONFIG_SCHEMA_VERSION).toBe(9)
    expect(DEFAULT_USER_PREFERENCES.autoHideDuringCombat).toBe(true)
    expect(DEFAULT_USER_PREFERENCES.enableCnStatsContribution).toBe(true)
    expect(DEFAULT_USER_PREFERENCES.enableAutomaticDiagnostics).toBe(true)
    expect(DEFAULT_USER_PREFERENCES.ocrEngineMode).toBe('auto')
    expect(sanitizeUserPreferences({})).toMatchObject({
      schemaVersion: 9,
      enableCnStatsContribution: true,
      enableAutomaticDiagnostics: true,
      ocrEngineMode: 'auto',
      autoHideDuringCombat: true,
      updateChannel: 'stable'
    })
    expect(sanitizeUserPreferences(null)).toEqual(sanitizeUserPreferences({}))
  })
  it('hardcodes ocrEngineMode to auto regardless of legacy saved preferences', () => {
    expect(sanitizeUserPreferences({ schemaVersion: 9, ocrEngineMode: 'tesseract' })).toMatchObject(
      {
        schemaVersion: 9,
        ocrEngineMode: 'auto'
      }
    )
    expect(sanitizeUserPreferences({ schemaVersion: 8, ocrEngineMode: 'tesseract' })).toMatchObject(
      {
        schemaVersion: 9,
        ocrEngineMode: 'auto'
      }
    )
  })
  it.each([1, 2, 3])(
    'upgrades schema %s and enables contribution once while retaining other valid choices',
    (schemaVersion) => {
      const migrated = sanitizeUserPreferences({
        schemaVersion,
        enableCnStatsContribution: false,
        hudScale: 1.2,
        favoriteHeroIds: ['22'],
        onboardingDismissed: true
      })
      expect(hasOlderConfigSchema({ schemaVersion })).toBe(true)
      expect(migrated).toMatchObject({
        schemaVersion: 9,
        enableCnStatsContribution: true,
        enableAutomaticDiagnostics: true,
        hudScale: 1.2,
        favoriteHeroIds: ['22'],
        onboardingDismissed: true
      })
      expect(sanitizeUserPreferences(migrated)).toEqual(migrated)
      expect(
        sanitizeUserPreferences({ ...migrated, enableCnStatsContribution: false })
          .enableCnStatsContribution
      ).toBe(false)
    }
  )
  it.each([
    {},
    { schemaVersion: 0 },
    { schemaVersion: 4 },
    { schemaVersion: 5 },
    { schemaVersion: 6 },
    { schemaVersion: 7 },
    { schemaVersion: 8 },
    { schemaVersion: 9 },
    { schemaVersion: '3' },
    { schemaVersion: NaN },
    { schemaVersion: Infinity }
  ])('respects an explicit opt-out without an older numeric schema (%j)', (raw) => {
    expect(hasOlderConfigSchema(raw)).toBe(raw.schemaVersion !== 9)
    expect(sanitizeUserPreferences({ ...raw, enableCnStatsContribution: false })).toMatchObject({
      schemaVersion: 9,
      enableCnStatsContribution: false
    })
  })
  it.each([3, 4])('keeps importing external schema %s backups conservative', (schemaVersion) => {
    const prefs = { schemaVersion, enableCnStatsContribution: true, hudScale: 1.1 }
    for (const raw of [prefs, { app: 'HexBuddy', schemaVersion, prefs }]) {
      expect(parseConfigBackupJson(JSON.stringify(raw)).prefs).toMatchObject({
        schemaVersion: 9,
        enableCnStatsContribution: false,
        hudScale: 1.1
      })
    }
  })
  it('ignores the retired screen-capture preference without losing other choices', () => {
    expect(
      sanitizeUserPreferences({
        schemaVersion: 9,
        excludeHudFromCapture: true,
        autoHideDuringCombat: false
      })
    ).not.toHaveProperty('excludeHudFromCapture')
    expect(
      sanitizeUserPreferences({
        schemaVersion: 7,
        excludeHudFromCapture: true,
        autoHideDuringCombat: false
      })
    ).toMatchObject({ schemaVersion: 9, autoHideDuringCombat: false })
  })
  it.each([undefined, false, true])(
    'migrates combat auto-hide while ignoring capture exclusion (%s)',
    (autoHideDuringCombat) => {
      const migrated = sanitizeUserPreferences({
        schemaVersion: 5,
        autoHideDuringCombat,
        excludeHudFromCapture: true
      })
      expect(migrated).toMatchObject({ schemaVersion: 9, autoHideDuringCombat: true })
      expect(migrated).not.toHaveProperty('excludeHudFromCapture')
    }
  )
  it.each([5, 6])(
    'migrates old backups and retains current combat choices in schema %s backups',
    (schemaVersion) => {
      const prefs = { schemaVersion, autoHideDuringCombat: false, excludeHudFromCapture: true }
      for (const raw of [prefs, { app: 'HexBuddy', schemaVersion, prefs }]) {
        const migrated = parseConfigBackupJson(JSON.stringify(raw)).prefs
        expect(migrated).toMatchObject({
          schemaVersion: 9,
          autoHideDuringCombat: schemaVersion < 6
        })
        expect(migrated).not.toHaveProperty('excludeHudFromCapture')
      }
    }
  )
  it('sanitizes and clamps persisted HUD floating drag positions safely', () => {
    expect(DEFAULT_USER_PREFERENCES).toMatchObject({
      hudLiveTopBarPos: null,
      hudChampTopBarPos: null,
      hudChampBriefPos: null
    })
    const valid = sanitizeUserPreferences({
      hudLiveTopBarPos: { x: 0.75126, y: 0.12344 },
      hudChampTopBarPos: { x: 0.01, y: 0.99 },
      hudChampBriefPos: { x: -0.2, y: 0.95 }
    })
    expect(valid.hudLiveTopBarPos).toEqual({ x: 0.7513, y: 0.1234 })
    expect(valid.hudChampTopBarPos).toEqual({ x: 0.05, y: 0.92 })
    expect(valid.hudChampBriefPos).toEqual({ x: 0, y: 0.9 })
    const malformed = sanitizeUserPreferences({
      hudLiveTopBarPos: { x: Number.NaN, y: 0.2 },
      hudChampTopBarPos: 'invalid',
      hudChampBriefPos: { x: 0.4 }
    })
    expect(malformed.hudLiveTopBarPos).toBeNull()
    expect(malformed.hudChampTopBarPos).toBeNull()
    expect(malformed.hudChampBriefPos).toBeNull()
  })
})
