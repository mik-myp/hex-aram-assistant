import { win32 } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  isMainModule,
  outputPath,
  resolveDdragonVersion
} from '../scripts/build-icon-fingerprints.mjs'

describe('build-icon-fingerprints.mjs Win32 paths and DDragon version lookup', () => {
  it('resolves portrait and augment output paths under path.win32', () => {
    expect(outputPath('C:\\repo\\scripts', true, win32.resolve)).toBe(
      'C:\\repo\\resources\\seed-data\\hero-icon-fingerprints.json'
    )
    expect(outputPath('C:\\repo\\scripts', false, win32.resolve)).toBe(
      'C:\\repo\\resources\\seed-data\\augment-icon-fingerprints.json'
    )
  })

  it('matches main-module paths case-insensitively on Windows drive letters', () => {
    expect(
      isMainModule(
        'c:\\repo\\scripts\\build-icon-fingerprints.mjs',
        'file:///C:/repo/scripts/build-icon-fingerprints.mjs',
        'win32',
        win32.resolve
      )
    ).toBe(true)
    expect(
      isMainModule(
        'C:\\repo\\scripts\\other.mjs',
        'file:///C:/repo/scripts/build-icon-fingerprints.mjs',
        'win32',
        win32.resolve
      )
    ).toBe(false)
  })

  it('resolves live matching DDragon version and falls back to <patch>.1 when offline', async () => {
    const liveVersion = await resolveDdragonVersion(
      '16.24',
      async () => new Response(JSON.stringify(['16.25.1', '16.24.2', '16.24.1']), { status: 200 })
    )
    expect(liveVersion).toBe('16.24.2')

    const offlineVersion = await resolveDdragonVersion('16.24', async () => {
      throw new Error('offline')
    })
    expect(offlineVersion).toBe('16.24.1')
  })
})
