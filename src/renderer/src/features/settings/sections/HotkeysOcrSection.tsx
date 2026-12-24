import React from 'react'
import { CheckCircle2 } from 'lucide-react'
import { DEFAULT_APP_SETTINGS } from '@shared/configSchema'
import type {
  AppSettings,
  DiagnosticSummary,
  ShortcutStatusMap,
  UserPreferences
} from '@shared/types'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import { HotkeyRecorderRow } from '../components/HotkeyRecorderRow'

interface HotkeysOcrSectionProps {
  settings: AppSettings
  prefs: UserPreferences
  diag?: DiagnosticSummary | null
  shortcutStatus: ShortcutStatusMap | null
  onPatchSettings: (patch: Partial<AppSettings>) => Promise<void>
  onPatchPref: (patch: Partial<UserPreferences>) => Promise<boolean>
}

export const HotkeysOcrSection: React.FC<HotkeysOcrSectionProps> = ({
  settings,
  prefs,
  diag,
  shortcutStatus,
  onPatchSettings,
  onPatchPref
}) => {
  return (
    <>
      <div>
        <h1 className="text-base font-bold text-foreground">快捷键与自动识屏</h1>
        <p className="text-xs text-muted-foreground mt-0.5">
          点击键位框修改绑定，×
          删除并停用，回转箭头恢复该项默认值；全局键会自动检测系统占用并附带前台只读兜底。
        </p>
      </div>

      <Card data-tour-card="hotkeys-bindings">
        <CardHeader>
          <div>
            <CardTitle>快捷键绑定（支持按键直录与冲突检测）</CardTitle>
            <CardDescription>
              录制时请按下包含 Ctrl / Alt / Shift / Cmd（Win）的组合键或 F1~F24 功能键，按 Esc
              取消录制。
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-2.5">
          <HotkeyRecorderRow
            label="显示 / 隐藏原位 HUD"
            description="对局中随时一键开关覆盖层（默认 Alt+H，团战呼出 12 秒并支持悬停续期）"
            value={settings.shortcutOverlay}
            defaultValue={DEFAULT_APP_SETTINGS.shortcutOverlay}
            status={shortcutStatus?.overlay}
            onCommit={(accel) => onPatchSettings({ shortcutOverlay: accel })}
          />

          <HotkeyRecorderRow
            label="手动重识海克斯卡片"
            description="若自动识屏因特效遮挡漏扫，按一下立即重新识屏（默认 Alt+S）"
            value={settings.shortcutOcr}
            defaultValue={DEFAULT_APP_SETTINGS.shortcutOcr}
            status={shortcutStatus?.ocr}
            onCommit={(accel) => onPatchSettings({ shortcutOcr: accel })}
          />
          <HotkeyRecorderRow
            label="主窗口命令搜索"
            description="仅在主窗口生效，不占用游戏快捷键（默认 Ctrl / Cmd+K）"
            value={settings.shortcutCommand}
            defaultValue={DEFAULT_APP_SETTINGS.shortcutCommand}
            status={shortcutStatus?.command}
            onCommit={(accel) => onPatchSettings({ shortcutCommand: accel })}
          />
        </CardContent>
      </Card>

      <Card id="settings-hotkeys-ocr" data-tour-card="hotkeys-ocr" tabIndex={-1}>
        <CardHeader>
          <div>
            <CardTitle>自动识屏与当前识卡通道</CardTitle>
            <CardDescription>
              识屏进程在空闲后自动释放，下次选卡按需唤醒；Windows 端默认优先使用原生 WinRT +
              离线图标指纹，不可用时自动切入 Tesseract 兜底。
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-xs font-semibold text-foreground">
                3 / 7 / 11 / 15 级选卡窗口自动识屏 + 骰子刷新实时重扫
              </div>
              <p className="text-2xs text-muted-foreground mt-0.5">
                自动识别选卡与重随，卡片关闭后自动恢复出装参考，后台静默追踪无需手动确认
              </p>
            </div>
            <Switch
              checked={prefs.autoOcrOnMilestone}
              onCheckedChange={(checked) => onPatchPref({ autoOcrOnMilestone: checked })}
            />
          </div>

          {diag && (
            <div className="rounded-lg border border-white/[0.08] bg-[#0d1627] p-3.5 flex items-start gap-2.5 text-xs">
              <CheckCircle2 className="size-4 text-emerald-400 shrink-0 mt-0.5" />
              <div className="space-y-1 min-w-0">
                <div className="font-semibold text-foreground">当前识屏通道运行状态</div>
                <p className="text-2xs text-muted-foreground leading-relaxed">
                  {diag.ocrEngineSummary}
                </p>
                {diag.ocrTelemetry && (
                  <p className="text-2xs text-muted-foreground tabular-nums">
                    本会话统计：图标直出 {diag.ocrTelemetry.iconFastHit} · 图标融合补全{' '}
                    {diag.ocrTelemetry.iconFusionHit} · WinRT 命中 {diag.ocrTelemetry.winrtHits} ·
                    Tesseract 命中 / 触发 {diag.ocrTelemetry.tesseractHits} /{' '}
                    {diag.ocrTelemetry.tesseractTriggers}
                  </p>
                )}
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </>
  )
}
