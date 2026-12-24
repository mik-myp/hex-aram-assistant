import { describe, expect, it } from 'vitest'
import {
  buildConfigBackupJson,
  CURRENT_CONFIG_SCHEMA_VERSION,
  DEFAULT_APP_SETTINGS,
  DEFAULT_USER_PREFERENCES,
  parseConfigBackupJson,
  sanitizeUserPreferences
} from '../src/shared/configSchema'

describe('diagnostic reporting defaults, v9 migration, and opt-out', () => {
  it('defaults to enabled and migrates older schemas (including false) to true', () => {
    expect(DEFAULT_USER_PREFERENCES.enableAutomaticDiagnostics).toBe(true)
    for (const value of [
      {},
      { enableCnStatsContribution: true },
      { enableAutomaticDiagnostics: false },
      { schemaVersion: 1, enableAutomaticDiagnostics: false },
      { schemaVersion: 8, enableAutomaticDiagnostics: false },
      { schemaVersion: CURRENT_CONFIG_SCHEMA_VERSION, enableAutomaticDiagnostics: 'false' }
    ]) {
      expect(sanitizeUserPreferences(value).enableAutomaticDiagnostics).toBe(true)
    }
  })

  it('persists explicit opt-out on current schema independently from CN stats contribution', () => {
    expect(
      sanitizeUserPreferences({
        schemaVersion: CURRENT_CONFIG_SCHEMA_VERSION,
        enableAutomaticDiagnostics: true,
        enableCnStatsContribution: false
      })
    ).toMatchObject({ enableAutomaticDiagnostics: true, enableCnStatsContribution: false })
    expect(
      sanitizeUserPreferences({
        schemaVersion: CURRENT_CONFIG_SCHEMA_VERSION,
        enableAutomaticDiagnostics: false,
        enableCnStatsContribution: true
      })
    ).toMatchObject({ enableAutomaticDiagnostics: false, enableCnStatsContribution: true })
  })

  it('never imports a previous installation backup as fresh consent to public error reports', () => {
    const backup = buildConfigBackupJson(
      { ...DEFAULT_USER_PREFERENCES, enableAutomaticDiagnostics: true },
      DEFAULT_APP_SETTINGS
    )
    const restored = parseConfigBackupJson(backup)
    expect(restored.prefs.enableAutomaticDiagnostics).toBe(false)
    expect(restored.prefs.enableCnStatsContribution).toBe(false)
  })
})
