import React, { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  Clock,
  FlaskConical,
  Lock,
  PowerOff,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Trash2,
  Zap
} from 'lucide-react'
import {
  DEFAULT_EXPERIMENTAL_CLIENT_WRITE,
  isExperimentalWriteMasterActive,
  type ExperimentalClientWritePreferences,
  type FlashSlotPreference
} from '@shared/experimentalTypes'
import type { UserPreferences } from '@shared/types'
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Switch } from '@/components/ui/switch'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'

interface ExperimentalClientSectionProps {
  prefs: UserPreferences
  onPatchPref: (patch: Partial<UserPreferences>) => Promise<boolean>
  onNotify: (msg: string) => void
}

type PendingL3Confirm = 'instant-swap' | 'auto-snipe' | null

interface L3ConfirmMeta {
  title: string
  riskLabel: string
  summary: string
  bullets: string[]
  confirmText: string
}

const L3_CONFIRM_META: Record<Exclude<PendingL3Confirm, null>, L3ConfirmMeta> = {
  'instant-swap': {
    title: '确认开启「手动点击 CD 内直换」？',
    riskLabel: '高风险',
    summary: '开启后，点击右侧选人 HUD 中的可换替补席英雄将直接发起换人请求。',
    bullets: [
      '会绕过客户端界面约 3 秒的换人冷却限制。',
      '服务端可记录异常短间隔换人特征，存在触发风控或封号的风险。',
      '仅在你在右侧选人 HUD 主动点击时触发，不会自动操作。'
    ],
    confirmText: '已知晓高风险，确认开启'
  },
  'auto-snipe': {
    title: '确认开启「自动抢替补席（单目标盯防）」？',
    riskLabel: '极高风险',
    summary: '开启后，可在右侧选人 HUD 指定 1 个目标英雄，在其解锁或进入替补席时自动抢换。',
    bullets: [
      '属于自动化抢占行为，极易产生机器行为特征或引发队友举报。',
      '是本页风险最高的功能，封号风险由玩家自行承担。',
      '每次仅限单目标一次性盯防，抢到、被他人抢走或超时后自动停止。'
    ],
    confirmText: '已知晓极高风险，确认开启'
  }
}

export const ExperimentalClientSection: React.FC<ExperimentalClientSectionProps> = ({
  prefs,
  onPatchPref,
  onNotify
}) => {
  const exp: ExperimentalClientWritePreferences = {
    ...DEFAULT_EXPERIMENTAL_CLIENT_WRITE,
    ...prefs.experimentalClientWrite
  }
  const masterActive = isExperimentalWriteMasterActive(exp)
  const [clearingSets, setClearingSets] = useState(false)
  const [needsAckHint, setNeedsAckHint] = useState(false)
  const [pendingL3Confirm, setPendingL3Confirm] = useState<PendingL3Confirm>(null)
  const ackHintTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(
    () => () => {
      if (ackHintTimer.current) clearTimeout(ackHintTimer.current)
    },
    []
  )

  const patchExp = (patch: Partial<ExperimentalClientWritePreferences>): void => {
    void onPatchPref({
      experimentalClientWrite: {
        ...exp,
        ...patch
      }
    })
  }

  const triggerAckHint = (): void => {
    if (ackHintTimer.current) clearTimeout(ackHintTimer.current)
    setNeedsAckHint(true)
    ackHintTimer.current = setTimeout(() => {
      ackHintTimer.current = null
      setNeedsAckHint(false)
    }, 2200)
  }

  const handleToggleMaster = (nextEnabled: boolean): void => {
    if (nextEnabled && !exp.riskAcknowledged) {
      triggerAckHint()
      return
    }
    setNeedsAckHint(false)
    patchExp({ enabled: nextEnabled })
    onNotify(
      nextEnabled
        ? '已开启实验性客户端交互（按需勾选下方功能）'
        : '已关闭实验性写入，已切回 100% 纯只读模式'
    )
  }

  const handleDisableAllReadOnly = (): void => {
    setNeedsAckHint(false)
    patchExp({ enabled: false })
    onNotify('已关闭实验性写入，已切回 100% 纯只读模式')
  }

  const handleConfirmL3 = (): void => {
    if (pendingL3Confirm === 'instant-swap') {
      patchExp({
        benchInstantSwapAcknowledged: true,
        enableBenchInstantSwap: true
      })
      onNotify('已确认高风险并开启「手动点击 CD 内直换」')
    } else if (pendingL3Confirm === 'auto-snipe') {
      patchExp({
        benchAutoSnipeAcknowledged: true,
        enableBenchAutoSnipe: true
      })
      onNotify('已确认极高风险并开启「自动抢替补席」')
    }
    setPendingL3Confirm(null)
  }

  const handleClearItemSets = async (): Promise<void> => {
    if (clearingSets) return
    setClearingSets(true)
    try {
      const res = await window.hexbuddy.clearHeroItemSets()
      onNotify(res.message)
    } catch {
      onNotify('清除商店出装方案失败，请确认客户端已启动')
    } finally {
      setClearingSets(false)
    }
  }

  const scrollToTier = (id: string): void => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const l1ActiveCount = Number(exp.enableSpellSync) + Number(exp.enableItemSets)
  const l2ActiveCount =
    Number(exp.enableAutoAccept) + Number(exp.enableAutoSkipHonor) + Number(exp.enableAutoPlayAgain)
  const instantSwapActive = exp.enableBenchInstantSwap && exp.benchInstantSwapAcknowledged
  const autoSnipeActive = exp.enableBenchAutoSnipe && exp.benchAutoSnipeAcknowledged
  const l3ActiveCount = Number(instantSwapActive) + Number(autoSnipeActive)
  const totalActiveCount = l1ActiveCount + l2ActiveCount + l3ActiveCount
  const activeDialogMeta = pendingL3Confirm ? L3_CONFIRM_META[pendingL3Confirm] : null

  return (
    <>
      {/* Header + Quick Read-Only Return */}
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-base font-bold text-foreground">实验性 · 客户端交互（非只读）</h1>
            <Badge variant={masterActive ? 'amber' : 'cyan'}>
              {masterActive ? `实验性写入已开启 · ${totalActiveCount} 项生效` : '默认 100% 纯只读'}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">
            所有交互项默认关闭；总开关未开启时，主进程底层硬拦截拒绝一切非 GET 的 LCU 写请求。
          </p>
        </div>

        {masterActive && (
          <Button
            size="sm"
            variant="outline"
            onClick={handleDisableAllReadOnly}
            className="border-amber-400/40 text-amber-200 hover:bg-amber-500/15 hover:text-amber-100"
          >
            <PowerOff className="size-3.5" />
            一键切回纯只读
          </Button>
        )}
      </div>

      {/* Tier Quick-Status & Jump Overview */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <Button
          type="button"
          variant="ghost"
          onClick={() => scrollToTier('exp-tier-l1')}
          className="h-auto w-full flex-col items-stretch justify-start gap-1.5 whitespace-normal rounded-xl border border-accent/25 bg-[#0b1525] px-3.5 py-2.5 text-left hover:border-accent/55 hover:bg-[#0e1c30]"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-foreground flex items-center gap-1.5">
              <FlaskConical className="size-3.5 text-accent" />
              L1 · 备战便利
            </span>
            <Badge variant="cyan">低风险</Badge>
          </div>
          <div className="flex items-center justify-between text-2xs text-muted-foreground">
            <span>召唤师技能 · 商店多流派</span>
            <span className="font-mono font-semibold text-[#5cf2e5]">
              {masterActive ? `${l1ActiveCount}/2 已开` : '待解锁'}
            </span>
          </div>
        </Button>

        <Button
          type="button"
          variant="ghost"
          onClick={() => scrollToTier('exp-tier-l2')}
          className="h-auto w-full flex-col items-stretch justify-start gap-1.5 whitespace-normal rounded-xl border border-amber-400/25 bg-[#0f1422] px-3.5 py-2.5 text-left hover:border-amber-400/55 hover:bg-[#151a2a]"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-foreground flex items-center gap-1.5">
              <Clock className="size-3.5 text-amber-300" />
              L2 · 流程辅助
            </span>
            <Badge variant="amber">中低风险</Badge>
          </div>
          <div className="flex items-center justify-between text-2xs text-muted-foreground">
            <span>接受对局 · 跳赞誉 · 回房</span>
            <span className="font-mono font-semibold text-amber-200">
              {masterActive ? `${l2ActiveCount}/3 已开` : '待解锁'}
            </span>
          </div>
        </Button>

        <Button
          type="button"
          variant="ghost"
          onClick={() => scrollToTier('exp-tier-l3')}
          className="h-auto w-full flex-col items-stretch justify-start gap-1.5 whitespace-normal rounded-xl border border-rose-500/30 bg-[#140e18] px-3.5 py-2.5 text-left hover:border-rose-400/60 hover:bg-[#1c1220]"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-rose-100 flex items-center gap-1.5">
              <ShieldAlert className="size-3.5 text-rose-400" />
              L3 · 替补席交互
            </span>
            <Badge variant="destructive">高 / 极高</Badge>
          </div>
          <div className="flex items-center justify-between text-2xs text-muted-foreground">
            <span>CD 直换 · 单目标自动抢</span>
            <span className="font-mono font-semibold text-rose-300">
              {masterActive ? `${l3ActiveCount}/2 已开` : '待解锁'}
            </span>
          </div>
        </Button>
      </div>

      {/* Master Risk Gate & Master Switch */}
      <Card
        data-tour-card="exp-gate"
        className={
          masterActive ? 'border-amber-400/50 bg-[#12100c]' : 'border-amber-500/35 bg-[#100e0b]'
        }
      >
        <CardHeader>
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertTriangle className="size-4 text-amber-400 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <CardTitle className="text-amber-200">第一步 · 风控知情确认与总开关</CardTitle>
              <CardDescription className="text-amber-100/75 mt-1">
                本页功能会向本机英雄联盟客户端（LCU）发送写入请求。开启后应用不再处于 100%
                纯只读模式，存在违反协议或后续官方风控收紧引发处罚/封号的风险，请结合下方各档风险分级审慎开启并自担后果。
              </CardDescription>
            </div>
          </div>
          <CardAction>
            <Badge variant={masterActive ? 'amber' : 'outline'}>
              {masterActive ? '已解锁写入' : '纯只读锁定'}
            </Badge>
          </CardAction>
        </CardHeader>

        <CardContent className="flex flex-col gap-3">
          {/* Risk acknowledgement checkbox using shadcn/Base UI Checkbox */}
          <label
            htmlFor="exp-risk-ack-checkbox"
            className={`w-full flex items-start gap-3 rounded-xl border p-3 text-left transition-all cursor-pointer ${
              exp.riskAcknowledged
                ? 'border-amber-400/55 bg-amber-500/12'
                : needsAckHint
                  ? 'border-amber-400 bg-amber-500/15 ring-2 ring-amber-400/45'
                  : 'border-amber-500/25 bg-black/30 hover:border-amber-400/45 hover:bg-amber-500/8'
            }`}
          >
            <Checkbox
              id="exp-risk-ack-checkbox"
              checked={exp.riskAcknowledged}
              onCheckedChange={(checked) => {
                const nextChecked = Boolean(checked)
                setNeedsAckHint(false)
                patchExp({
                  riskAcknowledged: nextChecked,
                  enabled: nextChecked ? exp.enabled : false
                })
              }}
              className="mt-0.5 size-4.5 border-amber-300/60 bg-black/40 data-[checked]:border-amber-300 data-[checked]:bg-amber-400 data-[checked]:text-[#0c0a06]"
            />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-medium text-amber-100 leading-relaxed">
                我已充分了解上述风险，知晓开启客户端写入可能触发风控或封号，并自愿承担相应后果。
              </div>
              {needsAckHint && !exp.riskAcknowledged && (
                <div className="mt-1 text-2xs font-semibold text-amber-300">
                  请先点击勾选此项确认风险，再开启下方总开关
                </div>
              )}
            </div>
          </label>

          {/* Master switch row */}
          <div className="rounded-xl border border-white/10 bg-[#0b1220]/90 px-4 py-3 flex items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-foreground flex items-center gap-2">
                <span>启用实验性客户端交互总开关</span>
                {!exp.riskAcknowledged && (
                  <span className="inline-flex items-center gap-1 text-2xs font-normal text-amber-300/90">
                    <Lock className="size-3" />
                    需先勾选上方确认
                  </span>
                )}
              </div>
              <p className="text-2xs text-muted-foreground mt-0.5">
                {masterActive
                  ? '当前允许下方已开启模块发送客户端写入；随时关闭可立即恢复 100% 纯只读并隐藏右侧选人 HUD'
                  : '关闭状态下所有子开关保持配置记忆但完全不生效，右侧选人交互 HUD 保持隐藏'}
              </p>
            </div>

            <div
              className="flex items-center gap-2.5 shrink-0"
              onClick={() => {
                if (!exp.riskAcknowledged) triggerAckHint()
              }}
            >
              <span
                className={`text-2xs font-semibold ${
                  masterActive ? 'text-amber-300' : 'text-muted-foreground'
                }`}
              >
                {masterActive ? '已开启' : '已关闭'}
              </span>
              <Switch
                aria-label="启用实验性客户端交互总开关"
                disabled={!exp.riskAcknowledged}
                checked={masterActive}
                onCheckedChange={handleToggleMaster}
              />
            </div>
          </div>
        </CardContent>
      </Card>

      {/* L1: Preparation Convenience */}
      <Card id="exp-tier-l1" data-tour-card="exp-l1" className="scroll-mt-4">
        <CardHeader>
          <div className="min-w-0">
            <CardTitle>
              <FlaskConical className="size-4 text-accent shrink-0" />
              L1 · 海斗备战便利（手动为主）
            </CardTitle>
            <CardDescription>
              解决海克斯大乱斗忘改召唤师技能与多套流派商店买装痛点，不涉及选人抢占。
            </CardDescription>
          </div>
          <CardAction>
            {!masterActive && (
              <Badge variant="outline">
                <Lock className="size-3" />
                总开关未开
              </Badge>
            )}
            <Badge variant="cyan">低风险</Badge>
          </CardAction>
        </CardHeader>

        <CardContent className={`space-y-3 ${masterActive ? '' : 'opacity-65'}`}>
          {/* L1 Module 1: Summoner Spells */}
          <div
            className={`rounded-xl border p-3.5 transition-colors ${
              masterActive && exp.enableSpellSync
                ? 'border-accent/40 bg-[#0c192b]'
                : 'border-white/[0.08] bg-[#0d1627]/85'
            }`}
          >
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-foreground flex items-center gap-2 flex-wrap">
                  <Sparkles className="size-3.5 text-accent shrink-0" />
                  <span>推荐召唤师技能同步</span>
                  <Badge variant={exp.autoSyncSpellsOnHeroChange ? 'cyan' : 'secondary'}>
                    {exp.autoSyncSpellsOnHeroChange ? '自动 + 手动同步' : '右侧 HUD 手动触发'}
                  </Badge>
                </div>
                <p className="text-2xs text-muted-foreground mt-1">
                  选人右侧 HUD
                  清晰对比当前与推荐技能，可一键同步或切英雄自动设置；不含闪现时不强行改动槽位顺序
                </p>
              </div>
              <Switch
                aria-label="一键应用推荐召唤师技能"
                disabled={!masterActive}
                checked={exp.enableSpellSync}
                onCheckedChange={(checked) => patchExp({ enableSpellSync: checked })}
              />
            </div>

            {exp.enableSpellSync && (
              <div className="mt-3 pt-3 border-t border-white/[0.06] space-y-2.5">
                <div className="rounded-lg border border-white/[0.07] bg-[#08101e]/90 p-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-foreground">
                      选人切英雄时自动设置召唤师技能
                    </div>
                    <p className="text-2xs text-muted-foreground mt-0.5">
                      选定或换用英雄后短暂防抖自动同步推荐技能（同英雄只同步一次，不覆盖你在客户端的手动修改）
                    </p>
                  </div>
                  <Switch
                    aria-label="选人切英雄时自动设置召唤师技能"
                    disabled={!masterActive}
                    checked={exp.autoSyncSpellsOnHeroChange}
                    onCheckedChange={(checked) => patchExp({ autoSyncSpellsOnHeroChange: checked })}
                  />
                </div>

                <div className="rounded-lg border border-white/[0.07] bg-[#08101e]/90 p-3 flex items-center justify-between gap-4 flex-wrap">
                  <div>
                    <div className="text-xs font-medium text-foreground">闪现键位偏好</div>
                    <p className="text-2xs text-muted-foreground mt-0.5">
                      推荐组合含闪现时自动放在你习惯的键位
                    </p>
                  </div>
                  <ToggleGroup
                    value={[exp.flashSlot]}
                    onValueChange={(vals) => {
                      const next = vals[0] as FlashSlotPreference | undefined
                      if (next && masterActive) patchExp({ flashSlot: next })
                    }}
                  >
                    <ToggleGroupItem value="D" disabled={!masterActive} className="h-7 px-3">
                      D 键闪现
                    </ToggleGroupItem>
                    <ToggleGroupItem value="F" disabled={!masterActive} className="h-7 px-3">
                      F 键闪现（默认）
                    </ToggleGroupItem>
                  </ToggleGroup>
                </div>
              </div>
            )}
          </div>

          {/* L1 Module 2: Shop Item Sets */}
          <div
            className={`rounded-xl border p-3.5 transition-colors ${
              masterActive && exp.enableItemSets
                ? 'border-accent/40 bg-[#0c192b]'
                : 'border-white/[0.08] bg-[#0d1627]/85'
            }`}
          >
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-foreground flex items-center gap-2 flex-wrap">
                  <ShoppingBag className="size-3.5 text-accent shrink-0" />
                  <span>游戏内商店多套流派出装方案</span>
                  <Badge variant="emerald">与 WeGame 并存</Badge>
                </div>
                <p className="text-2xs text-muted-foreground mt-1">
                  按主/副流派写入多套独立装备页；仅操作 HexBuddy 专属 UID，绝不覆盖 WeGame
                  或自建方案
                </p>
              </div>
              <Switch
                aria-label="游戏内商店多套流派出装方案"
                disabled={!masterActive}
                checked={exp.enableItemSets}
                onCheckedChange={(checked) => patchExp({ enableItemSets: checked })}
              />
            </div>

            {exp.enableItemSets && (
              <div className="mt-3 pt-3 border-t border-white/[0.06] space-y-2.5">
                <div className="rounded-lg border border-white/[0.07] bg-[#08101e]/90 p-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-foreground">切英雄时自动更新</div>
                    <p className="text-2xs text-muted-foreground mt-0.5">
                      换用英雄后短暂防抖自动刷新该英雄的多套流派方案（等待 WeGame
                      写入后再按顺序合并）
                    </p>
                  </div>
                  <Switch
                    aria-label="选人切换英雄时自动更新商店出装"
                    disabled={!masterActive}
                    checked={exp.autoSyncItemSetsOnHeroChange}
                    onCheckedChange={(checked) =>
                      patchExp({ autoSyncItemSetsOnHeroChange: checked })
                    }
                  />
                </div>

                <div className="rounded-lg border border-white/[0.07] bg-[#08101e]/90 p-3 flex items-center justify-between gap-4 flex-wrap">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-foreground">
                      商店出装方案排序（与 WeGame 并存）
                    </div>
                    <p className="text-2xs text-muted-foreground mt-0.5">
                      决定游戏内商店出装下拉列表的显示顺序与默认优先聚焦，两者完整保留互不覆盖
                    </p>
                  </div>
                  <ToggleGroup
                    aria-label="商店出装方案排序"
                    value={[exp.focusItemSetByDefault ? 'hexbuddy' : 'wegame']}
                    onValueChange={(vals) => {
                      const next = vals[0]
                      if ((next === 'hexbuddy' || next === 'wegame') && masterActive) {
                        patchExp({ focusItemSetByDefault: next === 'hexbuddy' })
                      }
                    }}
                  >
                    <ToggleGroupItem value="hexbuddy" disabled={!masterActive} className="h-7 px-3">
                      HexBuddy 装备在前（默认）
                    </ToggleGroupItem>
                    <ToggleGroupItem value="wegame" disabled={!masterActive} className="h-7 px-3">
                      WeGame 装备在前
                    </ToggleGroupItem>
                  </ToggleGroup>
                </div>

                <div className="rounded-lg border border-white/[0.07] bg-[#08101e]/75 px-3 py-2.5 flex items-center justify-between gap-3 flex-wrap">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-foreground">
                      清理客户端中的 HexBuddy 商店方案
                    </div>
                    <p className="text-2xs text-muted-foreground mt-0.5">
                      只删除 HexBuddy 专属 UID 方案，不影响 WeGame 与你自己的出装方案
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!masterActive || clearingSets}
                    onClick={() => {
                      void handleClearItemSets()
                    }}
                    className="hover:border-rose-400/50 hover:text-rose-200"
                  >
                    <Trash2 className="size-3.5" />
                    {clearingSets ? '清理中…' : '一键清理'}
                  </Button>
                </div>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* L2: Match Flow Assist */}
      <Card id="exp-tier-l2" data-tour-card="exp-l2" className="scroll-mt-4">
        <CardHeader>
          <div className="min-w-0">
            <CardTitle>
              <Clock className="size-4 text-amber-300 shrink-0" />
              L2 · 对局流程辅助（轻度自动化）
            </CardTitle>
            <CardDescription>
              减少连打海克斯大乱斗时的机械重复点击，均带防误触保护与延迟取消机制。
            </CardDescription>
          </div>
          <CardAction>
            {!masterActive && (
              <Badge variant="outline">
                <Lock className="size-3" />
                总开关未开
              </Badge>
            )}
            <Badge variant="amber">中低风险</Badge>
          </CardAction>
        </CardHeader>

        <CardContent className={`space-y-3 ${masterActive ? '' : 'opacity-65'}`}>
          {/* L2 Module 1: Auto Accept */}
          <div
            className={`rounded-xl border p-3.5 transition-colors ${
              masterActive && exp.enableAutoAccept
                ? 'border-amber-400/35 bg-[#121625]'
                : 'border-white/[0.08] bg-[#0d1627]/85'
            }`}
          >
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-foreground">自动接受对局</div>
                <p className="text-2xs text-muted-foreground mt-0.5">
                  找到对局后按设定延迟自动确认；手动拒绝或离开匹配状态立即取消
                </p>
              </div>
              <Switch
                aria-label="自动接受对局"
                disabled={!masterActive}
                checked={exp.enableAutoAccept}
                onCheckedChange={(checked) => patchExp({ enableAutoAccept: checked })}
              />
            </div>

            {exp.enableAutoAccept && (
              <div className="mt-3 pt-3 border-t border-white/[0.06] flex items-center justify-between gap-4 flex-wrap">
                <div className="text-xs font-medium text-foreground">自动接受延迟</div>
                <ToggleGroup
                  value={[String(exp.autoAcceptDelayMs)]}
                  onValueChange={(vals) => {
                    const next = Number(vals[0])
                    if (Number.isFinite(next) && masterActive) patchExp({ autoAcceptDelayMs: next })
                  }}
                >
                  {[2000, 3000, 4000, 5000].map((ms) => (
                    <ToggleGroupItem
                      key={ms}
                      value={String(ms)}
                      disabled={!masterActive}
                      className="h-7 px-3"
                    >
                      {ms / 1000} 秒
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </div>
            )}
          </div>

          {/* L2 Module 2: Auto Skip Honor */}
          <div
            className={`rounded-xl border p-3.5 transition-colors ${
              masterActive && exp.enableAutoSkipHonor
                ? 'border-amber-400/35 bg-[#121625]'
                : 'border-white/[0.08] bg-[#0d1627]/85'
            }`}
          >
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-foreground">结算自动跳过赞誉</div>
                <p className="text-2xs text-muted-foreground mt-0.5">
                  独立于自动回房，自动跳过结算点赞界面，不给任意玩家误点赞
                </p>
              </div>
              <Switch
                aria-label="结算自动跳过赞誉"
                disabled={!masterActive}
                checked={exp.enableAutoSkipHonor}
                onCheckedChange={(checked) => patchExp({ enableAutoSkipHonor: checked })}
              />
            </div>
          </div>

          {/* L2 Module 3: Auto Play Again */}
          <div
            className={`rounded-xl border p-3.5 transition-colors ${
              masterActive && exp.enableAutoPlayAgain
                ? 'border-amber-400/35 bg-[#121625]'
                : 'border-white/[0.08] bg-[#0d1627]/85'
            }`}
          >
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-foreground">结算后自动回到房间</div>
                <p className="text-2xs text-muted-foreground mt-0.5">
                  按延迟自动返回组队大厅（绝不自动开排），倒计时期间可随时取消留在结算页看数据
                </p>
              </div>
              <Switch
                aria-label="结算后自动回到房间"
                disabled={!masterActive}
                checked={exp.enableAutoPlayAgain}
                onCheckedChange={(checked) => patchExp({ enableAutoPlayAgain: checked })}
              />
            </div>

            {exp.enableAutoPlayAgain && (
              <div className="mt-3 pt-3 border-t border-white/[0.06] flex items-center justify-between gap-4 flex-wrap">
                <div className="text-xs font-medium text-foreground">自动回房延迟</div>
                <ToggleGroup
                  value={[String(exp.autoPlayAgainDelayMs)]}
                  onValueChange={(vals) => {
                    const next = Number(vals[0])
                    if (Number.isFinite(next) && masterActive)
                      patchExp({ autoPlayAgainDelayMs: next })
                  }}
                >
                  {[3000, 4000, 6000, 8000].map((ms) => (
                    <ToggleGroupItem
                      key={ms}
                      value={String(ms)}
                      disabled={!masterActive}
                      className="h-7 px-3"
                    >
                      {ms / 1000} 秒
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* L3: Right-Side Bench Interactions */}
      <Card id="exp-tier-l3" data-tour-card="exp-l3" className="scroll-mt-4 border-rose-500/40">
        <CardHeader>
          <div className="min-w-0">
            <CardTitle className="text-rose-200">
              <ShieldAlert className="size-4 text-rose-400 shrink-0" />
              L3 · 右侧 HUD 替补席交互（高～极高风险）
            </CardTitle>
            <CardDescription className="text-rose-100/75">
              不提供与原生手点无异的 3 秒普通换人；不代点开局 2～3 选 1
              卡片；不设全局优先级，由你在右侧 HUD 当场决定。
            </CardDescription>
          </div>
          <CardAction>
            {!masterActive && (
              <Badge variant="outline">
                <Lock className="size-3" />
                总开关未开
              </Badge>
            )}
            <Badge variant="destructive">高 / 极高风险</Badge>
          </CardAction>
        </CardHeader>

        <CardContent className={`space-y-3 ${masterActive ? '' : 'opacity-65'}`}>
          {/* L3 Module 1: Manual Instant Swap */}
          <div
            className={`rounded-xl border border-l-2 p-3.5 transition-colors ${
              masterActive && instantSwapActive
                ? 'border-rose-400/50 border-l-rose-400 bg-[#190f18]'
                : 'border-rose-500/20 border-l-rose-500/60 bg-[#120d17]'
            }`}
          >
            <div className="flex items-start justify-between gap-4 flex-wrap sm:flex-nowrap">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <Zap className="size-3.5 text-rose-300 shrink-0" />
                  <span className="text-xs font-semibold text-foreground">手动点击 CD 内直换</span>
                  <Badge variant="destructive">高风险</Badge>
                  {exp.benchInstantSwapAcknowledged && (
                    <Badge variant="outline" className="text-rose-200/85 border-rose-400/30">
                      <ShieldCheck className="size-3" />
                      已确认风险
                    </Badge>
                  )}
                </div>
                <p className="text-2xs text-rose-100/75 mt-1 leading-relaxed">
                  在右侧选人 HUD 点击可换替补席英雄时即时发起换人（绕过客户端 UI 3
                  秒换人冷却），服务端可记录异常短间隔特征。
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0 self-center">
                {exp.benchInstantSwapAcknowledged ? (
                  <>
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={!masterActive}
                      onClick={() =>
                        patchExp({
                          benchInstantSwapAcknowledged: false,
                          enableBenchInstantSwap: false
                        })
                      }
                      title="撤销此项风险确认并关闭"
                      className="text-rose-200/70 hover:text-rose-100"
                    >
                      <RotateCcw className="size-3" />
                      撤销授权
                    </Button>
                    <Switch
                      aria-label="手动点击 CD 内直换"
                      disabled={!masterActive}
                      checked={instantSwapActive}
                      onCheckedChange={(checked) => patchExp({ enableBenchInstantSwap: checked })}
                    />
                  </>
                ) : (
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={!masterActive}
                    onClick={() => setPendingL3Confirm('instant-swap')}
                  >
                    <ShieldAlert className="size-3.5" />
                    确认风险并开启
                  </Button>
                )}
              </div>
            </div>
          </div>

          {/* L3 Module 2: Auto Bench Snipe */}
          <div
            className={`rounded-xl border border-l-2 p-3.5 transition-colors ${
              masterActive && autoSnipeActive
                ? 'border-rose-400/60 border-l-rose-400 bg-[#1d0f18]'
                : 'border-rose-500/25 border-l-rose-500/70 bg-[#120d17]'
            }`}
          >
            <div className="flex items-start justify-between gap-4 flex-wrap sm:flex-nowrap">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <ShieldAlert className="size-3.5 text-rose-400 shrink-0" />
                  <span className="text-xs font-semibold text-foreground">
                    自动抢替补席（单目标一次性盯防）
                  </span>
                  <Badge variant="destructive">极高风险</Badge>
                  {exp.benchAutoSnipeAcknowledged && (
                    <Badge variant="outline" className="text-rose-200/85 border-rose-400/30">
                      <ShieldCheck className="size-3" />
                      已确认风险
                    </Badge>
                  )}
                </div>
                <p className="text-2xs text-rose-100/75 mt-1 leading-relaxed">
                  在右侧选人 HUD 手动点选 1
                  个锁定或队友持有的英雄作为本局唯一目标，解锁或落入备选席时自动抢换；抢到、被他人抢走或超时即结束。极易产生机器行为特征或引发队友举报。
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0 self-center">
                {exp.benchAutoSnipeAcknowledged ? (
                  <>
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={!masterActive}
                      onClick={() =>
                        patchExp({
                          benchAutoSnipeAcknowledged: false,
                          enableBenchAutoSnipe: false
                        })
                      }
                      title="撤销此项风险确认并关闭"
                      className="text-rose-200/70 hover:text-rose-100"
                    >
                      <RotateCcw className="size-3" />
                      撤销授权
                    </Button>
                    <Switch
                      aria-label="自动抢替补席（单目标一次性盯防）"
                      disabled={!masterActive}
                      checked={autoSnipeActive}
                      onCheckedChange={(checked) => patchExp({ enableBenchAutoSnipe: checked })}
                    />
                  </>
                ) : (
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={!masterActive}
                    onClick={() => setPendingL3Confirm('auto-snipe')}
                  >
                    <ShieldAlert className="size-3.5" />
                    确认风险并开启
                  </Button>
                )}
              </div>
            </div>

            {autoSnipeActive && (
              <div className="mt-3 pt-3 border-t border-rose-400/15 space-y-2.5">
                <div className="rounded-lg border border-white/[0.07] bg-black/25 px-3 py-2.5 flex items-center justify-between gap-4 flex-wrap">
                  <div>
                    <div className="text-xs font-medium text-foreground">自动抢触发延迟</div>
                    <p className="text-2xs text-muted-foreground mt-0.5">
                      目标英雄可换后等待短暂延迟再发送请求
                    </p>
                  </div>
                  <ToggleGroup
                    value={[String(exp.benchAutoSnipeDelayMs)]}
                    onValueChange={(vals) => {
                      const next = Number(vals[0])
                      if (Number.isFinite(next) && masterActive)
                        patchExp({ benchAutoSnipeDelayMs: next })
                    }}
                  >
                    {[400, 600, 1000, 1500].map((ms) => (
                      <ToggleGroupItem
                        key={ms}
                        value={String(ms)}
                        disabled={!masterActive}
                        className="h-7 px-3"
                      >
                        {ms}ms
                      </ToggleGroupItem>
                    ))}
                  </ToggleGroup>
                </div>

                <div className="rounded-lg border border-white/[0.07] bg-black/25 px-3 py-2.5 flex items-center justify-between gap-4 flex-wrap">
                  <div>
                    <div className="text-xs font-medium text-foreground">
                      队友英雄盯防超时自动结束
                    </div>
                    <p className="text-2xs text-muted-foreground mt-0.5">
                      队友迟迟未换出目标英雄时自动停止盯防，避免整局后台挂起
                    </p>
                  </div>
                  <ToggleGroup
                    value={[String(exp.benchAutoSnipeTimeoutSec)]}
                    onValueChange={(vals) => {
                      const next = Number(vals[0])
                      if (Number.isFinite(next) && masterActive)
                        patchExp({ benchAutoSnipeTimeoutSec: next })
                    }}
                  >
                    {[
                      { val: 10, label: '10 秒' },
                      { val: 15, label: '15 秒' },
                      { val: 30, label: '30 秒' },
                      { val: 0, label: '直至选人结束' }
                    ].map((opt) => (
                      <ToggleGroupItem
                        key={opt.val}
                        value={String(opt.val)}
                        disabled={!masterActive}
                        className="h-7 px-3"
                      >
                        {opt.label}
                      </ToggleGroupItem>
                    ))}
                  </ToggleGroup>
                </div>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* L3 Explicit High-Risk Confirmation Dialog */}
      <AlertDialog
        open={pendingL3Confirm !== null}
        onOpenChange={(open) => {
          if (!open) setPendingL3Confirm(null)
        }}
      >
        <AlertDialogContent className="border-rose-500/45 bg-[#140d15]">
          {activeDialogMeta && (
            <>
              <div className="flex items-center justify-between gap-2">
                <AlertDialogTitle className="text-rose-100 flex items-center gap-2">
                  <ShieldAlert className="size-4 text-rose-400 shrink-0" />
                  {activeDialogMeta.title}
                </AlertDialogTitle>
                <Badge variant="destructive">{activeDialogMeta.riskLabel}</Badge>
              </div>
              <AlertDialogDescription className="text-rose-100/80">
                {activeDialogMeta.summary}
              </AlertDialogDescription>
              <ul className="rounded-lg border border-rose-500/25 bg-black/30 px-3.5 py-2.5 text-xs text-rose-100/85 space-y-1.5 list-disc pl-6">
                {activeDialogMeta.bullets.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              <div className="flex items-center justify-end gap-2 pt-1">
                <AlertDialogClose
                  render={
                    <Button variant="outline" size="sm">
                      暂不开启
                    </Button>
                  }
                />
                <Button variant="destructive" size="sm" onClick={handleConfirmL3}>
                  {activeDialogMeta.confirmText}
                </Button>
              </div>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
