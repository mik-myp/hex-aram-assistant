import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { resolveFallbackSkillOrder, resolveSeedOutputDir } from '../scripts/fetch-seed-data.mjs'

describe('fetch-seed-data helpers', () => {
  it('resolves seed output directory under path.win32 cleanly', () => {
    expect(resolveSeedOutputDir('D:\\a\\hex-aram-assistant\\scripts', path.win32)).toBe(
      'D:\\a\\hex-aram-assistant\\resources\\seed-data'
    )
  })

  it('preserves existing fallback skillOrder when remote MLOL fetch fails (e.g. overseas CI)', () => {
    expect(
      resolveFallbackSkillOrder('', {
        skillOrder: '主W · 副Q',
        skillOrderSource: 'MLOL 通用模式兜底，非 Mayhem 专属统计'
      })
    ).toEqual({
      skillOrder: '主W · 副Q',
      skillOrderSource: 'MLOL 通用模式兜底，非 Mayhem 专属统计'
    })

    expect(
      resolveFallbackSkillOrder('主Q · 副W', {
        skillOrder: '主W · 副Q',
        skillOrderSource: 'old'
      })
    ).toEqual({
      skillOrder: '主Q · 副W',
      skillOrderSource: 'MLOL 通用模式兜底，非 Mayhem 专属统计'
    })

    expect(resolveFallbackSkillOrder(undefined, undefined)).toEqual({
      skillOrder: undefined,
      skillOrderSource: undefined
    })
  })
})
