import React from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { unknownGameMode } from '../src/shared/gameMode'
import { makeGameState } from './helpers/regressionFixtures'

const mocks = vi.hoisted(() => ({ session: vi.fn() }))
vi.mock('../src/renderer/src/features/hud/useHudSession', () => ({ useHudSession: mocks.session }))
import { MiniOverlay } from '../src/renderer/src/features/hud/MiniOverlay'
import { CnStatsPrivacySection } from '../src/renderer/src/features/settings/sections/CnStatsPrivacySection'
import { DEFAULT_USER_PREFERENCES } from '../src/shared/configSchema'
import { SimulatorBar } from '../src/renderer/src/components/SimulatorBar'
import { ipcErrorMessage } from '../src/renderer/src/lib/ipcError'

beforeEach(() => vi.clearAllMocks())
afterEach(() => vi.unstubAllGlobals())

describe('unknown connected mode HUD admission', () => {
  it.each(['lcu-champ-select', 'live-in-game'] as const)(
    'shows manual confirmation and error feedback for unknown %s',
    (connectionMode) => {
      mocks.session.mockReturnValue({
        gameState: makeGameState({ connectionMode, modeSupport: unknownGameMode() }),
        modeConfirmBusy: true,
        actionError: '本局模式确认失败，请稍后重试'
      })
      const html = renderToStaticMarkup(<MiniOverlay />)
      expect(html).toContain('本局确认海克斯模式')
      expect(html).toMatch(/<button[^>]*disabled=""/)
      expect(html).toContain('role="alert"')
      expect(html).toContain('本局模式确认失败，请稍后重试')
      expect(html).toContain('data-hud-role="restriction-close"')
    }
  )
  it.each(['lcu-champ-select', 'live-in-game'] as const)(
    'never offers manual permission for unsupported %s',
    (connectionMode) => {
      mocks.session.mockReturnValue({
        gameState: makeGameState({
          connectionMode,
          modeSupport: { ...unknownGameMode(), status: 'unsupported', queueId: 450 }
        })
      })
      expect(renderToStaticMarkup(<MiniOverlay />)).not.toContain('本局确认海克斯模式')
    }
  )
})

describe('first-run contribution transparency', () => {
  it.each([true, false])(
    'discloses the current contribution choice and offers settings navigation (%s)',
    (enabled) => {
      const html = renderToStaticMarkup(
        <CnStatsPrivacySection
          prefs={{ ...DEFAULT_USER_PREFERENCES, enableCnStatsContribution: enabled }}
          onPatchPref={async () => true}
          onNotify={() => {}}
        />
      )
      if (enabled) {
        expect(html).toContain('默认开启纯匿名对局统计')
        for (const field of ['昵称', 'QQ', 'PUUID', 'Account ID', '原始对局 ID'])
          expect(html).toContain(field)
      } else {
        expect(html).toContain('已关闭匿名对局贡献')
        expect(html).not.toContain('默认开启')
      }
      expect(html).toContain('id="cn-stats-privacy"')
      expect(html).not.toContain('关闭贡献并清理本地记录')
      expect(html).toContain('关闭贡献不会重置该标识')
      expect(html).toContain('预览最近一条脱敏 JSON')
    }
  )
})

describe('player titlebar actions and navigation', () => {
  it('compacts titlebar labels before the search and refresh controls can overlap', () => {
    const styles = readFileSync(
      resolve(import.meta.dirname, '../src/renderer/src/theme/hextech.css'),
      'utf8'
    )
    expect(styles).toMatch(
      /@media \(max-width: 1500px\) \{\s+\.app-titlebar \.titlebar-action-label,\s+\.app-titlebar \.titlebar-search \{\s+display: none;/
    )
  })

  it.each(['lcu-champ-select', 'live-in-game', 'disconnected'] as const)(
    'offers titlebar HUD calibration entry during %s',
    (connectionMode) => {
      vi.stubGlobal('navigator', { userAgent: 'Windows' })
      const html = renderToStaticMarkup(
        <SimulatorBar
          gameState={makeGameState({ connectionMode })}
          commandShortcut="Ctrl+K"
          updateState={null}
          mainView="heroes"
          onChangeMainView={() => {}}
          onOpenCommandPalette={() => {}}
          onToggleHud={() => {}}
          onLaunchSimDemo={() => {}}
          onJumpToUpdateSection={() => {}}
        />
      )
      expect(html).toContain('aria-label="HUD 位置校准"')
      expect(html).toContain('位置校准')
      expect(html).toContain('aria-label="开关原位 HUD"')
    }
  )

  it('offers a manual champion-select HUD refresh from the main window', () => {
    vi.stubGlobal('navigator', { userAgent: 'Windows' })
    const html = renderToStaticMarkup(
      <SimulatorBar
        gameState={makeGameState({ connectionMode: 'lcu-champ-select' })}
        commandShortcut="Ctrl+K"
        updateState={null}
        mainView="heroes"
        onChangeMainView={() => {}}
        onOpenCommandPalette={() => {}}
        onToggleHud={() => {}}
        onLaunchSimDemo={() => {}}
        onRefreshChampSelectHud={() => {}}
        onJumpToUpdateSection={() => {}}
      />
    )
    expect(html).toContain('刷新选人 HUD')
    expect(html).toContain('立即重新读取选人状态并显示原位 HUD')
    expect(html).toContain('aria-label="刷新选人 HUD"')
    expect(html).toContain('aria-label="英雄攻略图鉴"')
    expect(html).toContain('aria-label="HUD 位置校准"')
    expect(html).toContain('app-titlebar')
    expect(html).toContain('titlebar-search')
    expect(html).toContain('titlebar-action-label')
    expect(html).toContain('titlebar-tab-label')
    expect(html).toContain('aria-label="开关原位 HUD"')
    expect(html).toContain('titlebar-action-label')
    expect(html).toContain('titlebar-tab-label')
    expect(html).toContain('flex min-w-0 flex-1 items-center gap-2.5')
    expect(html).toContain('hidden min-w-0 lg:flex')
    expect(html).toContain('inline-flex min-w-0 items-center gap-1.5')
    expect(html).toContain('<span class="truncate">全局速查...</span>')
  })

  it('offers the manual champion-select HUD refresh while the real client is temporarily disconnected', () => {
    vi.stubGlobal('navigator', { userAgent: 'Windows' })
    const html = renderToStaticMarkup(
      <SimulatorBar
        gameState={makeGameState({ connectionMode: 'disconnected' })}
        commandShortcut="Ctrl+K"
        updateState={null}
        mainView="heroes"
        onChangeMainView={() => {}}
        onOpenCommandPalette={() => {}}
        onToggleHud={() => {}}
        onRefreshChampSelectHud={() => {}}
        onJumpToUpdateSection={() => {}}
      />
    )
    expect(html).toContain('刷新选人 HUD')
  })

  it.each(['live-in-game', 'simulator'] as const)(
    'does not offer champion-select recovery from %s',
    (connectionMode) => {
      vi.stubGlobal('navigator', { userAgent: 'Windows' })
      const html = renderToStaticMarkup(
        <SimulatorBar
          gameState={makeGameState({ connectionMode })}
          commandShortcut="Ctrl+K"
          updateState={null}
          mainView="heroes"
          onChangeMainView={() => {}}
          onOpenCommandPalette={() => {}}
          onToggleHud={() => {}}
          onRefreshChampSelectHud={() => {}}
          onJumpToUpdateSection={() => {}}
        />
      )
      expect(html).not.toContain('刷新选人 HUD')
    }
  )

  it('disables the manual champion-select HUD refresh while its request is pending', () => {
    vi.stubGlobal('navigator', { userAgent: 'Windows' })
    const html = renderToStaticMarkup(
      <SimulatorBar
        gameState={makeGameState({ connectionMode: 'lcu-champ-select' })}
        commandShortcut="Ctrl+K"
        updateState={null}
        mainView="heroes"
        onChangeMainView={() => {}}
        onOpenCommandPalette={() => {}}
        onToggleHud={() => {}}
        champSelectRefreshBusy
        onRefreshChampSelectHud={() => {}}
        onJumpToUpdateSection={() => {}}
      />
    )
    expect(html).toContain('disabled=""')
    expect(html).toContain('刷新选人 HUD…')
  })
})

describe('IPC error presentation', () => {
  it('preserves scene-specific errors while removing Electron transport details', () => {
    const message =
      '当前已进入选人界面，无需开启HUD 位置校准，请点击「开关原位 HUD」查看真实选人贴标'
    expect(
      ipcErrorMessage(
        new Error(`Error invoking remote method 'game:set-simulator': Error: ${message}`),
        'fallback'
      )
    ).toBe(message)
    expect(
      ipcErrorMessage(`Error invoking remote method 'game:set-simulator': ${message}`, 'fallback')
    ).toBe(message)
    expect(ipcErrorMessage(new Error(message), 'fallback')).toBe(message)
  })
  it('bounds messages and falls back on empty or untrusted error shapes', () => {
    expect(ipcErrorMessage('x'.repeat(300), 'fallback')).toHaveLength(180)
    for (const value of [null, {}, { message: 'untrusted' }, new Error('  '), '']) {
      expect(ipcErrorMessage(value, '无法开启HUD 位置校准，请稍后重试')).toBe(
        '无法开启HUD 位置校准，请稍后重试'
      )
    }
  })
})
