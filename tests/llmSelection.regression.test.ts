import { afterEach, describe, expect, it, vi } from 'vitest'
import { askCustomLlmAdvisor } from '../src/main/ai/llmClient'
import { DEFAULT_AI_SETTINGS } from '../src/shared/configSchema'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'

afterEach(() => vi.unstubAllGlobals())

describe('LLM shopping prerequisite', () => {
  it('returns conditional local previews without requesting an immediate purchase from the model', async () => {
    const request = vi.fn()
    vi.stubGlobal('fetch', request)
    const result = await askCustomLlmAdvisor({
      bundle: readSeedBundle(),
      state: makeGameState({ connectionMode: 'live-in-game', myHeroId: '12',
        isDead: true, candidateAugmentIds: ['1205', '2087'] }),
      selectedHeroId: '12',
      settings: { ...DEFAULT_AI_SETTINGS, enabled: true, apiKey: 'test', baseUrl: 'https://example.invalid/v1' },
      userQuestion: '直接告诉我现在买什么'
    })
    expect(result.ok).toBe(true)
    expect(result.content).toContain('先在游戏中选择')
    expect(result.content).toContain('若选')
    expect(request).not.toHaveBeenCalled()
  })
})
