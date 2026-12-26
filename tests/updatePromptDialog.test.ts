import { describe, expect, it } from 'vitest'
import { isStableReleaseVersion, shouldOpenStartupUpdatePrompt } from '../src/shared/updatePrompt'
import { sanitizeUserPreferences } from '../src/shared/configSchema'
import type { AppUpdateState } from '../src/shared/types'

function makeUpdateState(patch: Partial<AppUpdateState> = {}): AppUpdateState {
  return {
    phase: 'available',
    currentVersion: '1.1.6',
    isPortable: false,
    latestVersion: '1.1.7',
    hasUpdate: true,
    releaseNotes: '### 修复\n- 彩海克斯识别优化',
    publishedAt: '2026-12-26T06:00:00Z',
    releasePageUrl: 'https://github.com/mik-myp/hex-aram-assistant/releases/tag/v1.1.7',
    assetName: 'HexBuddy-Setup-1.1.7.exe',
    assetSize: 136_000_000,
    hasVerifiedDigest: true,
    downloadPercent: 0,
    transferredBytes: 0,
    downloadedFilePath: null,
    checkedAt: Date.now(),
    ...patch
  }
}

describe('startup stable update prompt gating', () => {
  it('recognizes only official stable semver versions', () => {
    expect(isStableReleaseVersion('1.1.7')).toBe(true)
    expect(isStableReleaseVersion('2.0.0')).toBe(true)
    expect(isStableReleaseVersion('1.1.7-beta.1')).toBe(false)
    expect(isStableReleaseVersion('1.1.7-rc.2')).toBe(false)
    expect(isStableReleaseVersion('v1.1.7')).toBe(false)
    expect(isStableReleaseVersion(null)).toBe(false)
  })

  it('opens on startup when a newer stable release is available and idle', () => {
    expect(
      shouldOpenStartupUpdatePrompt({
        updateState: makeUpdateState(),
        connectionMode: 'disconnected',
        firstRunTourActive: false,
        commandOpen: false,
        ignoredUpdateVersion: null,
        sessionDismissedVersion: null
      })
    ).toBe(true)
  })

  it('never prompts for prerelease builds, active matches, champ select, or overlapping modals', () => {
    const base = {
      updateState: makeUpdateState(),
      connectionMode: 'disconnected' as const,
      firstRunTourActive: false,
      commandOpen: false,
      ignoredUpdateVersion: null,
      sessionDismissedVersion: null
    }
    expect(
      shouldOpenStartupUpdatePrompt({
        ...base,
        updateState: makeUpdateState({ latestVersion: '1.2.0-beta.1' })
      })
    ).toBe(false)
    expect(
      shouldOpenStartupUpdatePrompt({
        ...base,
        updateState: makeUpdateState({ hasUpdate: false, phase: 'up-to-date' })
      })
    ).toBe(false)
    expect(shouldOpenStartupUpdatePrompt({ ...base, connectionMode: 'live-in-game' })).toBe(false)
    expect(shouldOpenStartupUpdatePrompt({ ...base, connectionMode: 'lcu-champ-select' })).toBe(
      false
    )
    expect(shouldOpenStartupUpdatePrompt({ ...base, firstRunTourActive: true })).toBe(false)
    expect(shouldOpenStartupUpdatePrompt({ ...base, commandOpen: true })).toBe(false)
  })

  it('respects session dismiss and persisted ignoredUpdateVersion until a newer stable arrives', () => {
    const base = {
      updateState: makeUpdateState({ latestVersion: '1.1.7' }),
      connectionMode: 'disconnected' as const,
      firstRunTourActive: false,
      commandOpen: false,
      ignoredUpdateVersion: null,
      sessionDismissedVersion: null
    }
    expect(shouldOpenStartupUpdatePrompt({ ...base, sessionDismissedVersion: '1.1.7' })).toBe(false)
    expect(shouldOpenStartupUpdatePrompt({ ...base, ignoredUpdateVersion: '1.1.7' })).toBe(false)
    // When 1.1.8 is released later, skipping 1.1.7 must NOT silence 1.1.8
    expect(
      shouldOpenStartupUpdatePrompt({
        ...base,
        updateState: makeUpdateState({ latestVersion: '1.1.8' }),
        ignoredUpdateVersion: '1.1.7'
      })
    ).toBe(true)
  })

  it('sanitizes ignoredUpdateVersion safely in user preferences', () => {
    expect(sanitizeUserPreferences({ ignoredUpdateVersion: '1.1.7' }).ignoredUpdateVersion).toBe(
      '1.1.7'
    )
    expect(
      sanitizeUserPreferences({ ignoredUpdateVersion: '1.1.7-beta.1' }).ignoredUpdateVersion
    ).toBeNull()
    expect(sanitizeUserPreferences({ ignoredUpdateVersion: 'bad' }).ignoredUpdateVersion).toBeNull()
  })
})
