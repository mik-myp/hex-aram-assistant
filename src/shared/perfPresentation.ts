import type { PerfTelemetrySnapshot } from './perfTypes'

export function buildPerformancePresentation(snapshot: PerfTelemetrySnapshot | undefined) {
  if (!snapshot || snapshot.elapsedSeconds <= 0) {
    return {
      session: '尚无对局性能样本',
      displays: '',
      metrics: [],
      notices: [],
      limitation: '进入一次真实对局后再查看；未采样不能视作零开销。'
    }
  }
  const modeLabels = { 'compact-bar': '顶部紧凑窗口', 'full-canvas': '全幅画布', hidden: '已隐藏' }
  const duration = `${Math.floor(snapshot.elapsedSeconds / 60)} 分 ${Math.floor(snapshot.elapsedSeconds % 60)} 秒`
  const sampleMs = (count: number, average: number, p95?: number): string =>
    count > 0 ? `平均 ${average} ms${p95 === undefined ? '' : ` / P95 ${p95} ms`}` : '暂无耗时样本'
  const notices: string[] = []
  if (snapshot.exclusiveFullscreenSuspected)
    notices.push('疑似独占全屏或黑屏，请先检查游戏无边框设置。')
  if (snapshot.desktopFallbackCount > 0)
    notices.push(`曾使用桌面回退抓屏 ${snapshot.desktopFallbackCount} 次，可结合黑帧记录排查。`)
  if (snapshot.autoHideDuringCombat === false && snapshot.modeSeconds['compact-bar'] > 60) {
    notices.push('当前未开启「对线团战自动隐藏 HUD」，如遇高刷掉帧可在 HUD 外观设置中开启。')
  }
  return {
    session: `${snapshot.active ? '当前对局' : '最近一次对局'} · 采样 ${duration}`,
    displays: snapshot.displays
      .map(
        (display) =>
          `${display.width}×${display.height} / ${display.scalePercent}% / ${display.displayFrequency || '未知'} Hz`
      )
      .join('；'),
    metrics: [
      {
        label: 'HUD 窗口',
        value: modeLabels[snapshot.hudWindowMode],
        detail: `${snapshot.hudBounds.width}×${snapshot.hudBounds.height} · 紧凑 ${snapshot.modeSeconds['compact-bar']} 秒 / 全幅 ${snapshot.modeSeconds['full-canvas']} 秒 / 隐藏 ${snapshot.modeSeconds.hidden} 秒`
      },
      {
        label: '局部抓屏',
        value: sampleMs(snapshot.gdiCaptureCount, snapshot.gdiAvgMs, snapshot.gdiP95Ms),
        detail: `${snapshot.gdiCaptureCount} 次 · 黑帧 ${snapshot.gdiBlackFrameCount} 次 · 桌面回退 ${snapshot.desktopFallbackCount} 次`
      },
      {
        label: '文字识别',
        value: sampleMs(snapshot.winrtOcrCount, snapshot.winrtAvgMs, snapshot.winrtP95Ms),
        detail: `WinRT ${snapshot.winrtOcrCount} 次 · Tesseract ${snapshot.tesseractOcrCount} 次 · 图标短路 ${snapshot.iconShortCircuitCount} 次`
      },
      {
        label: '本地接口轮询',
        value: sampleMs(snapshot.livePollCount, snapshot.livePollAvgMs),
        detail: `${snapshot.livePollCount} 次 · 模式锁存跳过 ${snapshot.lcuModeSkippedByLatchCount} 次`
      },
      {
        label: 'HUD 广播与置顶',
        value: `发送 ${snapshot.hudBroadcastSentCount} / 抑制 ${snapshot.hudBroadcastSuppressedCount} 次`,
        detail: `置顶 ${snapshot.topmostRaiseCount} 次 · 尺寸变更 ${snapshot.hudBoundsResizeCount} 次`
      },
      {
        label: '主进程事件循环延迟',
        value: `P95 ${snapshot.eventLoopLagP95Ms} ms`,
        detail: `P50 ${snapshot.eventLoopLagP50Ms} ms · 最大 ${snapshot.eventLoopLagMaxMs} ms（含 Windows 15.6/31.2ms 计时粒度基线）`
      }
    ],
    notices,
    limitation:
      'P95 表示约 95% 的已采样耗时不超过该值；Windows 默认 15.6ms 计时粒度下 P50≈31.2ms 属正常基线。这里是助手内部耗时，不是游戏 FPS，也不能单凭它判断游戏是否掉帧。'
  }
}
