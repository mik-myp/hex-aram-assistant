import { describe, expect, it } from 'vitest'
import {
  buildConfigBackupJson,
  DEFAULT_USER_PREFERENCES,
  parseConfigBackupJson,
  sanitizeAppSettings as sanitizeSettings
} from '../src/shared/configSchema'

const legacySettings = {
  enabled: true,
  providerName: 'Old provider',
  baseUrl: 'https://example.invalid/v1',
  apiKey: 'obsolete-secret',
  model: 'old-model',
  toneStyle: 'witty',
  shortcutOverlay: ' Ctrl+Shift+H ',
  shortcutOcr: ' Ctrl+Shift+S '
}

describe('settings after removing the model feature', () => {
  it('keeps existing shortcut bindings and discards all obsolete model settings', () => {
    expect(sanitizeSettings(legacySettings)).toEqual({
      shortcutOverlay: 'Ctrl+Shift+H',
      shortcutOcr: 'Ctrl+Shift+S',
      shortcutCommand: 'CommandOrControl+K'
    })
  })

  it('imports old backups without restoring credentials or model configuration', () => {
    const imported = parseConfigBackupJson(
      JSON.stringify({
        prefs: { ...DEFAULT_USER_PREFERENCES, hudScale: 1.2 },
        settings: legacySettings
      })
    )
    expect(imported.settings).toEqual({
      shortcutOverlay: 'Ctrl+Shift+H',
      shortcutOcr: 'Ctrl+Shift+S',
      shortcutCommand: 'CommandOrControl+K'
    })
    expect(imported.prefs.hudScale).toBe(1.2)
    expect(buildConfigBackupJson(imported.prefs, imported.settings)).not.toMatch(
      /obsolete-secret|providerName|baseUrl|toneStyle|model|apiKey/
    )
  })
})
