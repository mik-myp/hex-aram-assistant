import React from 'react'
import { ScanEye } from 'lucide-react'
import type {
  HudDensityMode,
  OverlayOpacityMode,
  UserPreferences
} from '@shared/types'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { HudAppearancePreview } from '../components/HudAppearancePreview'

interface HudAppearanceSectionProps {
  prefs: UserPreferences
  onPatchPref: (patch: Partial<UserPreferences>) => Promise<boolean>
  onOpenSimPreview: (scene: 'off' | 'champ-select' | 'level-7-pick' | 'fountain-buy') => void
}

export const HudAppearanceSection: React.FC<HudAppearanceSectionProps> = ({
  prefs,
  onPatchPref,
  onOpenSimPreview
}) => {
  return (
    <>
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-base font-bold text-foreground">原位 HUD 外观与空间校准</h1>
          <p className="text-xs text-muted-foreground mt-0.5">
            自由定制局内透明覆盖层的缩放比例、背景通透度、信息密度与分阶段模块显隐。
          </p>
        </div>
      </div>

      <Card>
        <CardHeader>
          <div>
            <CardTitle>HUD 位置校准</CardTitle>
            <CardDescription>
              选择需要微调的场景，完成后退出校准即可。真实选人或对局中可直接使用标题栏的「开关原位 HUD」。
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Button variant="cyan" onClick={() => onOpenSimPreview('champ-select')}>
            <ScanEye data-icon="inline-start" />
            选人替补席贴标
          </Button>
          <Button variant="outline" onClick={() => onOpenSimPreview('level-7-pick')}>
            局内三选一贴标
          </Button>
          <Button variant="outline" onClick={() => onOpenSimPreview('fountain-buy')}>
            阵亡泉水出装
          </Button>
          <Button variant="ghost" onClick={() => onOpenSimPreview('off')}>
            退出校准
          </Button>
        </CardContent>
      </Card>

      <HudAppearancePreview prefs={prefs} />

      <Card>
        <CardHeader>
          <div>
            <CardTitle>尺寸缩放、背景通透度与信息密度</CardTitle>
            <CardDescription>
              针对 2K/4K 大屏或 14 寸笔记本精细调节字号比例与界面遮挡程度。
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-foreground">
                HUD 整体缩放比例（{Math.round(prefs.hudScale * 100)}%）
              </span>
              {prefs.hudScale !== 1 && (
                <Button variant="ghost" size="xs" onClick={() => onPatchPref({ hudScale: 1 })}>
                  恢复 100%
                </Button>
              )}
            </div>
            <Slider
              min={0.8}
              max={1.3}
              step={0.05}
              value={prefs.hudScale}
              onValueChange={(val) =>
                onPatchPref({ hudScale: Number((val as number).toFixed(2)) })
              }
            />
            <div className="flex justify-between text-2xs text-muted-foreground tabular-nums">
              <span>80% (紧凑小屏)</span>
              <span>100% (标准自适应)</span>
              <span>130% (高分屏大字)</span>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div>
              <div className="text-xs font-medium text-foreground">背景不透明度档位</div>
              <p className="text-2xs text-muted-foreground">
                觉得背景太挡视野可切为毛玻璃或极简纯字模式
              </p>
            </div>
            <ToggleGroup
              value={[prefs.overlayOpacity]}
              onValueChange={(vals) => {
                const next = vals[0] as OverlayOpacityMode | undefined
                if (next) onPatchPref({ overlayOpacity: next })
              }}
            >
              <ToggleGroupItem value="solid">实心暗金</ToggleGroupItem>
              <ToggleGroupItem value="glass">毛玻璃半透</ToggleGroupItem>
              <ToggleGroupItem value="clear">极简通透</ToggleGroupItem>
            </ToggleGroup>
          </div>

          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div>
              <div className="text-xs font-medium text-foreground">卡片信息精简度</div>
              <p className="text-2xs text-muted-foreground">
                精简推荐档展示首选/避坑标签、英雄相对胜率差与行动提示；详细档补充核心理由和路线预览
              </p>
            </div>
            <ToggleGroup
              value={[prefs.hudDensity]}
              onValueChange={(vals) => {
                const next = vals[0] as HudDensityMode | undefined
                if (next) onPatchPref({ hudDensity: next })
              }}
            >
              <ToggleGroupItem value="detailed">新手详尽解说</ToggleGroupItem>
              <ToggleGroupItem value="compact">精简推荐档</ToggleGroupItem>
            </ToggleGroup>
          </div>

          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div>
              <div className="text-xs font-medium text-foreground">局内三选一贴标位置</div>
              <p className="text-2xs text-muted-foreground">
                上下两档均严格避开卡片中央标题识屏区，杜绝自我遮挡
              </p>
            </div>
            <ToggleGroup
              value={[prefs.badgePosition]}
              onValueChange={(vals) => {
                const next = vals[0] as 'top' | 'bottom' | undefined
                if (next) onPatchPref({ badgePosition: next })
              }}
            >
              <ToggleGroupItem value="top">卡片正上方 (默认)</ToggleGroupItem>
              <ToggleGroupItem value="bottom">卡片正下方</ToggleGroupItem>
            </ToggleGroup>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div>
            <CardTitle>分阶段模块开关与坐标偏移微调</CardTitle>
            <CardDescription>
              按需开关各阶段提示条；默认自适应 16:9 / 16:10 / 21:9 全分辨率，仅在特殊窗口边框偏差时需微调。
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            <div className="p-3 rounded-lg bg-[#10192b] border border-border flex items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-foreground">对线团战自动隐藏 HUD（高刷满帧模式，推荐开启）</div>
                <p className="text-2xs text-muted-foreground">
                  存活战斗期间隐藏；选人、选卡、阵亡及复活后 7 秒泉水缓冲期间自动弹出，局内随时可按快捷键呼出，12 秒无交互后自动收起。
                </p>
              </div>
              <Switch checked={prefs.autoHideDuringCombat !== false}
                onCheckedChange={(checked) => onPatchPref({ autoHideDuringCombat: checked })} />
            </div>

            <div className="p-3 rounded-lg bg-[#10192b] border border-border flex items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-foreground">选人替补席头像贴标</div>
                <p className="text-2xs text-muted-foreground">10 槽替补英雄胜率与本命高亮</p>
              </div>
              <Switch
                checked={prefs.enableBenchBadges}
                onCheckedChange={(checked) => onPatchPref({ enableBenchBadges: checked })}
              />
            </div>

            <div className="p-3 rounded-lg bg-[#10192b] border border-border flex items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-foreground">局内三选一海克斯贴标</div>
                <p className="text-2xs text-muted-foreground">3/7/11/15 级原位首选与避坑</p>
              </div>
              <Switch
                checked={prefs.enableThreePickBadges}
                onCheckedChange={(checked) => onPatchPref({ enableThreePickBadges: checked })}
              />
            </div>

            <div className="p-3 rounded-lg bg-[#10192b] border border-border flex items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-foreground">阵亡泉水动态出装路线</div>
                <p className="text-2xs text-muted-foreground">阵亡逛商店自动展开针对装与复制</p>
              </div>
              <Switch
                checked={prefs.enableFountainStrip}
                onCheckedChange={(checked) => onPatchPref({ enableFountainStrip: checked })}
              />
            </div>

            <div className="p-3 rounded-lg bg-[#10192b] border border-border flex items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-foreground">切出游戏 (Alt+Tab) 自动隐藏</div>
                <p className="text-2xs text-muted-foreground">看桌面/浏览器时不遮挡视线</p>
              </div>
              <Switch
                checked={prefs.autoHideWhenUnfocused}
                onCheckedChange={(checked) => onPatchPref({ autoHideWhenUnfocused: checked })}
              />
            </div>
          </div>

          <Separator />

          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-foreground">
                原位坐标偏移微调（横向 {prefs.hudOffsetX >= 0 ? `+${prefs.hudOffsetX}` : prefs.hudOffsetX}% ·
                纵向 {prefs.hudOffsetY >= 0 ? `+${prefs.hudOffsetY}` : prefs.hudOffsetY}%）
              </span>
              {(prefs.hudOffsetX !== 0 || prefs.hudOffsetY !== 0) && (
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() => onPatchPref({ hudOffsetX: 0, hudOffsetY: 0 })}
                >
                  重置归零
                </Button>
              )}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="flex items-center gap-3">
                <span className="text-xs text-muted-foreground shrink-0 w-14">横向 X</span>
                <Slider
                  min={-8}
                  max={8}
                  step={0.5}
                  value={prefs.hudOffsetX}
                  onValueChange={(v) => onPatchPref({ hudOffsetX: v as number })}
                />
              </div>
              <div className="flex items-center gap-3">
                <span className="text-xs text-muted-foreground shrink-0 w-14">纵向 Y</span>
                <Slider
                  min={-8}
                  max={8}
                  step={0.5}
                  value={prefs.hudOffsetY}
                  onValueChange={(v) => onPatchPref({ hudOffsetY: v as number })}
                />
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
    </>
  )
}
