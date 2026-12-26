import React, { useEffect, useMemo, useRef, useState } from 'react'
import { BookMarked, Compass, CornerDownLeft, Search, Settings } from 'lucide-react'
import { matchesSearchQuery, toPinyinIndex } from '@shared/pinyin'
import type { ItemRecipe } from '@shared/seedExtensions'
import { searchCommandItems } from './commandItemSearch'
import { CommandItemDetail } from './CommandItemDetail'
import type { AugmentMeta, HeroMeta, ItemMeta, SettingsSectionId } from '@shared/types'
import { RARITY_BADGE, RARITY_LABEL } from './HeroGuide'
import { TIER_STYLE } from './TierRadar'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'

interface CommandPaletteProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  heroes: Record<string, HeroMeta>
  augments: Record<string, AugmentMeta>
  items?: Record<string, ItemMeta>
  itemRecipes?: Record<string, ItemRecipe>
  onSelectHero: (heroId: string) => void
  onSelectAugment: (augmentId: string) => void
  onSelectSetting: (section: SettingsSectionId) => void
}

const EMPTY_ITEMS: Record<string, ItemMeta> = {}
const EMPTY_RECIPES: Record<string, ItemRecipe> = {}

type CommandEntry =
  | { kind: 'item'; id: string; item: ItemMeta }
  | {
      kind: 'hero'
      id: string
      hero: HeroMeta
    }
  | {
      kind: 'augment'
      id: string
      augment: AugmentMeta
    }
  | {
      kind: 'setting'
      id: string
      section: SettingsSectionId
      title: string
      subtitle: string
    }

const QUICK_SETTINGS_ENTRIES: Array<{
  section: SettingsSectionId
  title: string
  subtitle: string
  keywords: string
}> = [
  {
    section: 'hud',
    title: '原位 HUD 外观、显隐节奏与位置校准',
    subtitle: '调整 80%~130% 缩放、背景通透度、团战自动隐藏与坐标微调',
    keywords: 'hud suofang toumingdu pianyi 缩放 透明 偏移 校准 贴标 隐藏'
  },
  {
    section: 'hotkeys',
    title: '快捷键绑定与自动识屏',
    subtitle: '修改、删除或重置全局热键，查看自动识屏与引擎状态',
    keywords: 'hotkey kuaijiejian ocr shiping 快捷键 热键 识屏 冲突'
  },
  {
    section: 'general',
    title: '常规与系统：字号、托盘休眠、自启与备份',
    subtitle: '管理界面字号、低内存休眠、配置导入导出与恢复默认',
    keywords: 'startup tray memory backup 开机 自启 托盘 内存 备份 重置 字号'
  },
  {
    section: 'data',
    title: '数据与隐私：攻略热更、缓存与国服众包',
    subtitle: '查看当前统计版本、管理缓存空间与匿名贡献隐私选项',
    keywords: 'data sync update cache privacy 数据 统计 热更 版本 缓存 隐私 众包'
  },
  {
    section: 'about',
    title: '诊断与更新：环境自检、在线升级与故障反馈',
    subtitle: '检查运行环境健康度、升级新版本或导出脱敏排障摘要',
    keywords: 'update version log zhenduan 更新 升级 版本 日志 诊断 权限 全屏'
  }
]

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onOpenChange,
  heroes,
  augments,
  items = EMPTY_ITEMS,
  itemRecipes = EMPTY_RECIPES,
  onSelectHero,
  onSelectAugment,
  onSelectSetting
}) => {
  const [query, setQuery] = useState('')
  const [inspectedItemId, setInspectedItemId] = useState<string | null>(null)
  const indexedItems = useMemo(
    () =>
      open
        ? Object.values(items).map((item) => ({
            item,
            ...toPinyinIndex(item.name)
          }))
        : [],
    [open, items]
  )
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([])

  useEffect(() => {
    if (open) {
      setQuery('')
      setInspectedItemId(null)
      setActiveIndex(0)
      const timer = setTimeout(() => inputRef.current?.focus(), 20)
      return () => clearTimeout(timer)
    }
  }, [open])

  const results = useMemo<CommandEntry[]>(() => {
    const q = query.trim()

    if (!q) {
      const topHeroes = Object.values(heroes)
        .sort((a, b) => b.smoothedWinRate - a.smoothedWinRate)
        .slice(0, 5)
        .map((hero): CommandEntry => ({ kind: 'hero', id: `hero-${hero.id}`, hero }))

      const quickSettings = QUICK_SETTINGS_ENTRIES.slice(0, 4).map((s): CommandEntry => ({
        kind: 'setting',
        id: 'set-' + s.section + '-' + s.title,
        section: s.section,
        title: s.title,
        subtitle: s.subtitle
      }))
      return [...topHeroes, ...quickSettings]
    }

    const matchedSettings: CommandEntry[] = QUICK_SETTINGS_ENTRIES.filter((s) =>
      matchesSearchQuery(q, {
        name: `${s.title} ${s.subtitle}`,
        pinyinFull: s.keywords,
        pinyinInitials: s.keywords
      })
    ).map((s) => ({
      kind: 'setting',
      id: 'set-' + s.section + '-' + s.title,
      section: s.section,
      title: s.title,
      subtitle: s.subtitle
    }))

    const matchedHeroes: CommandEntry[] = Object.values(heroes)
      .filter((h) =>
        matchesSearchQuery(q, {
          name: `${h.name} ${h.title} ${h.alias}`,
          pinyinFull: h.pinyinFull,
          pinyinInitials: h.pinyinInitials
        })
      )
      .sort((a, b) => b.smoothedWinRate - a.smoothedWinRate)
      .slice(0, 8)
      .map((hero) => ({ kind: 'hero', id: `hero-${hero.id}`, hero }))

    const matchedAugments: CommandEntry[] = Object.values(augments)
      .filter((a) =>
        matchesSearchQuery(q, {
          name: a.name,
          pinyinFull: a.pinyinFull,
          pinyinInitials: a.pinyinInitials,
          extraKeywords: a.desc
        })
      )
      .slice(0, 8)
      .map((augment) => ({ kind: 'augment', id: `aug-${augment.id}`, augment }))

    const matchedItems: CommandEntry[] = searchCommandItems(q, indexedItems).map((item) => ({
      kind: 'item',
      id: 'item-' + item.id,
      item
    }))
    return [...matchedHeroes, ...matchedAugments, ...matchedItems, ...matchedSettings].slice(0, 20)
  }, [query, heroes, augments, indexedItems])
  const inspectedItem = inspectedItemId ? items[inspectedItemId] : undefined

  useEffect(() => {
    setActiveIndex(0)
  }, [query])

  useEffect(() => {
    if (open) {
      itemRefs.current[activeIndex]?.scrollIntoView({ block: 'nearest' })
    }
  }, [open, activeIndex])

  const executeEntry = (entry: CommandEntry | undefined): void => {
    if (!entry) return
    if (entry.kind === 'item') {
      setInspectedItemId(entry.item.id)
      return
    }
    onOpenChange(false)
    if (entry.kind === 'hero') {
      onSelectHero(entry.hero.id)
    } else if (entry.kind === 'augment') {
      onSelectAugment(entry.augment.id)
    } else if (entry.kind === 'setting') {
      onSelectSetting(entry.section)
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIndex((prev) => (results.length === 0 ? 0 : (prev + 1) % results.length))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIndex((prev) =>
        results.length === 0 ? 0 : (prev - 1 + results.length) % results.length
      )
    } else if (e.key === 'Enter') {
      e.preventDefault()
      executeEntry(results[activeIndex])
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen, details) => {
        if (!nextOpen && inspectedItemId && details.reason === 'escape-key') {
          details.cancel()
          setInspectedItemId(null)
          inputRef.current?.focus()
          return
        }
        onOpenChange(nextOpen)
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="max-w-xl p-0"
        onKeyDownCapture={(event) => {
          if (inspectedItemId && (event.key === 'Escape' || event.key === 'Backspace')) {
            event.preventDefault()
            event.stopPropagation()
            setInspectedItemId(null)
            inputRef.current?.focus()
          }
        }}
      >
        <DialogTitle className="sr-only">全局速查命令面板</DialogTitle>
        <DialogDescription className="sr-only">
          输入中文或拼音首字母快速检索英雄攻略、海克斯符文、装备详情或设置项
        </DialogDescription>

        <div className="flex items-center gap-2.5 px-3.5 py-2 border-b border-border bg-[#09101d]">
          <Search className="size-4 text-primary shrink-0" />
          <Input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setInspectedItemId(null)
            }}
            onKeyDown={inspectedItem ? undefined : handleKeyDown}
            placeholder="秒搜英雄 / 海克斯 / 装备 / 设置项（支持拼音首字母，如 gl、zghs、wjzr、热键）..."
            className="h-7 flex-1 border-0 bg-transparent px-0 py-0 text-xs shadow-none focus-visible:ring-0 select-text"
          />
          <Badge variant="outline">{inspectedItem ? 'Esc 返回' : 'Esc 关闭'}</Badge>
        </div>

        <div className="max-h-[min(24rem,56vh)] overflow-y-auto overscroll-contain p-1.5 flex flex-col gap-0.5">
          {inspectedItem ? (
            <CommandItemDetail
              key={inspectedItem.id}
              item={inspectedItem}
              items={items}
              itemRecipes={itemRecipes}
              onInspect={setInspectedItemId}
              onBack={() => {
                setInspectedItemId(null)
                inputRef.current?.focus()
              }}
            />
          ) : results.length === 0 ? (
            <div className="py-10 text-center text-xs text-muted-foreground">
              未找到与「{query}」匹配的英雄、海克斯、装备或设置项
            </div>
          ) : (
            results.map((entry, idx) => {
              const selected = idx === activeIndex
              return (
                <button
                  key={entry.id}
                  data-command-kind={entry.kind}
                  ref={(el) => {
                    itemRefs.current[idx] = el
                  }}
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => executeEntry(entry)}
                  className={`w-full rounded-md px-3 py-2 flex items-center justify-between gap-3 text-left cursor-pointer transition ${
                    selected ? 'bg-[#17263e] text-foreground' : 'text-[#c8c1b2] hover:bg-[#111b2c]'
                  }`}
                >
                  {entry.kind === 'hero' && (
                    <>
                      <div className="flex items-center gap-2.5 min-w-0">
                        <img
                          src={entry.hero.avatarUrl}
                          alt=""
                          className="size-7 rounded border border-primary/40 shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                            <span className="truncate">{entry.hero.name}</span>
                            <span
                              className={`text-2xs px-1 rounded border ${
                                TIER_STYLE[entry.hero.tier]
                              }`}
                            >
                              {entry.hero.tier}
                            </span>
                          </div>
                          <div className="text-2xs text-muted-foreground truncate">
                            {entry.hero.title} · 胜率{' '}
                            {(entry.hero.smoothedWinRate * 100).toFixed(1)}%
                          </div>
                        </div>
                      </div>
                      <Badge variant="secondary">
                        <Compass />
                        英雄图鉴
                      </Badge>
                    </>
                  )}

                  {entry.kind === 'augment' && (
                    <>
                      <div className="flex items-center gap-2.5 min-w-0">
                        {entry.augment.iconUrl ? (
                          <img
                            src={entry.augment.iconUrl}
                            alt=""
                            className="size-7 rounded bg-black/50 p-0.5 border border-white/15 shrink-0"
                          />
                        ) : (
                          <div className="size-7 rounded bg-black/40 shrink-0" />
                        )}
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                            <span className="truncate">{entry.augment.name}</span>
                            <span
                              className={`text-2xs px-1 rounded border ${
                                RARITY_BADGE[entry.augment.rarity]
                              }`}
                            >
                              {RARITY_LABEL[entry.augment.rarity]}
                            </span>
                          </div>
                          <div className="text-2xs text-muted-foreground truncate">
                            {entry.augment.desc}
                          </div>
                        </div>
                      </div>
                      <Badge variant="cyan">
                        <BookMarked />
                        海克斯反查
                      </Badge>
                    </>
                  )}

                  {entry.kind === 'item' && (
                    <>
                      <div className="flex items-center gap-2.5 min-w-0">
                        {entry.item.iconUrl && (
                          <img
                            src={entry.item.iconUrl}
                            alt=""
                            className="size-7 rounded border border-white/15 shrink-0"
                          />
                        )}
                        <div className="min-w-0">
                          <div className="text-xs font-semibold flex items-center gap-1.5">
                            <span className="truncate">{entry.item.name}</span>
                            <span className="text-2xs text-muted-foreground">
                              {entry.item.category === 'complete_equipment' ? '成装' : '小件'}
                            </span>
                            <span className="text-2xs text-primary">{entry.item.totalGold} 金</span>
                          </div>
                          <p className="text-2xs text-muted-foreground truncate">
                            {entry.item.brief || entry.item.fullDesc}
                          </p>
                        </div>
                      </div>
                      <Badge variant="cyan">装备详情</Badge>
                    </>
                  )}

                  {entry.kind === 'setting' && (
                    <>
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="size-7 rounded bg-[#101c30] border border-border flex items-center justify-center shrink-0 text-primary">
                          <Settings className="size-3.5" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-foreground truncate">
                            {entry.title}
                          </div>
                          <div className="text-2xs text-muted-foreground truncate">
                            {entry.subtitle}
                          </div>
                        </div>
                      </div>
                      <Badge variant="outline">跳转设置</Badge>
                    </>
                  )}
                </button>
              )
            })
          )}
        </div>

        <div className="px-3.5 py-2 border-t border-border bg-[#090f1a] flex items-center justify-between text-2xs text-muted-foreground">
          <div className="flex items-center gap-3">
            <span>↑↓ 选择条目</span>
            <span className="inline-flex items-center gap-1">
              <CornerDownLeft className="size-3" /> 回车直达
            </span>
          </div>
          <span>支持全拼与首字母检索</span>
        </div>
      </DialogContent>
    </Dialog>
  )
}
