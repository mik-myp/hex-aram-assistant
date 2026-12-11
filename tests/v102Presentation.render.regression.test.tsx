import React, { useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { unknownGameMode } from '../src/shared/gameMode'
import { makeGameState } from './helpers/regressionFixtures'

const mocks = vi.hoisted(() => ({ session: vi.fn() }))
vi.mock('../src/renderer/src/features/hud/useHudSession', () => ({ useHudSession: mocks.session }))
vi.mock('react', async original => {
  const react = await original<typeof import('react')>()
  return { ...react, useState: vi.fn(react.useState) }
})
import { MiniOverlay } from '../src/renderer/src/features/hud/MiniOverlay'
import { OnboardingBanner } from '../src/renderer/src/components/OnboardingBanner'
import { SimulatorBar } from '../src/renderer/src/components/SimulatorBar'
import { ipcErrorMessage } from '../src/renderer/src/lib/ipcError'
import { MatchRecordCard } from '../src/renderer/src/features/history/MatchRecordCard'

beforeEach(() => vi.clearAllMocks())
afterEach(() => vi.unstubAllGlobals())

describe('unknown connected mode HUD admission', () => {
  it.each(['lcu-champ-select', 'live-in-game'] as const)('shows manual confirmation and error feedback for unknown %s', connectionMode => {
    mocks.session.mockReturnValue({ gameState: makeGameState({ connectionMode, modeSupport: unknownGameMode() }),
      modeConfirmBusy: true, actionError: '本局模式确认失败，请稍后重试' })
    const html = renderToStaticMarkup(<MiniOverlay />)
    expect(html).toContain('本局确认海克斯模式')
    expect(html).toMatch(/<button[^>]*disabled=""/)
    expect(html).toContain('role="alert"')
    expect(html).toContain('本局模式确认失败，请稍后重试')
    expect(html).toContain('data-hud-role="restriction-close"')
  })
  it.each(['lcu-champ-select', 'live-in-game'] as const)('never offers manual permission for unsupported %s', connectionMode => {
    mocks.session.mockReturnValue({ gameState: makeGameState({ connectionMode,
      modeSupport: { ...unknownGameMode(), status: 'unsupported', queueId: 450 } }) })
    expect(renderToStaticMarkup(<MiniOverlay />)).not.toContain('本局确认海克斯模式')
  })
})

describe('first-run contribution transparency', () => {
  it.each([true, false])('discloses the current contribution choice and offers settings navigation (%s)', enabled => {
    const html = renderToStaticMarkup(<OnboardingBanner enableCnStatsContribution={enabled}
      onOpenCnStats={() => {}} onStartSimDemo={() => {}} onDismiss={() => {}} />)
    if (enabled) {
      expect(html).toContain('默认开启纯匿名海斗统计')
      expect(html).toContain('零账号/昵称/QQ/PUUID/原始对局 ID')
      expect(html).toContain('前往关闭/查看')
    } else {
      expect(html).toContain('已关闭匿名对局贡献')
      expect(html).not.toContain('默认开启')
      expect(html).toContain('前往查看')
    }
  })
})

describe('simulator menu real-session guidance', () => {
  it.each(['lcu-champ-select', 'live-in-game', 'disconnected'] as const)('guides real sessions to the HUD in %s', connectionMode => {
    vi.stubGlobal('navigator', { userAgent: 'Windows' })
    vi.mocked(useState).mockReturnValueOnce([true, vi.fn()]) // Open the actual menu for static rendering.
    const html = renderToStaticMarkup(<SimulatorBar gameState={makeGameState({ connectionMode })}
      commandShortcut="Ctrl+K" updateState={null} mainView="heroes" onChangeMainView={() => {}}
      onOpenCommandPalette={() => {}} onSelectSimScene={() => {}} onToggleHud={() => {}}
      onJumpToUpdateSection={() => {}} />)
    expect(html).toContain('① 预览：选人替补席头像贴标')
    if (connectionMode === 'disconnected') expect(html).not.toContain('已检测到真实')
    else expect(html).toContain(`已检测到真实${connectionMode === 'lcu-champ-select' ? '选人' : '对局'}，请直接点击右侧「开关原位 HUD」`)
  })
})

describe('IPC error presentation', () => {
  it('preserves scene-specific errors while removing Electron transport details', () => {
    const message = '当前已进入选人界面，无需开启演练，请点击「开关原位 HUD」查看真实选人贴标'
    expect(ipcErrorMessage(new Error(`Error invoking remote method 'game:set-simulator': Error: ${message}`), 'fallback')).toBe(message)
    expect(ipcErrorMessage(`Error invoking remote method 'game:set-simulator': ${message}`, 'fallback')).toBe(message)
    expect(ipcErrorMessage(new Error(message), 'fallback')).toBe(message)
  })
  it('bounds messages and falls back on empty or untrusted error shapes', () => {
    expect(ipcErrorMessage('x'.repeat(300), 'fallback')).toHaveLength(180)
    for (const value of [null, {}, { message: 'untrusted' }, new Error('  '), '']) {
      expect(ipcErrorMessage(value, '无法开启演练，请稍后重试')).toBe('无法开启演练，请稍后重试')
    }
  })
})

describe('v1.0.3 local history verification badge', () => {
  it.each([true, false, undefined])('shows the client verification badge only for verified records (%s)', verifiedByLcu => {
    const html = renderToStaticMarkup(<MatchRecordCard record={{ id: 'fixture', endedAt: '2026-12-11T00:00:00Z',
      heroId: '22', finalLevel: 18, durationSec: 1200, pickedAugmentIds: ['1329'], finalItemIds: [],
      result: 'win', patch: '16.23', verifiedByLcu }} heroes={{}} augments={{}} items={{}}
      onJumpToHero={() => {}} onJumpToAugment={() => {}} onShare={() => {}} />)
    expect(html).toContain('Patch 16.23')
    if (verifiedByLcu) {
      expect(html).toContain('title="已按客户端结算数据核对"')
      expect(html).toContain('· 已核对')
    } else { expect(html).not.toContain('已核对'); expect(html).not.toContain('未核对') }
  })
})
