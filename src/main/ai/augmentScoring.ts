import { buildHeroDetailGuide } from '../data/synergyEngine'
import type {
  ArchetypeCard,
  AugmentMeta,
  GameLiveState,
  HeroDetailGuide,
  SeedBundle,
  SituationalAugmentEval,
  ThreatRadar
} from '@shared/types'
import {
  evaluateSpecialConflicts,
  findGoldenAugmentCombo
} from './augmentCombos'
import { analyzeMatchContext, type GlobalMatchContext } from './matchContext'
import { inferBuildRoute } from './playstyleEngine'
import { selectBoundFirstItem } from '../data/boundItemSelection'

const CROSS_TAG_SYNERGY: Record<string, string[]> = {
  crit: ['haste', 'onhit'],
  burn: ['haste', 'tank'],
  haste: ['burn', 'crit', 'heal', 'shield'],
  tank: ['heal', 'shield', 'burn'],
  heal: ['tank', 'shield', 'haste'],
  shield: ['tank', 'heal', 'haste'],
  onhit: ['crit', 'mobility'],
  mobility: ['onhit', 'crit']
}

interface ScoreFactor {
  deltaPoints: number
  tag?: string
  reason: string
  priority: number
}

function classifyCardTraits(meta: AugmentMeta) {
  const text = `${meta.name} ${meta.desc}`
  const tags = meta.tags
  return {
    text,
    isExplosiveYolo:
      tags.includes('crit') ||
      tags.includes('onhit') ||
      /玻璃大炮|珠光|巨人杀手|双刀|瞄准镜|科学狂人|利刃华尔兹|核弹|毁灭|暴击/.test(text),
    isFragilePenalty: /玻璃大炮/.test(meta.name),
    isTankBuster:
      tags.includes('burn') ||
      tags.includes('onhit') ||
      /巨人杀手|侵蚀|腐蚀|真实伤害|炼狱导管|最大生命值(?:的)?(?:额外)?(?:魔法|物理|真实)?伤害|百分比(?:最大)?生命/.test(
        text
      ),
    isAntiDive:
      tags.includes('shield') ||
      tags.includes('heal') ||
      /无敌|金身|护盾|韧性|定身|歌利亚|泰坦|复活|减伤/.test(text),
    isSustainAntiPoke:
      tags.includes('heal') ||
      tags.includes('shield') ||
      tags.includes('mobility') ||
      /回复|吸血|治疗|护盾|雪球|突进|海洋/.test(text),
    isTormentCard:
      tags.includes('burn') ||
      tags.includes('haste') ||
      tags.includes('tank') ||
      tags.includes('heal') ||
      /冰|减速|灼烧|循环|折磨|心之钢|歌利亚|不灭|海洋/.test(text),
    isScalingQuest: /任务|层数|永久|无限叠加|心之钢|金币|发育|每击杀|每参与/.test(text),
    isTankCard: tags.includes('tank') || /最大生命|护甲|魔抗|体型|歌利亚|心之钢/.test(text),
    isApFriendly: tags.includes('burn') || tags.includes('haste') || /法术强度|技能暴击|珠光/.test(text),
    isAdFriendly: tags.includes('onhit') || tags.includes('crit') || /攻击速度|攻击力|射程|普攻/.test(text)
  }
}

export interface AugmentScoringOptions {
  activeArchetype?: ArchetypeCard | null
  favoriteAugmentIds?: string[]
  blacklistedAugmentIds?: string[]
  includeRoutePreview?: boolean
}

export function evaluateSituationalAugments(
  bundle: SeedBundle,
  state: GameLiveState,
  heroId: string,
  threat: ThreatRadar,
  candidateIds: string[],
  precomputedGuide?: HeroDetailGuide | null,
  precomputedCtx?: GlobalMatchContext,
  options?: AugmentScoringOptions
): SituationalAugmentEval[] {
  const guide = precomputedGuide ?? buildHeroDetailGuide(bundle, heroId)
  if (!guide) return []

  const ctx = precomputedCtx ?? analyzeMatchContext(bundle, state, heroId)
  const statMap = new Map(guide.augments.map((s) => [s.augmentId, s]))
  const slotByAugId = new Map(state.cardSlots.map((cs) => [cs.augmentId, cs.slotIndex]))
  const pickedMetas = ctx.pickedMetas
  const bossHero = ctx.fedBossHero
  const activeArchetype = options?.activeArchetype ?? null
  const archCoreSet = new Set(activeArchetype?.coreAugmentIds || [])
  const archTag = activeArchetype ? activeArchetype.id.split('-').pop() || '' : ''
  const favAugSet = new Set(options?.favoriteAugmentIds || [])
  const banAugSet = new Set(options?.blacklistedAugmentIds || [])

  const rawEvals = candidateIds
    .map((augId): Omit<SituationalAugmentEval, 'isRecommendedPick'> | null => {
      const meta = bundle.augments[augId]
      if (!meta) return null

      const row = statMap.get(augId)
      const stat = row && row.games > 0 && Number.isFinite(row.smoothedWinRate) ? row : undefined
      const statistics = stat ? { games: stat.games, wins: stat.wins,
        observedWinRate: stat.rawWinRate, smoothedWinRate: stat.smoothedWinRate,
        deltaFromHero: stat.deltaWinRate, lowSample: stat.lowSample } : null
      const traits = classifyCardTraits(meta)
      const baseline = (stat?.smoothedWinRate ?? guide.hero.smoothedWinRate) * 100
      const deltaWr = stat?.deltaWinRate ?? 0
      const factors: ScoreFactor[] = []
      if (!stat) {
        factors.push({ deltaPoints: -0.8, reason: '暂无有效单卡统计，仅用英雄基准与机制规则排序', priority: 95 })
        if ((ctx.effectiveStyle === 'TANK' && traits.isTankCard) ||
          (ctx.effectiveStyle === 'AP' && traits.isApFriendly) ||
          (ctx.effectiveStyle.startsWith('AD_') && traits.isAdFriendly))
          factors.push({ deltaPoints: 0.8, reason: '机制与当前装备方向相容', priority: 30 })
      }
      let hasConflict = false
      let comboName: string | undefined
      const userPreference: 'favorite' | 'blacklisted' | undefined = favAugSet.has(augId)
        ? 'favorite'
        : banAugSet.has(augId)
          ? 'blacklisted'
          : undefined

      if (stat?.lowSample && deltaWr > 0.02) {
        factors.push({
          deltaPoints: -0.8,
          reason: `低样本(${stat.games}场)，仅保守修正推荐分，不改动观测胜率`,
          priority: 1
        })
      }

      // 1. Mechanic conflicts & wasted-stat checks
      const conflict = evaluateSpecialConflicts(pickedMetas, meta, guide.hero, ctx.isManalessHero)
      if (conflict) {
        hasConflict = conflict.hardConflict
        factors.push({
          deltaPoints: conflict.penaltyPoints,
          tag: conflict.tag,
          reason: conflict.reason,
          priority: conflict.hardConflict ? 100 : 85
        })
      }

      // 2. Golden pair combos (curated CN meta pairs) & tag synergy network
      if (!hasConflict && pickedMetas.length > 0) {
        const golden = findGoldenAugmentCombo(pickedMetas, meta)
        if (golden) {
          comboName = golden.comboName
          factors.push({
            deltaPoints: golden.bonusPoints,
            tag: `⚡ 组合·${golden.comboName}`,
            reason: golden.reason,
            priority: 88
          })
        } else {
          const directMatches = pickedMetas.filter((pm) =>
            pm.tags.some((t) => t !== 'general' && meta.tags.includes(t))
          )
          if (directMatches.length > 0) {
            const synBonus = Math.min(3, 1.8 + (directMatches.length - 1))
            const names = directMatches.map((m) => m.name).slice(0, 2).join('+')
            factors.push({
              deltaPoints: synBonus,
              tag: `🔗 联动${directMatches[0].name}`,
              reason: `深度联动已拿【${names}】成体系`,
              priority: 72
            })
          } else {
            const crossMatch = pickedMetas.find((pm) =>
              pm.tags.some((t) => (CROSS_TAG_SYNERGY[t] || []).some((ct) => meta.tags.includes(ct)))
            )
            if (crossMatch) {
              factors.push({
                deltaPoints: 1.2,
                tag: `🔗 配合${crossMatch.name}`,
                reason: `跨系协同已拿【${crossMatch.name}】`,
                priority: 52
              })
            }
          }
        }
      }

      // 2b. Player-chosen archetype alignment & personal wishlist/blacklist markers
      if (!hasConflict && activeArchetype) {
        if (archCoreSet.has(augId)) {
          factors.push({
            deltaPoints: 2.4,
            tag: `🎯 契合${activeArchetype.title.slice(0, 6)}`,
            reason: `当前所选流派【${activeArchetype.title}】的核心质变卡`,
            priority: 76
          })
        } else if (archTag && archTag !== 'staple' && meta.tags.includes(archTag)) {
          factors.push({
            deltaPoints: 1.5,
            reason: `贴合当前所选【${activeArchetype.title}】机制`,
            priority: 58
          })
        }
      }
      if (userPreference === 'favorite' && !hasConflict) {
        factors.push({ deltaPoints: 1.4, reason: '已加入个人心愿单收藏', priority: 57 })
      } else if (userPreference === 'blacklisted') {
        factors.push({
          deltaPoints: -2.5,
          tag: '⊘ 个人避坑名单',
          reason: '已加入你的个人避坑海克斯名单',
          priority: 75
        })
      }

      if (!hasConflict && ['manual', 'augments'].includes(ctx.route.source)) {
        const fits = ctx.effectiveStyle === 'AP' ? traits.isApFriendly
          : ctx.effectiveStyle === 'AD_CASTER' ? meta.tags.includes('haste')
            : ctx.effectiveStyle === 'TANK' ? traits.isTankCard
              : ctx.effectiveStyle === 'SUPPORT' ? meta.tags.some((t) => ['heal', 'shield', 'haste'].includes(t))
                : traits.isAdFriendly
        if (fits) factors.push({ deltaPoints: 1.6, tag: '契合当前路线',
          reason: `贴合【${ctx.route.title}】（机制规则）`, priority: 59 })
      }

      // 3. Live purchased-item trajectory alignment
      if (!hasConflict && ctx.inferredFromItems) {
        if (ctx.effectiveStyle === 'TANK' && ctx.builtTankCount >= 1 && traits.isTankCard) {
          factors.push({ deltaPoints: 2, tag: '🛡️ 契合已出肉装', reason: '已走坦克装路线，最大化生命/双抗联动', priority: 64 })
        } else if (ctx.effectiveStyle === 'AP' && ctx.builtBurnCount >= 1 && (meta.tags.includes('burn') || meta.tags.includes('haste'))) {
          factors.push({ deltaPoints: 2.2, tag: '🔥 放大灼烧出装', reason: '与已出灼烧/法强装备形成持续融化链', priority: 64 })
        } else if (ctx.effectiveStyle === 'AP' && ctx.builtApCount >= 1 && traits.isApFriendly) {
          factors.push({ deltaPoints: 1.8, tag: '✨ 契合已出法强装', reason: '本局已走 AP 输出路线，伤害收益放大', priority: 60 })
        } else if (ctx.effectiveStyle === 'SUPPORT' && ctx.builtSupportCount >= 1 && meta.tags.some((t) => ['heal', 'shield', 'haste'].includes(t))) {
          factors.push({ deltaPoints: 1.8, tag: '💚 契合已出辅助装', reason: '已走辅助续航装路线，治疗护盾收益放大', priority: 60 })
        } else if (ctx.effectiveStyle === 'AD_CASTER' && ctx.builtAdCasterCount >= 1 && (meta.tags.includes('haste') || traits.isAdFriendly)) {
          factors.push({ deltaPoints: 1.8, tag: '⚔️ 契合已出技能物理装', reason: '与已出技能冷却物理装高度契合', priority: 60 })
        } else if ((ctx.effectiveStyle === 'AD_CRIT' || ctx.effectiveStyle === 'AD_ONHIT') && (ctx.builtAdCritCount >= 1 || ctx.builtOnHitCount >= 1) && traits.isAdFriendly) {
          factors.push({ deltaPoints: 1.8, tag: '⚔️ 契合已出物理装', reason: '与已出暴击/攻速特效装高度契合', priority: 60 })
        } else if (ctx.effectiveStyle === 'TANK' && ctx.builtTankCount >= 2 && traits.isFragilePenalty) {
          factors.push({ deltaPoints: -2.8, tag: '⚠️ 与已出肉装背离', reason: '已出多件肉装，再拿脆皮增伤互相抵消', priority: 66 })
        }
      }

      // 4. Game phase (early scaling vs late immediate fight value)
      if (!hasConflict) {
        if (ctx.gamePhase === 'early' && traits.isScalingQuest) {
          factors.push({ deltaPoints: 1.6, tag: '📈 前期发育上限高', reason: `Lv${state.currentLevel} 早拿成长/任务卡，中后期收益拉满`, priority: 48 })
        } else if (ctx.gamePhase === 'late' && traits.isScalingQuest) {
          factors.push({ deltaPoints: -2.2, tag: '⏳ 后期难叠满', reason: `已到 Lv${state.currentLevel} 后期，慢热成长卡来不及发力`, priority: 58 })
        }
      }

      // 5. Global matchup & team-comp weighting
      if (!hasConflict) {
        if (threat.enemyTankCount >= 2 && traits.isTankBuster) {
          factors.push({
            deltaPoints: 2,
            tag: `🎯 克制敌方${threat.enemyTankCount}前排`,
            reason: `针对敌方 ${threat.enemyTankCount} 名坦克/肉装前排`,
            priority: 68
          })
        }

        if (bossHero) {
          const bossIsTank = bossHero.roles.includes('tank') || bossHero.damageType === 'TANK'
          const bossIsAssassinAd = bossHero.roles.includes('assassin') || bossHero.damageType === 'AD'
          if (bossIsTank && traits.isTankBuster) {
            factors.push({
              deltaPoints: 2.4,
              tag: `🎯 专治${threat.fedBossKills}杀${bossHero.name}`,
              reason: `针对敌方超神大肉【${bossHero.name}】`,
              priority: 74
            })
          } else if (bossIsAssassinAd && traits.isAntiDive) {
            factors.push({
              deltaPoints: 2.2,
              tag: `🎯 防${threat.fedBossKills}杀${bossHero.name}秒杀`,
              reason: `防敌方 ${threat.fedBossKills} 杀【${bossHero.name}】进场切杀`,
              priority: 74
            })
          } else if (bossIsAssassinAd && traits.isFragilePenalty) {
            factors.push({
              deltaPoints: -2.4,
              tag: `⚠️ 易被${bossHero.name}瞬秒`,
              reason: `敌方 ${threat.fedBossKills} 杀【${bossHero.name}】压制力极强，慎选减血卡`,
              priority: 82
            })
          }
        }

        if (threat.enemyDiveThreat >= 2) {
          if (traits.isFragilePenalty) {
            factors.push({
              deltaPoints: -2.6,
              tag: '⚠️ 易被刺客秒杀',
              reason: `敌方 ${threat.enemyDiveThreat} 名突脸，拿脆皮自损极易暴毙`,
              priority: 74
            })
          } else if (traits.isAntiDive) {
            factors.push({
              deltaPoints: 1.5,
              tag: '🛡️ 抗突脸容错高',
              reason: `面对敌方 ${threat.enemyDiveThreat} 突脸，大幅提升团战存活`,
              priority: 54
            })
          }
        }

        if (ctx.enemyPokeThreat >= 2 && traits.isSustainAntiPoke) {
          factors.push({
            deltaPoints: 1.6,
            tag: '💚 扛对面长手消耗',
            reason: `敌方 ${ctx.enemyPokeThreat} 长手 Poke，续航/开团容错大增`,
            priority: 56
          })
        }

        if (
          threat.enemyHealThreat >= 2 &&
          !traits.isFragilePenalty &&
          (meta.tags.includes('burn') || traits.isExplosiveYolo)
        ) {
          factors.push({ deltaPoints: 1.2, reason: '压制敌方高回复阵容，加快团战减员', priority: 44 })
        }

        if (ctx.allyHasNoTank && traits.isTankCard) {
          const canFrontline = ctx.effectiveStyle === 'TANK' || (ctx.route.source === 'hero-default' &&
            (guide.hero.roles.includes('tank') || guide.hero.roles.includes('fighter')))
          if (canFrontline) {
            factors.push({
              deltaPoints: 1.8,
              tag: '🤝 补全队前排抗伤',
              reason: '我方缺少前排，补坦度稳团战',
              priority: 55
            })
          }
        }

        if (ctx.allyApCount >= 3 && (meta.tags.includes('onhit') || /侵蚀|减抗/.test(traits.text))) {
          factors.push({
            deltaPoints: 1.6,
            tag: '🤝 破魔抗/混伤补位',
            reason: '缓解我方多 AP 怕敌方堆魔抗的困境',
            priority: 52
          })
        }

        if (traits.isFragilePenalty && deltaWr <= -0.02) {
          factors.push({ deltaPoints: -1.8, reason: '该英雄拿玻璃大炮胜率偏低', priority: 45 })
        }
      }

      const adjustment = factors.reduce((acc, f) => acc + f.deltaPoints, 0)
      const rankedFactors = [...factors].sort((a, b) => b.priority - a.priority)
      let primaryTag = rankedFactors.find((f) => f.tag)?.tag || ''
      const reasons = rankedFactors.map((f) => f.reason).filter((r, i, arr) => arr.indexOf(r) === i)

      if (!primaryTag) {
        if (deltaWr >= 0.03) primaryTag = '单卡观测表现较高'
        else if (deltaWr <= -0.03) primaryTag = '⚠️ 慎选陷阱'
        else primaryTag = stat?.verdictLabel || '机制参考 · 暂无统计'
      }

      if (reasons.length === 0) {
        reasons.push(
          `平滑后较英雄基准${deltaWr >= 0 ? '+' : ''}${(deltaWr * 100).toFixed(1)}个百分点，非选择收益`
        )
      }

      const previewRoute = options?.includeRoutePreview === false ? null : inferBuildRoute(bundle, {
        ...state, pickedAugmentIds: [...new Set([...state.pickedAugmentIds, augId])]
      }, guide.hero)
      const topBound = previewRoute && selectBoundFirstItem(stat?.boundItems, previewRoute.style, bundle)
      const effectiveVerdict = hasConflict ? 'TRAP' : stat?.verdict || 'B'

      return {
        augmentId: augId,
        slotIndex: slotByAugId.get(augId),
        hasConflict,
        statistics,
        rankingScore: Number((baseline + adjustment).toFixed(2)),
        ruleAdjustment: Number(adjustment.toFixed(2)),
        verdict: effectiveVerdict,
        verdictLabel: hasConflict ? '避坑 · 机制冲突' : stat?.verdictLabel || '可用',
        primaryTag,
        comboName,
        userPreference,
        situationReasons: reasons.slice(0, 2),
        routePreview: previewRoute ? { title: `若选【${meta.name}】：${hasConflict ? '与已有海克斯机制冲突' : previewRoute.title}`,
          itemIds: hasConflict ? [] : previewRoute.itemIds.slice(0, 3),
          reason: previewRoute.evidence.join('；'), warning: previewRoute.warning } : undefined,
        pivotItem: topBound
          ? { itemId: topBound.itemId, name: topBound.name, winRate: topBound.winRate }
          : undefined
      }
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)

  const sortedByScore = rawEvals.filter((ev) => !ev.hasConflict && ev.userPreference !== 'blacklisted')
    .sort((a, b) => b.rankingScore - a.rankingScore)
  const winnerId = sortedByScore[0]?.augmentId

  return rawEvals.map((ev) => ({
    ...ev,
    isRecommendedPick: rawEvals.length >= 2 && ev.augmentId === winnerId && !ev.hasConflict
  }))
}
