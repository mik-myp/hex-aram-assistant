import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_EXPERIMENTAL_CLIENT_WRITE,
  DEFAULT_EXPERIMENTAL_FLOW_STATE
} from '../src/shared/experimentalTypes'
import {
  computeChampSelectActionPanelCoords,
  HudChampSelectActionPanel
} from '../src/renderer/src/features/hud/components/HudChampSelectActionPanel'
import { readSeedBundle } from './helpers/regressionFixtures'

const seed = readSeedBundle()

describe('HudChampSelectActionPanel renderer', () => {
  it('renders nothing when experimental client writes are disabled (zero impact on pure read-only users)', () => {
    const html = renderToStaticMarkup(
      React.createElement(HudChampSelectActionPanel, {
        experimentalPrefs: DEFAULT_EXPERIMENTAL_CLIENT_WRITE,
        myHeroId: '54',
        benchHeroIds: ['10'],
        waitingBenchHeroIds: [],
        teammateHeroIds: ['222'],
        heroes: seed.heroes,
        clientEffective: { x: 0, y: 0, width: 1280, height: 720 },
        hudUiScale: 0.8,
        onManualSwap: vi.fn(),
        onStartSnipe: vi.fn(),
        onCancelSnipe: vi.fn(),
        onApplySpells: vi.fn(),
        onSyncItemSets: vi.fn()
      })
    )
    expect(html).toBe('')
  })

  it('shows opening-card notice before hero pick and renders swap, snipe, and prep controls after pick', () => {
    const expPrefs = {
      ...DEFAULT_EXPERIMENTAL_CLIENT_WRITE,
      enabled: true,
      riskAcknowledged: true,
      enableSpellSync: true,
      enableItemSets: true,
      enableBenchInstantSwap: true,
      benchInstantSwapAcknowledged: true,
      enableBenchAutoSnipe: true,
      benchAutoSnipeAcknowledged: true
    }

    const prePickHtml = renderToStaticMarkup(
      React.createElement(HudChampSelectActionPanel, {
        experimentalPrefs: expPrefs,
        myHeroId: null,
        benchHeroIds: ['10'],
        waitingBenchHeroIds: ['10'],
        teammateHeroIds: ['222'],
        heroes: seed.heroes,
        clientEffective: { x: 0, y: 0, width: 1280, height: 720 },
        hudUiScale: 0.8,
        onManualSwap: vi.fn(),
        onStartSnipe: vi.fn(),
        onCancelSnipe: vi.fn(),
        onApplySpells: vi.fn(),
        onSyncItemSets: vi.fn()
      })
    )
    expect(prePickHtml).toContain('开局选卡（2～3 选 1）')

    const activeHtml = renderToStaticMarkup(
      React.createElement(HudChampSelectActionPanel, {
        experimentalPrefs: expPrefs,
        myHeroId: '54',
        benchHeroIds: ['10', '99'],
        waitingBenchHeroIds: ['99'],
        teammateHeroIds: ['222'],
        mySpellIds: [4, 14],
        recommendedSpellsLabel: '闪现 + 雪球',
        heroes: seed.heroes,
        flowState: {
          ...DEFAULT_EXPERIMENTAL_FLOW_STATE,
          snipeTask: {
            status: 'watching',
            targetHeroId: '99',
            targetKind: 'waiting',
            startedAt: 1000,
            expiresAt: null,
            message: '盯防中'
          }
        },
        clientEffective: { x: 0, y: 0, width: 1280, height: 720 },
        hudUiScale: 0.8,
        onManualSwap: vi.fn(),
        onStartSnipe: vi.fn(),
        onCancelSnipe: vi.fn(),
        onApplySpells: vi.fn(),
        onSyncItemSets: vi.fn()
      })
    )
    expect(activeHtml).toContain('data-hud-role="champ-select-action-panel"')
    expect(activeHtml).toContain('pointer-events-none')
    expect(activeHtml).toContain('data-hud-exp-swap="10"')
    expect(activeHtml).toContain('data-hud-exp-snipe="99"')
    expect(activeHtml).toContain('data-hud-exp-snipe="222"')
    expect(activeHtml).toContain('data-hud-exp-spells="1"')
    expect(activeHtml).toContain('data-hud-exp-items="1"')
    expect(activeHtml).toContain('解锁即自动抢换')
    expect(activeHtml).toContain('aria-pressed="true"')
    expect(activeHtml).toContain('一键同步')

    // When current spells already match recommended spells + preferred Flash slot, show matched state
    const matchedSpellHtml = renderToStaticMarkup(
      React.createElement(HudChampSelectActionPanel, {
        experimentalPrefs: { ...expPrefs, flashSlot: 'D' },
        myHeroId: '54',
        benchHeroIds: ['10'],
        waitingBenchHeroIds: [],
        teammateHeroIds: ['222'],
        mySpellIds: [4, 32],
        recommendedSpellsLabel: '闪现 + 雪球',
        heroes: seed.heroes,
        clientEffective: { x: 0, y: 0, width: 1600, height: 900 },
        hudUiScale: 0.83,
        onManualSwap: vi.fn(),
        onStartSnipe: vi.fn(),
        onCancelSnipe: vi.fn(),
        onApplySpells: vi.fn(),
        onSyncItemSets: vi.fn()
      })
    )
    expect(matchedSpellHtml).toContain('已一致')
    expect(matchedSpellHtml).toContain('重同步')
  })

  it('anchors on the right upper-middle side with bottom safe margin clearing bottom-right icons and supports simulator preview', () => {
    const coords = computeChampSelectActionPanelCoords(
      { x: 0, y: 0, width: 1600, height: 900 },
      0.83
    )
    expect(coords.panelScale).toBeGreaterThanOrEqual(0.9)
    expect(coords.panelWidth).toBeGreaterThanOrEqual(320)
    expect(coords.left).toBeGreaterThan(1200)
    expect(coords.top + coords.maxHeight * coords.panelScale).toBeLessThanOrEqual(900 - 110)

    const previewHtml = renderToStaticMarkup(
      React.createElement(HudChampSelectActionPanel, {
        experimentalPrefs: DEFAULT_EXPERIMENTAL_CLIENT_WRITE,
        simulatorPreview: true,
        myHeroId: '54',
        benchHeroIds: ['10'],
        waitingBenchHeroIds: ['223'],
        teammateHeroIds: ['222'],
        heroes: seed.heroes,
        clientEffective: { x: 0, y: 0, width: 1600, height: 900 },
        hudUiScale: 0.83,
        onManualSwap: vi.fn(),
        onStartSnipe: vi.fn(),
        onCancelSnipe: vi.fn(),
        onApplySpells: vi.fn(),
        onSyncItemSets: vi.fn()
      })
    )
    expect(previewHtml).toContain('校准预览')
    expect(previewHtml).toContain('data-hud-exp-swap="10"')
  })
})
