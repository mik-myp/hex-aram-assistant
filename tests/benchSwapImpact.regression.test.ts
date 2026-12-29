import { describe, expect, it } from 'vitest'
import { computeBenchSuggestions } from '../src/main/data/benchScoring'
import { readSeedBundle } from './helpers/regressionFixtures'

const seed = readSeedBundle()

describe('bench swap impact comparison (换入增益 / 换出损失)', () => {
  it('computes frontline/damage gains and sole-tank loss accurately', () => {
    // Team of 4 squishies + bench Alistar (12, tank) -> frontline gain, no sole-tank loss
    const gainRes = computeBenchSuggestions(seed, '99', ['99', '22', '63', '81'], ['12'])
    expect(gainRes).toHaveLength(1)
    expect(gainRes[0].swapImpact?.gains).toContain('补足团队前排')
    expect(gainRes[0].swapImpact?.losses).not.toContain('失去队内唯一前排')

    // Player IS the sole tank (12) + bench squishy (99) -> sole-frontline loss
    const lossRes = computeBenchSuggestions(seed, '12', ['12', '22', '63', '81'], ['99'])
    expect(lossRes).toHaveLength(1)
    expect(lossRes[0].swapImpact?.losses).toContain('失去队内唯一前排')

    // Team of 4 AP + bench AD marksman (22) -> AD gain
    const adGainRes = computeBenchSuggestions(seed, '99', ['99', '63', '8', '103'], ['22'])
    expect(adGainRes).toHaveLength(1)
    expect(adGainRes[0].swapImpact?.gains).toContain('补足物理输出')
  })
})
