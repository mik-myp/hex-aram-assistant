import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  buildOpsApiPath,
  extractTokenFromText,
  parseOpsArgs,
  resolveLocalTokenFile
} from '../scripts/query-admin-ops.mjs'

describe('query-admin-ops CLI helpers', () => {
  it('parses commands, flags and positional arguments', () => {
    const parsed = parseOpsArgs([
      'diagnostics',
      '--status',
      'open',
      '--version',
      '1.1.5',
      '--limit',
      '20'
    ])
    expect(parsed.command).toBe('diagnostics')
    expect(parsed.flags).toEqual({ status: 'open', version: '1.1.5', limit: '20' })
    expect(buildOpsApiPath(parsed.command, parsed.flags, parsed.positionals)).toBe(
      '/api/v1/admin/diagnostics?status=open&version=1.1.5&limit=20'
    )
  })

  it('builds detail and cn-hero paths and extracts non-comment tokens', () => {
    expect(buildOpsApiPath('detail', {}, ['unclean-exit:1.1.5:abc'])).toBe(
      '/api/v1/admin/diagnostics/detail?groupKey=unclean-exit%3A1.1.5%3Aabc'
    )
    expect(buildOpsApiPath('cn-hero', { patch: '16.24' }, ['222'])).toBe(
      '/api/v1/admin/cn-stats/hero?heroId=222&patch=16.24'
    )
    expect(extractTokenFromText('# comment\n\nhb_ro_test_token_123456\n')).toBe(
      'hb_ro_test_token_123456'
    )
  })

  it('resolves local token path cleanly on win32', () => {
    expect(resolveLocalTokenFile('C:\\Users\\Player', path.win32)).toBe(
      'C:\\Users\\Player\\.hexbuddy-admin-read-token'
    )
  })
})
