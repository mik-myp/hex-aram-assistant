import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_EXPERIMENTAL_CLIENT_WRITE } from '../src/shared/experimentalTypes'
import { DEFAULT_USER_PREFERENCES } from '../src/shared/configSchema'
import { ExperimentalClientSection } from '../src/renderer/src/features/settings/sections/ExperimentalClientSection'

describe('ExperimentalClientSection layout and controls', () => {
  it('renders pure read-only default state with tier overview, custom checkbox, and L3 confirm buttons', () => {
    const prefs = { ...DEFAULT_USER_PREFERENCES }
    const html = renderToStaticMarkup(
      React.createElement(ExperimentalClientSection, {
        prefs,
        onPatchPref: vi.fn(async () => true),
        onNotify: vi.fn()
      })
    )

    expect(html).toContain('默认 100% 纯只读')
    expect(html).toContain('L1 · 备战便利')
    expect(html).toContain('L2 · 流程辅助')
    expect(html).toContain('L3 · 替补席交互')
    expect(html).toContain('role="checkbox"')
    expect(html).toContain('aria-checked="false"')
    expect(html).not.toContain('accent-amber-400')
    expect(html).toContain('确认风险并开启')
    expect(html).not.toContain('一键切回纯只读')
    expect(html).not.toContain('闪现键位偏好')
  })

  it('renders nested sub-option trays, active counts, and revoke controls when features are enabled', () => {
    const prefs = {
      ...DEFAULT_USER_PREFERENCES,
      experimentalClientWrite: {
        ...DEFAULT_EXPERIMENTAL_CLIENT_WRITE,
        riskAcknowledged: true,
        enabled: true,
        enableSpellSync: true,
        enableItemSets: true,
        enableAutoAccept: true,
        enableAutoPlayAgain: true,
        benchInstantSwapAcknowledged: true,
        enableBenchInstantSwap: true,
        benchAutoSnipeAcknowledged: true,
        enableBenchAutoSnipe: true
      }
    }
    const html = renderToStaticMarkup(
      React.createElement(ExperimentalClientSection, {
        prefs,
        onPatchPref: vi.fn(async () => true),
        onNotify: vi.fn()
      })
    )

    expect(html).toContain('实验性写入已开启 · 6 项生效')
    expect(html).toContain('一键切回纯只读')
    expect(html).toContain('2/2 已开')
    expect(html).toContain('2/3 已开')
    expect(html).toContain('选人切英雄时自动设置召唤师技能')
    expect(html).toContain('闪现键位偏好')
    expect(html).toContain('切英雄时自动更新')
    expect(html).toContain('商店出装方案排序（与 WeGame 并存）')
    expect(html).toContain('HexBuddy 装备在前（默认）')
    expect(html).toContain('WeGame 装备在前')
    expect(html).toContain('自动接受延迟')
    expect(html).toContain('自动回房延迟')
    expect(html).toContain('自动抢触发延迟')
    expect(html).toContain('队友英雄盯防超时自动结束')
    expect(html).toContain('撤销授权')
    expect(html).toContain('已确认风险')
  })
})
