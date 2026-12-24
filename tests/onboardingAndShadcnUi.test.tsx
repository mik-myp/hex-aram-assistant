import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { Checkbox } from '../src/renderer/src/components/ui/checkbox'
import { Input } from '../src/renderer/src/components/ui/input'
import { Kbd, KbdGroup } from '../src/renderer/src/components/ui/kbd'
import { Progress, ProgressLabel, ProgressValue } from '../src/renderer/src/components/ui/progress'
import { Textarea } from '../src/renderer/src/components/ui/textarea'
import {
  SETTINGS_TOUR_STEPS,
  SettingsSpotlightTour
} from '../src/renderer/src/features/onboarding/SettingsSpotlightTour'

describe('official shadcn/Base UI registry primitives and unified settings guide', () => {
  it('renders Input, Textarea, Checkbox, Progress, and Kbd with official shadcn data-slot attributes', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        'div',
        null,
        React.createElement(Input, { placeholder: '搜英雄', value: '拉克丝', readOnly: true }),
        React.createElement(Textarea, { value: '反馈内容', readOnly: true }),
        React.createElement(Checkbox, { checked: true, 'aria-label': '确认条款' }),
        React.createElement(
          Progress,
          { value: 66, 'aria-label': '引导进度' },
          React.createElement(ProgressLabel, null, '引导进度'),
          React.createElement(ProgressValue, null)
        ),
        React.createElement(
          KbdGroup,
          null,
          React.createElement(Kbd, null, 'Ctrl'),
          React.createElement(Kbd, null, 'K')
        )
      )
    )
    expect(html).toContain('data-slot="input"')
    expect(html).toContain('data-slot="textarea"')
    expect(html).toContain('data-slot="checkbox"')
    expect(html).toContain('role="checkbox"')
    expect(html).toContain('aria-checked="true"')
    expect(html).toContain('data-slot="progress"')
    expect(html).toContain('data-slot="progress-track"')
    expect(html).toContain('data-slot="progress-indicator"')
    expect(html).toContain('data-slot="kbd-group"')
    expect(html).toContain('data-slot="kbd"')
  })

  it('renders a single in-flow sticky settings guide covering all 16 real cards without overlap or blur', () => {
    expect(SETTINGS_TOUR_STEPS).toHaveLength(16)
    expect([...new Set(SETTINGS_TOUR_STEPS.map((s) => s.section))]).toEqual([
      'general',
      'hud',
      'hotkeys',
      'data',
      'experimental',
      'about'
    ])
    expect(new Set(SETTINGS_TOUR_STEPS.map((s) => s.cardId)).size).toBe(16)

    const firstRunHtml = renderToStaticMarkup(
      React.createElement(SettingsSpotlightTour, {
        open: true,
        isFirstRun: true,
        onSelectSection: vi.fn(),
        onClose: vi.fn()
      })
    )
    expect(firstRunHtml).toContain('sticky top-0')
    expect(firstRunHtml).toContain('max-h-[42vh]')
    expect(firstRunHtml).toContain('精简高度')
    expect(firstRunHtml).not.toContain('fixed right-6')
    expect(firstRunHtml).not.toContain('backdrop-blur')
    expect(firstRunHtml).not.toContain('bg-black/55')
    expect(firstRunHtml).toContain('1/16')
    expect(firstRunHtml).toContain('主界面字号与护眼清晰度')
    expect(firstRunHtml).toContain('跳过引导（用默认配置）')
    expect(firstRunHtml).toContain('data-slot="kbd"')

    const manualHtml = renderToStaticMarkup(
      React.createElement(SettingsSpotlightTour, {
        open: true,
        isFirstRun: false,
        onSelectSection: vi.fn(),
        onClose: vi.fn()
      })
    )
    expect(manualHtml).toContain('结束引导')
    expect(manualHtml).not.toContain('跳过引导（用默认配置）')

    const closedHtml = renderToStaticMarkup(
      React.createElement(SettingsSpotlightTour, {
        open: false,
        onSelectSection: vi.fn(),
        onClose: vi.fn()
      })
    )
    expect(closedHtml).toBe('')
  })
})
