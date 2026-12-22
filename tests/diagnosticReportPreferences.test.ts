import { describe, expect, it } from 'vitest'
import {
  buildConfigBackupJson,
  DEFAULT_APP_SETTINGS,
  DEFAULT_USER_PREFERENCES,
  parseConfigBackupJson,
  sanitizeUserPreferences
} from '../src/shared/configSchema'

describe('diagnostic reporting requires independent consent', () => {
  it('defaults to disabled independently of enabled anonymous match contributions', () => {
    expect(DEFAULT_USER_PREFERENCES.enableAutomaticDiagnostics).toBe(false)
    for (const value of [
      {},
      { enableCnStatsContribution: true },
      { enableAutomaticDiagnostics: 'true' },
      { schemaVersion: 1, enableCnStatsContribution: true }
    ]) {
      expect(sanitizeUserPreferences(value).enableAutomaticDiagnostics).toBe(false)
    }
  })

  it('persists explicit opt-in and opt-out without conflating the two contribution purposes', () => {
    expect(
      sanitizeUserPreferences({
        enableAutomaticDiagnostics: true,
        enableCnStatsContribution: false
      })
    ).toMatchObject({ enableAutomaticDiagnostics: true, enableCnStatsContribution: false })
    expect(
      sanitizeUserPreferences({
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
