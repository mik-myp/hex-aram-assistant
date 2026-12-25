import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  parseBackupArgs,
  parseSha256Line,
  resolveLocalBackupDir
} from '../scripts/pull-server-backup.mjs'

describe('pull-server-backup CLI helpers', () => {
  it('parses flags and retains safe keep bounds', () => {
    expect(parseBackupArgs(['--fresh', '--keep', '21', '--out', './tmp-bk'])).toEqual({
      fresh: true,
      keep: 21,
      out: './tmp-bk'
    })
  })

  it('parses sha256sum output lines cleanly', () => {
    const hash = 'a'.repeat(64)
    expect(parseSha256Line(`${hash}  matches-2026-12-25.db.gz\n`)).toEqual({
      sha256: hash,
      fileName: 'matches-2026-12-25.db.gz'
    })
    expect(parseSha256Line('invalid')).toBeNull()
  })

  it('resolves local backup path on win32 without slash hardcoding', () => {
    expect(resolveLocalBackupDir(undefined, 'C:\\Users\\Admin', path.win32)).toBe(
      'C:\\Users\\Admin\\.hexbuddy-backups'
    )
  })
})
