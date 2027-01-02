import { describe, expect, it } from 'vitest'
import { isExplicitStatAnvilText } from '../src/main/ocr/statAnvilTextGuard'
import { readSeedBundle } from './helpers/regressionFixtures'

describe('isExplicitStatAnvilText (Issue #27 spaced CN Stat Anvil guard)', () => {
  it('catches spaced and OCR-garbled Stat Anvil shard titles reported in production logs', () => {
    const samples = [
      '暴 击 碎 片 属 性 锻 诰',
      '暴 击 碎 片',
      '护 甲 碎 片',
      '技 能 急 速 碎 片',
      '法 术 强 度 碎 片',
      '移 速 碎 片',
      '攻 击 力 碎 片',
      '属性锻造器',
      'Stat Anvil',
      '+25 护甲'
    ]
    for (const line of samples) {
      expect(isExplicitStatAnvilText([line]), `should match "${line}"`).toBe(true)
    }
  })

  it('never false-positives on any real Hextech Augment name in the seed bundle', () => {
    const seed = readSeedBundle()
    const collisions: string[] = []
    for (const aug of Object.values(seed.augments)) {
      if (isExplicitStatAnvilText([aug.name])) {
        collisions.push(`${aug.id}:${aug.name}`)
      }
    }
    expect(collisions).toEqual([])
  })
})
