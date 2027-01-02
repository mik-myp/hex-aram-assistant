import React from 'react'
import type { HudDensityMode, OverlayOpacityMode, UserPreferences } from '@shared/types'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { HudAppearancePreview } from '../components/HudAppearancePreview'

interface HudAppearanceSectionProps {
  prefs: UserPreferences
  onPatchPref: (patch: Partial<UserPreferences>) => Promise<boolean>
}

export const HudAppearanceSection: React.FC<HudAppearanceSectionProps> = ({
  prefs,
  onPatchPref
}) => {
  return (
    <>
      <div>
        <h1 className="text-base font-bold text-foreground">原位 HUD 外观、显隐与偏移微调</h1>
        <p className="text-xs text-muted-foreground mt-0.5">
          实时预览覆盖层样式，集中管理团战自动隐藏节奏、各阶段模块开关与坐标微调；场景交互校准请使用主窗口右上角「位置校准」。
        </p>
      </div>

      {/* 1. Live WYSIWYG Preview */}
      <HudAppearancePreview prefs={prefs} />

      {/* 2. Appearance & Information Density */}
      <Card data-tour-card="hud-appearance">
        <CardHeader>
          <div>
            <CardTitle>外观比例、通透度与卡片布局</CardTitle>
            <CardDescription>
              针对 2K/4K 大屏或笔记本屏幕调节缩放、背景透光程度、信息精简度与贴标方位。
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
              onValueChange={(val) => onPatchPref({ hudScale: Number((val as number).toFixed(2)) })}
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
                极简无扰档仅保留首选/胜率差与单条核心结论；精简档补充行动提示；详细档附带路线与原因
              </p>
            </div>
            <ToggleGroup
              value={[prefs.hudDensity]}
              onValueChange={(vals) => {
                const next = vals[0] as HudDensityMode | undefined
                if (next) onPatchPref({ hudDensity: next })
              }}
            >
              <ToggleGroupItem value="minimal">极简无扰档</ToggleGroupItem>
              <ToggleGroupItem value="compact">精简推荐档</ToggleGroupItem>
              <ToggleGroupItem value="detailed">新手详尽解说</ToggleGroupItem>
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

      {/* 3. Visibility Rhythm & Phase Modules */}
      <Card data-tour-card="hud-visibility">
        <CardHeader>
          <div>
            <CardTitle>自动显隐节奏与分阶段模块</CardTitle>
            <CardDescription>
              保持团战满帧无遮挡，并按个人习惯独立开关选人、三选一与泉水出装模块。
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            <div className="p-3 rounded-lg bg-[#0d1627] border border-primary/22 flex items-center justify-between gap-3 md:col-span-2">
              <div>
                <div className="text-xs font-semibold text-foreground">
                  对线团战自动隐藏 HUD（高刷满帧模式，推荐开启）
                </div>
                <p className="text-2xs text-muted-foreground mt-0.5">
                  存活战斗期间隐藏；选人、选卡、阵亡及复活后 7
                  秒泉水缓冲期间自动弹出，海克斯与六神装全部完成后不再自动弹出；局内随时可按快捷键呼出，12
                  秒无交互后自动收起。
                </p>
              </div>
              <Switch
                checked={prefs.autoHideDuringCombat !== false}
                onCheckedChange={(checked) => onPatchPref({ autoHideDuringCombat: checked })}
              />
            </div>

            <div className="p-3 rounded-lg bg-[#0d1627] border border-white/[0.08] flex items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-foreground">
                  切出游戏 (Alt+Tab) 自动隐藏
                </div>
                <p className="text-2xs text-muted-foreground mt-0.5">看桌面/浏览器时不遮挡视线</p>
              </div>
              <Switch
                checked={prefs.autoHideWhenUnfocused}
                onCheckedChange={(checked) => onPatchPref({ autoHideWhenUnfocused: checked })}
              />
            </div>

            <div className="p-3 rounded-lg bg-[#0d1627] border border-white/[0.08] flex items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-foreground">截图与录屏中隐藏浮窗</div>
                <p className="text-2xs text-muted-foreground mt-0.5">
                  开启后 OBS 录屏与系统截屏不会拍到局内浮窗，同时避免 OCR 自遮挡
                </p>
              </div>
              <Switch
                checked={prefs.hideHudFromCapture === true}
                onCheckedChange={(checked) => onPatchPref({ hideHudFromCapture: checked })}
              />
            </div>

            <div className="p-3 rounded-lg bg-[#0d1627] border border-white/[0.08] flex items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-foreground">选人替补席头像贴标</div>
                <p className="text-2xs text-muted-foreground mt-0.5">
                  10 槽替补英雄胜率、悬停预览与本命高亮
                </p>
              </div>
              <Switch
                checked={prefs.enableBenchBadges}
                onCheckedChange={(checked) => onPatchPref({ enableBenchBadges: checked })}
              />
            </div>

            <div className="p-3 rounded-lg bg-[#0d1627] border border-white/[0.08] flex items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-foreground">局内三选一海克斯贴标</div>
                <p className="text-2xs text-muted-foreground mt-0.5">
                  3/7/11/15 级原位胜率差、首选与避坑
                </p>
              </div>
              <Switch
                checked={prefs.enableThreePickBadges}
                onCheckedChange={(checked) => onPatchPref({ enableThreePickBadges: checked })}
              />
            </div>

            <div className="p-3 rounded-lg bg-[#0d1627] border border-white/[0.08] flex items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-foreground">阵亡泉水动态出装路线</div>
                <p className="text-2xs text-muted-foreground mt-0.5">
                  阵亡逛商店自动展开下件大件与敌方针对建议
                </p>
              </div>
              <Switch
                checked={prefs.enableFountainStrip}
                onCheckedChange={(checked) => onPatchPref({ enableFountainStrip: checked })}
              />
            </div>
          </div>
        </CardContent>
      </Card>

      {/* 4. Coordinate Offset Fine-Tuning */}
      <Card data-tour-card="hud-offset">
        <CardHeader>
          <div>
            <CardTitle>原位坐标偏移微调</CardTitle>
            <CardDescription>
              默认自适应 16:9 / 16:10 / 21:9
              全分辨率；如需对照游戏画面微调，请点击主窗口右上角「位置校准」，真实选人或对局中可直接使用标题栏的「开关原位
              HUD」。
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-foreground">
                原位坐标偏移微调（横向{' '}
                {prefs.hudOffsetX >= 0 ? `+${prefs.hudOffsetX}` : prefs.hudOffsetX}% · 纵向{' '}
                {prefs.hudOffsetY >= 0 ? `+${prefs.hudOffsetY}` : prefs.hudOffsetY}%）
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

          <div className="flex items-center justify-between gap-3 border-t border-white/[0.06] pt-3">
            <div>
              <div className="text-xs font-medium text-foreground">浮窗拖拽位置记忆</div>
              <p className="text-2xs text-muted-foreground">
                按住顶部浮窗、开局选卡对比、选人速览卡或右侧操作面板左侧手柄（⋮⋮）即可拖动并自动记住位置，双击手柄可一键回正
              </p>
            </div>
            {(prefs.hudLiveTopBarPos ||
              prefs.hudChampTopBarPos ||
              prefs.hudChampBriefPos ||
              prefs.hudChampSubsetPos ||
              prefs.hudChampActionPanelPos) && (
              <Button
                variant="outline"
                size="xs"
                onClick={() =>
                  onPatchPref({
                    hudLiveTopBarPos: null,
                    hudChampTopBarPos: null,
                    hudChampBriefPos: null,
                    hudChampSubsetPos: null,
                    hudChampActionPanelPos: null
                  })
                }
              >
                重置浮窗位置
              </Button>
            )}
          </div>
        </CardContent>
      </Card>
    </>
  )
}
