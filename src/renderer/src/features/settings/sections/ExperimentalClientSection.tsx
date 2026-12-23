import React, { useState } from 'react'
import { AlertTriangle, FlaskConical, ShieldAlert, Trash2 } from 'lucide-react'
import {
  DEFAULT_EXPERIMENTAL_CLIENT_WRITE,
  isExperimentalWriteMasterActive,
  type ExperimentalClientWritePreferences,
  type FlashSlotPreference
} from '@shared/experimentalTypes'
import type { UserPreferences } from '@shared/types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'

interface ExperimentalClientSectionProps {
  prefs: UserPreferences
  onPatchPref: (patch: Partial<UserPreferences>) => Promise<boolean>
  onNotify: (msg: string) => void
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

  const patchExp = (patch: Partial<ExperimentalClientWritePreferences>): void => {
    void onPatchPref({
      experimentalClientWrite: {
        ...exp,
        ...patch
      }
    })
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

  return (
    <>
      <div>
        <div className="flex items-center gap-2">
          <h1 className="text-base font-bold text-foreground">实验性 · 客户端交互（非只读）</h1>
          <Badge variant={masterActive ? 'amber' : 'cyan'}>
            {masterActive ? '实验性写入已开启' : '默认 100% 纯只读'}
          </Badge>
        </div>
        <p className="text-xs text-muted-foreground mt-0.5">
          所有功能默认全部关闭。未开启总开关时，主进程底层硬拦截拒绝一切非 GET 的 LCU 写请求。
        </p>
      </div>

      <Card className="border-amber-500/40 bg-[#120F0A]">
        <CardHeader>
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="size-4 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <CardTitle className="text-amber-200">风控与合规知情确认</CardTitle>
              <CardDescription className="text-amber-100/75 leading-relaxed mt-1">
                本页功能会向本机英雄联盟客户端（LCU）发送写入请求（如同步召唤师技能、写入商店方案、接受对局或换用备选席）。
                开启后应用不再处于 100%
                纯只读模式，存在违反游戏协议及未来官方风控收紧导致处罚或封号的风险。
                不同功能的风险等级已在下方明确标注，请结合自身需求审慎开启，风险由玩家自行承担。
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <label className="flex items-start gap-2.5 rounded-lg border border-amber-500/25 bg-black/25 p-3 cursor-pointer">
            <input
              type="checkbox"
              className="mt-0.5 accent-amber-400"
              checked={exp.riskAcknowledged}
              onChange={(e) => {
                const checked = e.target.checked
                patchExp({
                  riskAcknowledged: checked,
                  enabled: checked ? exp.enabled : false
                })
              }}
            />
            <span className="text-xs text-amber-100 leading-relaxed">
              我已充分了解上述风险，知晓开启客户端写入可能触发风控或封号，并自愿承担相应后果。
            </span>
          </label>

          <div className="flex items-center justify-between gap-4 pt-1">
            <div>
              <div className="text-xs font-semibold text-foreground">
                启用实验性客户端交互总开关
              </div>
              <p className="text-2xs text-muted-foreground mt-0.5">
                关闭后立即切回 100% 纯只读模式，并自动隐藏选人右侧交互 HUD
              </p>
            </div>
            <Switch
              disabled={!exp.riskAcknowledged}
              checked={masterActive}
              onCheckedChange={(checked) => patchExp({ enabled: checked })}
            />
          </div>
        </CardContent>
      </Card>

      <Card className={masterActive ? '' : 'opacity-60'}>
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2">
                <FlaskConical className="size-4 text-accent" />
                L1 · 海斗备战便利（手动为主）
              </CardTitle>
              <CardDescription>
                解决海克斯大乱斗忘改召唤师技能与多套流派商店买装痛点，不涉及选人抢占。
              </CardDescription>
            </div>
            <Badge variant="cyan">低风险</Badge>
          </div>
        </CardHeader>
        <CardContent className="divide-y divide-white/6 py-1">
          <div className="py-3 flex items-center justify-between gap-4">
            <div>
              <div className="text-xs font-semibold text-foreground">
                一键应用推荐召唤师技能（手动点击）
              </div>
              <p className="text-2xs text-muted-foreground mt-0.5">
                在右侧选人 HUD 清晰对比当前与推荐技能，点击一键同步；不含闪现时不强行改动槽位顺序
              </p>
            </div>
            <Switch
              disabled={!masterActive}
              checked={exp.enableSpellSync}
              onCheckedChange={(checked) => patchExp({ enableSpellSync: checked })}
            />
          </div>

          <div className="py-3 flex items-center justify-between gap-4 flex-wrap">
            <div>
              <div className="text-xs font-semibold text-foreground">闪现键位偏好</div>
              <p className="text-2xs text-muted-foreground mt-0.5">
                当推荐技能包含闪现时，自动放在你习惯的键位
              </p>
            </div>
            <ToggleGroup
              value={[exp.flashSlot]}
              onValueChange={(vals) => {
                const next = vals[0] as FlashSlotPreference | undefined
                if (next && masterActive) patchExp({ flashSlot: next })
              }}
            >
              <ToggleGroupItem value="D" disabled={!masterActive}>
                D 键闪现
              </ToggleGroupItem>
              <ToggleGroupItem value="F" disabled={!masterActive}>
                F 键闪现（默认）
              </ToggleGroupItem>
            </ToggleGroup>
          </div>

          <div className="py-3 flex items-center justify-between gap-4">
            <div>
              <div className="text-xs font-semibold text-foreground">
                游戏内商店多套流派出装方案（与 WeGame 并存）
              </div>
              <p className="text-2xs text-muted-foreground mt-0.5">
                为当前英雄按主/副流派写入多套独立装备页；仅操作 HexBuddy 专属 UID，绝不覆盖 WeGame
                或自建方案
              </p>
            </div>
            <Switch
              disabled={!masterActive}
              checked={exp.enableItemSets}
              onCheckedChange={(checked) => patchExp({ enableItemSets: checked })}
            />
          </div>

          {exp.enableItemSets && (
            <>
              <div className="py-3 flex items-center justify-between gap-4">
                <div>
                  <div className="text-xs font-semibold text-foreground">
                    选人切换英雄时自动更新商店出装
                  </div>
                  <p className="text-2xs text-muted-foreground mt-0.5">
                    对标 WeGame 无感体验，切英雄后短暂防抖自动刷新该英雄的多套流派方案
                  </p>
                </div>
                <Switch
                  disabled={!masterActive}
                  checked={exp.autoSyncItemSetsOnHeroChange}
                  onCheckedChange={(checked) => patchExp({ autoSyncItemSetsOnHeroChange: checked })}
                />
              </div>

              <div className="py-3 flex items-center justify-between gap-4">
                <div>
                  <div className="text-xs font-semibold text-foreground">
                    将 HexBuddy 主流派设为商店默认聚焦
                  </div>
                  <p className="text-2xs text-muted-foreground mt-0.5">
                    开启时置顶至商店方案列表首位；关闭时追加到末尾，保留 WeGame 或原有方案默认聚焦
                  </p>
                </div>
                <Switch
                  disabled={!masterActive}
                  checked={exp.focusItemSetByDefault}
                  onCheckedChange={(checked) => patchExp({ focusItemSetByDefault: checked })}
                />
              </div>

              <div className="py-3 flex items-center justify-between gap-4">
                <div>
                  <div className="text-xs font-semibold text-foreground">
                    清理客户端中的 HexBuddy 商店方案
                  </div>
                  <p className="text-2xs text-muted-foreground mt-0.5">
                    只删除 HexBuddy 专属方案，不影响 WeGame 与你自己的出装方案
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!masterActive || clearingSets}
                  onClick={() => {
                    void handleClearItemSets()
                  }}
                >
                  <Trash2 className="size-3.5 mr-1" />
                  {clearingSets ? '清理中…' : '一键清理'}
                </Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <Card className={masterActive ? '' : 'opacity-60'}>
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <div>
              <CardTitle>L2 · 对局流程辅助（轻度自动化）</CardTitle>
              <CardDescription>
                减少连打海克斯大乱斗时的机械重复点击，均带防误触保护与延迟取消机制。
              </CardDescription>
            </div>
            <Badge variant="amber">中低风险</Badge>
          </div>
        </CardHeader>
        <CardContent className="divide-y divide-white/6 py-1">
          <div className="py-3 flex items-center justify-between gap-4">
            <div>
              <div className="text-xs font-semibold text-foreground">自动接受对局</div>
              <p className="text-2xs text-muted-foreground mt-0.5">
                找到对局后按延迟自动确认，手动拒绝或切阶段立即取消
              </p>
            </div>
            <Switch
              disabled={!masterActive}
              checked={exp.enableAutoAccept}
              onCheckedChange={(checked) => patchExp({ enableAutoAccept: checked })}
            />
          </div>

          {exp.enableAutoAccept && (
            <div className="py-3 flex items-center justify-between gap-4 flex-wrap">
              <div className="text-xs font-semibold text-foreground">自动接受延迟</div>
              <ToggleGroup
                value={[String(exp.autoAcceptDelayMs)]}
                onValueChange={(vals) => {
                  const next = Number(vals[0])
                  if (Number.isFinite(next) && masterActive) patchExp({ autoAcceptDelayMs: next })
                }}
              >
                {[2000, 3000, 4000, 5000].map((ms) => (
                  <ToggleGroupItem key={ms} value={String(ms)} disabled={!masterActive}>
                    {ms / 1000} 秒
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
          )}

          <div className="py-3 flex items-center justify-between gap-4">
            <div>
              <div className="text-xs font-semibold text-foreground">结算自动跳过赞誉</div>
              <p className="text-2xs text-muted-foreground mt-0.5">
                独立于自动回房，不给任意玩家误点赞
              </p>
            </div>
            <Switch
              disabled={!masterActive}
              checked={exp.enableAutoSkipHonor}
              onCheckedChange={(checked) => patchExp({ enableAutoSkipHonor: checked })}
            />
          </div>

          <div className="py-3 flex items-center justify-between gap-4">
            <div>
              <div className="text-xs font-semibold text-foreground">结算后自动回到房间</div>
              <p className="text-2xs text-muted-foreground mt-0.5">
                按延迟自动返回组队大厅（不自动开排），倒计时期间可随时取消留在结算页看数据
              </p>
            </div>
            <Switch
              disabled={!masterActive}
              checked={exp.enableAutoPlayAgain}
              onCheckedChange={(checked) => patchExp({ enableAutoPlayAgain: checked })}
            />
          </div>

          {exp.enableAutoPlayAgain && (
            <div className="py-3 flex items-center justify-between gap-4 flex-wrap">
              <div className="text-xs font-semibold text-foreground">自动回房延迟</div>
              <ToggleGroup
                value={[String(exp.autoPlayAgainDelayMs)]}
                onValueChange={(vals) => {
                  const next = Number(vals[0])
                  if (Number.isFinite(next) && masterActive)
                    patchExp({ autoPlayAgainDelayMs: next })
                }}
              >
                {[3000, 4000, 6000, 8000].map((ms) => (
                  <ToggleGroupItem key={ms} value={String(ms)} disabled={!masterActive}>
                    {ms / 1000} 秒
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
          )}
        </CardContent>
      </Card>

      <Card className={`border-rose-500/40 ${masterActive ? '' : 'opacity-60'}`}>
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2 text-rose-200">
                <ShieldAlert className="size-4 text-rose-400" />
                L3 · 右侧 HUD 替补席交互（高～极高风险）
              </CardTitle>
              <CardDescription className="text-rose-100/75">
                不提供与原生手点无异的 3 秒普通换人；不代点开局 2～3 选 1
                卡片；不设全局优先级，由你在右侧 HUD 当场决定。
              </CardDescription>
            </div>
            <Badge variant="destructive">高 / 极高风险</Badge>
          </div>
        </CardHeader>
        <CardContent className="divide-y divide-white/6 py-1">
          <div className="py-3 space-y-2.5">
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                  <span>手动点击 CD 内直换</span>
                  <Badge variant="destructive">高风险</Badge>
                </div>
                <p className="text-2xs text-rose-200/80 mt-0.5">
                  在右侧选人 HUD 点击可换替补席英雄时即时发起换人（绕过客户端 UI 3
                  秒换人冷却），服务端可记录异常短间隔特征
                </p>
              </div>
              <Switch
                disabled={!masterActive || !exp.benchInstantSwapAcknowledged}
                checked={exp.enableBenchInstantSwap && exp.benchInstantSwapAcknowledged}
                onCheckedChange={(checked) => patchExp({ enableBenchInstantSwap: checked })}
              />
            </div>
            <label className="flex items-center gap-2 text-2xs text-rose-200/85 cursor-pointer">
              <input
                type="checkbox"
                className="accent-rose-500"
                disabled={!masterActive}
                checked={exp.benchInstantSwapAcknowledged}
                onChange={(e) => {
                  const checked = e.target.checked
                  patchExp({
                    benchInstantSwapAcknowledged: checked,
                    enableBenchInstantSwap: checked ? exp.enableBenchInstantSwap : false
                  })
                }}
              />
              <span>我已知晓「手动 CD 内直换」会绕过客户端冷却，属于高风险操作并自担后果</span>
            </label>
          </div>

          <div className="py-3 space-y-2.5">
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                  <span>自动抢替补席（单目标一次性盯防）</span>
                  <Badge variant="destructive">极高风险</Badge>
                </div>
                <p className="text-2xs text-rose-200/85 mt-0.5">
                  在右侧选人 HUD 手动点选 1
                  个锁定或队友持有的英雄作为本局唯一目标，解锁或落入备选席时自动抢换；抢到或超时即结束。极易产生机器行为特征或引发队友举报
                </p>
              </div>
              <Switch
                disabled={!masterActive || !exp.benchAutoSnipeAcknowledged}
                checked={exp.enableBenchAutoSnipe && exp.benchAutoSnipeAcknowledged}
                onCheckedChange={(checked) => patchExp({ enableBenchAutoSnipe: checked })}
              />
            </div>
            <label className="flex items-center gap-2 text-2xs text-rose-200/90 cursor-pointer">
              <input
                type="checkbox"
                className="accent-rose-500"
                disabled={!masterActive}
                checked={exp.benchAutoSnipeAcknowledged}
                onChange={(e) => {
                  const checked = e.target.checked
                  patchExp({
                    benchAutoSnipeAcknowledged: checked,
                    enableBenchAutoSnipe: checked ? exp.enableBenchAutoSnipe : false
                  })
                }}
              />
              <span>我已知晓「自动抢替补席」属于极高风险自动化行为，封号风险最高并自担后果</span>
            </label>

            {exp.enableBenchAutoSnipe && exp.benchAutoSnipeAcknowledged && (
              <div className="pt-2 space-y-2.5">
                <div className="flex items-center justify-between gap-4 flex-wrap">
                  <div className="text-xs font-semibold text-foreground">自动抢触发延迟</div>
                  <ToggleGroup
                    value={[String(exp.benchAutoSnipeDelayMs)]}
                    onValueChange={(vals) => {
                      const next = Number(vals[0])
                      if (Number.isFinite(next) && masterActive)
                        patchExp({ benchAutoSnipeDelayMs: next })
                    }}
                  >
                    {[400, 600, 1000, 1500].map((ms) => (
                      <ToggleGroupItem key={ms} value={String(ms)} disabled={!masterActive}>
                        {ms}ms
                      </ToggleGroupItem>
                    ))}
                  </ToggleGroup>
                </div>

                <div className="flex items-center justify-between gap-4 flex-wrap">
                  <div className="text-xs font-semibold text-foreground">
                    队友英雄盯防超时自动结束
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
    </>
  )
}
