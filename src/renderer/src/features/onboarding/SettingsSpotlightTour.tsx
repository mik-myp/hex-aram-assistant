import React, { useEffect, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Compass,
  X
} from 'lucide-react'
import type { SettingsSectionId } from '@shared/types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Kbd, KbdGroup } from '@/components/ui/kbd'
import { Progress } from '@/components/ui/progress'

export interface SettingsTourStep {
  section: SettingsSectionId
  sectionLabel: string
  cardId: string
  title: string
  badge: string
  badgeVariant: 'default' | 'cyan' | 'amber' | 'outline' | 'destructive'
  whatItDoes: readonly string[]
  recommendation: string
}

export const SETTINGS_TOUR_STEPS: readonly SettingsTourStep[] = [
  {
    section: 'general',
    sectionLabel: '常规',
    cardId: 'general-font',
    title: '主界面字号与护眼清晰度',
    badge: '常规 1/3',
    badgeVariant: 'default',
    whatItDoes: [
      '调整左侧英雄梯队、海克斯百科和设置中心整体的文字大小，不影响局内原位 HUD 缩放。',
      '所有核心项已预配推荐默认值：你可以直接边看边改，也可以随时跳过直接开玩。'
    ],
    recommendation: '默认「舒适护眼」适合多数屏幕；2K/4K 可选「大字清晰」，小屏可选「标准紧凑」。'
  },
  {
    section: 'general',
    sectionLabel: '常规',
    cardId: 'general-memory',
    title: '后台托盘休眠与开机静默',
    badge: '常规 2/3',
    badgeVariant: 'default',
    whatItDoes: [
      '「关闭缩到托盘」与「对局自动休眠主窗口」会在进游戏后释放主界面内存（~60MB），只留轻量 HUD 陪你打团。',
      '「开机静默启动」开机不弹窗，开 LOL 后自动接管。'
    ],
    recommendation: '单屏玩家保持默认开启最省内存；双屏想在副屏常驻看攻略可关闭「对局自动休眠」。'
  },
  {
    section: 'general',
    sectionLabel: '常规',
    cardId: 'general-backup',
    title: '配置备份迁移与一键还原',
    badge: '常规 3/3',
    badgeVariant: 'outline',
    whatItDoes: [
      '把收藏本命英雄、HUD 习惯和快捷键导出为 JSON 备份，换电脑或重装一键导入。',
      '安全保护：导入历史配置时，实验性写入开关会自动归零。'
    ],
    recommendation: '如果把快捷键或位置调乱了，点「恢复默认设置」即可一键回到推荐默认值。'
  },
  {
    section: 'hud',
    sectionLabel: 'HUD',
    cardId: 'hud-appearance',
    title: 'HUD 缩放、通透度与贴标布局',
    badge: 'HUD 1/3',
    badgeVariant: 'cyan',
    whatItDoes: [
      '可调贴标缩放（80%–130%）、底色通透度、卡片上方/下方贴标位置与信息密度。',
      '前置要求：请确保英雄联盟游戏内「视频 → 窗口模式」设为「无边框」，原位 HUD 才能贴在游戏画面上。'
    ],
    recommendation: '默认「实心深底 + 卡片上方 + 100% 缩放」在雪地特效上最清晰，无需改动即可开玩。'
  },
  {
    section: 'hud',
    sectionLabel: 'HUD',
    cardId: 'hud-visibility',
    title: '战斗自动隐藏与分阶段模块开关',
    badge: 'HUD 2/3',
    badgeVariant: 'cyan',
    whatItDoes: [
      '「战斗自动隐藏」仅在三选一选卡、阵亡读秒与复活 7 秒宽限期内显示，打团彻底隐身不挡视野。',
      '下方可分别开关「选人替补贴标」「局内海克斯贴标」「泉水动态出装」三大模块。'
    ],
    recommendation: '强烈建议保持默认的「战斗自动隐藏」与「切出游戏自动隐藏」开启，高刷屏零遮挡。'
  },
  {
    section: 'hud',
    sectionLabel: 'HUD',
    cardId: 'hud-offset',
    title: '原位坐标偏移微调（免手算像素）',
    badge: 'HUD 3/3',
    badgeVariant: 'outline',
    whatItDoes: [
      '仅针对少数带鱼屏 / 特殊缩放导致三选一贴标轻微软偏移的情况做微调补偿。',
      '日常直接点顶栏「位置校准」在预览画面里拖动即可（双击可一键回正）。'
    ],
    recommendation: '常规 16:9 / 4:3 显示器保持默认 X=0、Y=0 即可，不用手动调整。'
  },
  {
    section: 'hotkeys',
    sectionLabel: '热键',
    cardId: 'hotkeys-bindings',
    title: '三大快捷键录制与冲突检测',
    badge: '热键 1/2',
    badgeVariant: 'cyan',
    whatItDoes: [
      '点击任意热键框直接按组合键录制，并自动检测是否与系统或其他软件冲突。',
      '打团想临时瞄一眼出装可按「开关 HUD」；漏识或重随未刷新可按「手动补扫」。'
    ],
    recommendation: '如果看到红色「热键冲突」徽章，点进去换一组不冲突的组合键（如 Alt+Q / F8）。'
  },
  {
    section: 'hotkeys',
    sectionLabel: '热键',
    cardId: 'hotkeys-ocr',
    title: '自动识屏与免配置识卡通道',
    badge: '热键 2/2',
    badgeVariant: 'cyan',
    whatItDoes: [
      '「自动识屏」默认开启，3/7/11/15 级弹选卡与重随都会全自动触发，无需手动按键。',
      '底层已固定最优识别链路：GDI 抓屏 + 图标指纹 + Windows 原生 WinRT 常驻管道（耗时约 15ms），缺失组件时自动切入 Tesseract 兜底。'
    ],
    recommendation: '保持默认开启「自动识屏」即可，识卡引擎全程自动最优调度，无需手动切换。'
  },
  {
    section: 'data',
    sectionLabel: '数据',
    cardId: 'data-sync',
    title: '攻略数据热更新与本地缓存',
    badge: '数据 1/2',
    badgeVariant: 'default',
    whatItDoes: [
      '内置全服与前 5% 高分段胜率数据，优先从国内镜像静默热同步，并支持新海克斯词典自愈。',
      '大版本刚更新时可点「立即同步」拉取最新补丁胜率，无需等待客户端发版。'
    ],
    recommendation: '默认已开启「启动自动同步」，日常完全免维护。'
  },
  {
    section: 'data',
    sectionLabel: '数据',
    cardId: 'data-cn-stats',
    title: '国服众包统计与隐私边界',
    badge: '数据 2/2',
    badgeVariant: 'default',
    whatItDoes: [
      '对局结束后异步上传脱敏胜率样本（英雄、海克斯、出装、胜负），持续校准国服推荐准确度。',
      '绝不采集账号名、好友或聊天记录，对局进行中绝不发网络请求。'
    ],
    recommendation: '保持默认开启即可反哺社区数据；介意上传也可随时关闭或一键清除本地记录。'
  },
  {
    section: 'experimental',
    sectionLabel: '实验性',
    cardId: 'exp-gate',
    title: '实验性交互 · 风控总闸（默认关闭）',
    badge: '安全边界',
    badgeVariant: 'amber',
    whatItDoes: [
      '本页功能会向本机 LOL 客户端（LCU）发送写入请求，默认 100% 关闭以保障纯只读安全。',
      '需手动勾选知情确认后才可解锁下方分级开关，随时可一键切回纯只读。'
    ],
    recommendation: '只想要零风险只读推荐的玩家保持默认关闭即可；需要便利功能再往下逐级评估。'
  },
  {
    section: 'experimental',
    sectionLabel: '实验性',
    cardId: 'exp-l1',
    title: 'L1 备战便利（低风险 · 技能与商店多流派）',
    badge: '实验性 L1',
    badgeVariant: 'cyan',
    whatItDoes: [
      '「推荐召唤师技能同步」按你的 D/F 闪现习惯一键配齐，也可开启切英雄自动设置推荐技能。',
      '「游戏内商店出装方案」自动写入多套流派方案，支持自选「HexBuddy 装备在前」或「WeGame 装备在前」，安全共存。'
    ],
    recommendation: '若开启实验性功能，L1 最实用且风险最低，可按需勾选「切英雄自动更新」。'
  },
  {
    section: 'experimental',
    sectionLabel: '实验性',
    cardId: 'exp-l2',
    title: 'L2 对局流程辅助（中低风险 · 减少机械点击）',
    badge: '实验性 L2',
    badgeVariant: 'amber',
    whatItDoes: [
      '包含「延迟自动接受」「结算跳过赞誉」「结算延迟自动回房」3 个独立开关。',
      '倒计时期间均提供「本次跳过 / 留在结算页」按钮，随时可打断。'
    ],
    recommendation: '连打多局时很省心；延迟建议保持 2–3 秒，方便临时取消匹配或查看结算战绩。'
  },
  {
    section: 'experimental',
    sectionLabel: '实验性',
    cardId: 'exp-l3',
    title: 'L3 选人右侧 HUD 替补席交互（高～极高风险）',
    badge: '实验性 L3',
    badgeVariant: 'destructive',
    whatItDoes: [
      '选人时在客户端右侧提供手动 CD 内直换，或选定单目标英雄后一次性盯防自动抢。',
      '需单独二次确认风险；绝不代点开局 2/3 选 1 卡片，抢到或超时即自动结束。'
    ],
    recommendation: '高风险项请谨慎评估；不用时可随时点「撤销授权」单独锁回。'
  },
  {
    section: 'about',
    sectionLabel: '诊断',
    cardId: 'about-health',
    title: '运行环境健康度自检与版本更新',
    badge: '排障 1/2',
    badgeVariant: 'outline',
    whatItDoes: [
      '集中显示客户端连接、管理员权限是否一致、是否疑似独占全屏、识屏通道和内存水位。',
      '下方支持一键检查更新，也可在更新渠道里自由切换「正式稳定版」或「Beta 测试版」。'
    ],
    recommendation: '遇到 HUD 不显示或抓屏异常时，优先来这里查看哪一项亮黄/亮红。'
  },
  {
    section: 'about',
    sectionLabel: '诊断',
    cardId: 'about-feedback',
    title: '自动脱敏诊断上报与手动反馈',
    badge: '排障 2/2',
    badgeVariant: 'outline',
    whatItDoes: [
      '默认开启「自动公开报告严重故障」（可随时关闭），遇到崩溃或严重异常会自动脱敏上报帮助快速修复。',
      '偶发漏识某个海克斯（忘了名字也没关系）或 HUD 错位时，也可预览脱敏内容后手动提交公开反馈。'
    ],
    recommendation: '保持自动诊断默认开启有助于第一时间定位闪退/漏识，介意公开上报也可随时关闭。'
  }
]

const SECTION_TABS: ReadonlyArray<{ id: SettingsSectionId; label: string }> = [
  { id: 'general', label: '常规' },
  { id: 'hud', label: 'HUD' },
  { id: 'hotkeys', label: '热键' },
  { id: 'data', label: '数据' },
  { id: 'experimental', label: '实验性' },
  { id: 'about', label: '诊断' }
]

export interface SettingsSpotlightTourProps {
  open: boolean
  isFirstRun?: boolean
  onSelectSection: (section: SettingsSectionId) => void
  onClose: () => void
}

export const SettingsSpotlightTour: React.FC<SettingsSpotlightTourProps> = ({
  open,
  isFirstRun = false,
  onSelectSection,
  onClose
}) => {
  const [stepIndex, setStepIndex] = useState(0)
  const [collapsed, setCollapsed] = useState(false)
  const currentStep = SETTINGS_TOUR_STEPS[stepIndex] ?? SETTINGS_TOUR_STEPS[0]

  useEffect(() => {
    if (!open) {
      setStepIndex(0)
      setCollapsed(false)
      return
    }
    onSelectSection(currentStep.section)
  }, [open, currentStep.section, onSelectSection])

  // Directly highlight the real setting card without dimming, blurring, or covering any controls.
  useEffect(() => {
    if (!open || typeof document === 'undefined' || typeof document.querySelector !== 'function') {
      return
    }
    let activeCard: Element | null = null
    let activeNav: Element | null = null
    const applyHighlight = (): void => {
      activeCard = document.querySelector(`[data-tour-card="${currentStep.cardId}"]`)
      activeNav = document.querySelector(`[data-settings-nav="${currentStep.section}"]`)
      activeCard?.setAttribute('data-tour-active', 'true')
      activeNav?.setAttribute('data-tour-active', 'true')
      if (activeCard && typeof activeCard.scrollIntoView === 'function') {
        activeCard.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }
    }
    const timer = setTimeout(applyHighlight, 40)
    return () => {
      clearTimeout(timer)
      activeCard?.removeAttribute('data-tour-active')
      activeNav?.removeAttribute('data-tour-active')
    }
  }, [open, currentStep.cardId, currentStep.section])

  useEffect(() => {
    if (!open || typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
      return
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.getAttribute('data-shortcut-recording') === 'true')
      ) {
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      } else if (event.key === 'ArrowRight') {
        event.preventDefault()
        if (stepIndex >= SETTINGS_TOUR_STEPS.length - 1) onClose()
        else setStepIndex((prev) => prev + 1)
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault()
        setStepIndex((prev) => Math.max(0, prev - 1))
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, stepIndex, onClose])

  if (!open) return null

  const total = SETTINGS_TOUR_STEPS.length
  const progressValue = Math.round(((stepIndex + 1) / total) * 100)

  const jumpToSection = (section: SettingsSectionId): void => {
    const idx = SETTINGS_TOUR_STEPS.findIndex((s) => s.section === section)
    if (idx !== -1) setStepIndex(idx)
  }

  return (
    <aside
      role="region"
      aria-label={`设置引导：${currentStep.title}`}
      className="sticky top-0 z-20 max-h-[42vh] overflow-y-auto overscroll-contain border-b border-accent/45 bg-[#091324]/98 px-4 py-2.5 md:px-6 md:py-3 shadow-[0_10px_28px_rgba(0,0,0,0.45)]"
    >
      <div className="flex flex-col gap-2">
        {/* Top Row: Step info + Section Quick-Jump + Collapse/Close */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Compass className="size-4 text-accent shrink-0" />
            <span className="text-xs font-semibold text-foreground truncate">
              {currentStep.title}
            </span>
            <Badge variant={currentStep.badgeVariant}>{currentStep.badge}</Badge>
            <span className="text-[11px] font-mono text-muted-foreground tabular-nums shrink-0">
              {stepIndex + 1}/{total}
            </span>
          </div>

          <div className="flex items-center gap-1 flex-wrap">
            {SECTION_TABS.map((tab) => (
              <Button
                key={tab.id}
                type="button"
                size="xs"
                variant={tab.id === currentStep.section ? 'cyan' : 'ghost'}
                onClick={() => jumpToSection(tab.id)}
                className="h-6 px-2 text-[11px]"
              >
                {tab.label}
              </Button>
            ))}
            <Button
              type="button"
              variant="ghost"
              size="xs"
              aria-expanded={!collapsed}
              onClick={() => setCollapsed((prev) => !prev)}
              className="h-6 px-2 text-[11px] ml-0.5 shrink-0"
            >
              {collapsed ? (
                <>
                  <ChevronDown data-icon="inline-start" />
                  展开说明
                </>
              ) : (
                <>
                  <ChevronUp data-icon="inline-start" />
                  精简高度
                </>
              )}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="关闭设置引导"
              onClick={onClose}
              className="size-6 shrink-0"
            >
              <X className="size-3.5" />
            </Button>
          </div>
        </div>

        <Progress value={progressValue} aria-label="设置引导进度" />

        {/* Middle Row: Collapsible on short viewports so settings cards get max reading space */}
        {!collapsed && (
          <div className="grid grid-cols-1 xl:grid-cols-[1fr_minmax(240px,360px)] gap-2 items-start">
            <ul className="flex flex-col gap-1 text-xs text-foreground/92 leading-relaxed">
              {currentStep.whatItDoes.map((point) => (
                <li key={point} className="flex items-start gap-2">
                  <span className="mt-1.5 size-1.5 rounded-full bg-accent shrink-0" />
                  <span>{point}</span>
                </li>
              ))}
            </ul>

            <div className="rounded-lg border border-primary/28 bg-[#0e1b33] px-3 py-1.5 text-2xs text-secondary-foreground leading-relaxed">
              <span className="font-semibold text-primary">默认与建议：</span>
              {currentStep.recommendation}
            </div>
          </div>
        )}

        {/* Bottom Row: Shortcut cue + Navigation */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-white/[0.06]">
          <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
            <span>
              {isFirstRun
                ? '已预配推荐默认值，下方青色高亮卡片可直接修改，也可跳过直接使用默认值'
                : '下方青色高亮卡片可直接操作，不遮挡任何设置项'}
            </span>
            <KbdGroup className="hidden sm:inline-flex">
              <Kbd>←</Kbd>
              <Kbd>→</Kbd>
              <Kbd>Esc</Kbd>
            </KbdGroup>
          </div>

          <div className="flex items-center gap-2">
            <Button type="button" variant="ghost" size="xs" onClick={onClose}>
              {isFirstRun ? '跳过引导（用默认配置）' : '结束引导'}
            </Button>
            {stepIndex > 0 && (
              <Button
                type="button"
                variant="secondary"
                size="xs"
                onClick={() => setStepIndex((prev) => Math.max(0, prev - 1))}
              >
                <ArrowLeft data-icon="inline-start" />
                上一项
              </Button>
            )}
            {stepIndex < total - 1 ? (
              <Button
                type="button"
                size="xs"
                onClick={() => setStepIndex((prev) => Math.min(total - 1, prev + 1))}
              >
                下一项
                <ArrowRight data-icon="inline-end" />
              </Button>
            ) : (
              <Button type="button" variant="cyanSolid" size="xs" onClick={onClose}>
                <CheckCircle2 data-icon="inline-start" />
                {isFirstRun ? '完成引导，开始使用' : '全部了解，完成引导'}
              </Button>
            )}
          </div>
        </div>
      </div>
    </aside>
  )
}
