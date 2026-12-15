import React from 'react'
import { DEFAULT_APP_SETTINGS } from '@shared/configSchema'
import type {
  AppSettings,
  ShortcutStatusMap,
  UserPreferences
} from '@shared/types'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import { HotkeyRecorderRow } from '../components/HotkeyRecorderRow'

interface HotkeysOcrSectionProps {
  settings: AppSettings
  prefs: UserPreferences
  shortcutStatus: ShortcutStatusMap | null
  onPatchSettings: (patch: Partial<AppSettings>) => Promise<void>
  onPatchPref: (patch: Partial<UserPreferences>) => Promise<boolean>
}

export const HotkeysOcrSection: React.FC<HotkeysOcrSectionProps> = ({
  settings,
  prefs,
  shortcutStatus,
  onPatchSettings,
  onPatchPref
}) => {
  return (
    <>
      <div>
        <h1 className="text-base font-bold text-foreground">自动识屏与快捷键录制</h1>
        <p className="text-xs text-muted-foreground mt-0.5">
          点击键位框修改绑定，× 删除并停用，回转箭头恢复该项默认值；全局键会检测系统占用。
        </p>
      </div>

      <Card>
        <CardHeader>
          <div>
            <CardTitle>快捷键绑定（支持按键直录与冲突检测）</CardTitle>
            <CardDescription>
              录制时请按下包含 Ctrl / Alt / Shift / Cmd（Win）的组合键或 F1~F24 功能键，按 Esc 取消录制。
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-2.5">
          <HotkeyRecorderRow
            label="显示 / 隐藏原位 HUD"
            description="对局中随时一键开关覆盖层（默认 Alt+H）"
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

      <Card>
        <CardHeader>
          <div>
            <CardTitle>自动识屏</CardTitle>
            <CardDescription>
              识屏进程在空闲后自动释放，下次识屏时按需启动；实际资源占用取决于引擎与设备。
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
                自动识别选卡与重随，卡片关闭后自动恢复出装参考，无需确认或补录
              </p>
            </div>
            <Switch
              checked={prefs.autoOcrOnMilestone}
              onCheckedChange={(checked) => onPatchPref({ autoOcrOnMilestone: checked })}
            />
          </div>

        </CardContent>
      </Card>
    </>
  )
}
