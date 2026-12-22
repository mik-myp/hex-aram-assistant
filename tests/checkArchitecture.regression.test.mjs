import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  isRelativeImportIntoPrefix,
  isRelativeImportWithinDir
} from '../scripts/check-architecture.mjs'

describe('check-architecture cross-platform path guards', () => {
  it('accepts internal server imports and blocks escapes on Windows (win32) paths', () => {
    const serverRoot = 'D:\\a\\hex-aram-assistant\\hex-aram-assistant\\server\\cn-stats\\src'
    const serverFile =
      'D:\\a\\hex-aram-assistant\\hex-aram-assistant\\server\\cn-stats\\src\\server.ts'

    expect(isRelativeImportWithinDir(serverFile, './types.ts', serverRoot, path.win32)).toBe(true)
    expect(isRelativeImportWithinDir(serverFile, './sub/helper.ts', serverRoot, path.win32)).toBe(
      true
    )
    expect(isRelativeImportWithinDir(serverFile, '../package.json', serverRoot, path.win32)).toBe(
      false
    )
    expect(
      isRelativeImportWithinDir(serverFile, '../../../src/shared/types.ts', serverRoot, path.win32)
    ).toBe(false)
    expect(
      isRelativeImportWithinDir(serverFile, '../src-sibling/foo.ts', serverRoot, path.win32)
    ).toBe(false)
  })

  it('detects client imports escaping into server/ on both win32 and posix paths', () => {
    const winRoot = 'D:\\a\\hex-aram-assistant\\hex-aram-assistant'
    const winClient =
      'D:\\a\\hex-aram-assistant\\hex-aram-assistant\\src\\main\\data\\cnOverlayClient.ts'
    expect(
      isRelativeImportIntoPrefix(
        winClient,
        '../../../server/cn-stats/src/types',
        winRoot,
        'server/',
        path.win32
      )
    ).toBe(true)
    expect(
      isRelativeImportIntoPrefix(
        winClient,
        '../../shared/cnStatsTypes',
        winRoot,
        'server/',
        path.win32
      )
    ).toBe(false)

    const posixRoot = '/repo/hex-aram-assistant'
    const posixClient = '/repo/hex-aram-assistant/src/main/data/cnOverlayClient.ts'
    expect(
      isRelativeImportIntoPrefix(
        posixClient,
        '../../../server/cn-stats/src/types',
        posixRoot,
        'server/',
        path.posix
      )
    ).toBe(true)
    expect(
      isRelativeImportIntoPrefix(
        posixClient,
        '../../shared/cnStatsTypes',
        posixRoot,
        'server/',
        path.posix
      )
    ).toBe(false)
  })
})
