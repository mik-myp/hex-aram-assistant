import { analyzeTeamComposition } from './teamCompAnalyzer'
import { augmentEffect } from './augmentItemRules'
import { trackBuildPath } from './buildPathTracker'
import { completedItemIds } from './itemConstraints'
import type { BuildRouteDecision, EffectiveBuildStyle, GameLiveState, HeroMeta, SeedBundle } from '@shared/types'
import { AD_CASTER_HERO_IDS, availableBuildStyles, defaultBuildStyle, routeId, routeItems,
  ROUTE_LABELS, supportsApRoute, routePlaystyleTip } from './buildProfiles'
import { itemFitsStyle } from '../data/boundItemSelection'

export function inferItemCommitment(bundle: SeedBundle, itemIds: string[]) {
  const counts = { builtTankCount: 0, builtSupportCount: 0, builtApCount: 0, builtAdCritCount: 0,
    builtOnHitCount: 0, builtBurnCount: 0, builtAdCasterCount: 0 }
  for (const id of itemIds) {
    const item = bundle.items[id]
    // Components and consumables alone must not lock the player into a full build.
    if (!item || item.totalGold < 2000 || item.types.includes('Boots')) continue
    if (itemFitsStyle(bundle, id, 'TANK')) counts.builtTankCount++
    if (itemFitsStyle(bundle, id, 'SUPPORT')) counts.builtSupportCount++
    if (itemFitsStyle(bundle, id, 'AP')) counts.builtApCount++
    if (['3031', '3094', '3085', '3046', '3036', '3033', '6676', '3032', '6675'].includes(id)) counts.builtAdCritCount++
    if (['3153', '3124', '3302', '6672', '3091', '3115'].includes(id)) counts.builtOnHitCount++
    if (['6653', '2503', '3118'].includes(id)) counts.builtBurnCount++
    if (['3161', '6692', '3071', '3142', '3004', '3042'].includes(id)) counts.builtAdCasterCount++
  }
  return counts
}

function committedStyle(counts: ReturnType<typeof inferItemCommitment>): EffectiveBuildStyle | null {
  const ranked: Array<[EffectiveBuildStyle, number]> = [
    ['SUPPORT', counts.builtSupportCount],
    ['AP', counts.builtApCount], ['TANK', counts.builtTankCount],
    ['AD_ONHIT', counts.builtOnHitCount], ['AD_CRIT', counts.builtAdCritCount],
    ['AD_CASTER', counts.builtAdCasterCount]
  ]
  ranked.sort((a, b) => b[1] - a[1])
  return ranked[0][1] > 0 ? ranked[0][0] : null
}

function lockedStyle(hero: HeroMeta, selected: string | null | undefined): EffectiveBuildStyle | null {
  const explicit = availableBuildStyles(hero).find((s) => routeId(hero.id, s) === selected)
  if (explicit) return explicit
  if (!selected?.startsWith(`${hero.id}-`)) return null
  const legacy = selected.slice(hero.id.length + 1)
  const isTankHero = hero.damageType === 'TANK' || (hero.roles.includes('tank') && !hero.roles.includes('marksman'))
  const apPreferred = supportsApRoute(hero) && (hero.damageType !== 'AD' || hero.roles.includes('mage'))
  if (legacy === 'staple') return defaultBuildStyle(hero)
  if (legacy === 'tank') return 'TANK'
  if (legacy === 'onhit') return 'AD_ONHIT'
  if (legacy === 'haste') return AD_CASTER_HERO_IDS.has(hero.id) ? 'AD_CASTER' : defaultBuildStyle(hero)
  if (legacy === 'heal') return hero.roles.includes('support') ? 'SUPPORT' : 'TANK'
  if (legacy === 'mobility') return isTankHero && !hero.roles.includes('mage') ? 'TANK' : apPreferred ? 'AP' : 'AD_CRIT'
  if (legacy === 'burn') return apPreferred ? 'AP' : isTankHero ? 'TANK' : 'AD_CRIT'
  if (legacy === 'crit') return apPreferred ? 'AP' : 'AD_CRIT'
  return null
}

export function inferBuildRoute(bundle: SeedBundle, state: GameLiveState, hero: HeroMeta): BuildRouteDecision {
  const picked = state.pickedAugmentIds.map((id) => bundle.augments[id]).filter(Boolean)
  const ids = new Set(picked.map((a) => a.id))
  const text = picked.map((a) => a.name).join(' ')
  const ultimateSealed = /回归基本功/.test(text)
  const haste = picked.some((a) => a.tags.includes('haste'))
  const skill = ids.has('2087') || ids.has('3055') || haste
  const ultimate = !ultimateSealed && (ids.has('3055') || /终极刷新|终极唤醒|奥术公理/.test(text))
  const apSignal = ids.has('1205') || ids.has('1030') || /巫师式思考|超凡邪恶|沃格勒特的巫师帽/.test(text)
  const adConversion = /魔法转物理/.test(text)
  const defaultStyle = defaultBuildStyle(hero)
  let proposed = defaultStyle
  const evidence: string[] = []
  if (apSignal && supportsApRoute(hero) && !adConversion && !(hero.id === '22' && ultimateSealed)) {
    proposed = 'AP'
    evidence.push('法强／属性转换机制与英雄法术路线相容')
  } else if (skill && AD_CASTER_HERO_IDS.has(hero.id)) {
    proposed = 'AD_CASTER'
    evidence.push('技能急速或技能刷新支持技能／控制循环，不等同于法强增益')
  } else if (picked.some((a) => a.tags.includes('onhit')) && hero.roles.includes('marksman')) {
    proposed = 'AD_ONHIT'
    evidence.push('已选普攻特效机制，优先持续普攻路线')
  }
  const effects = state.pickedAugmentIds.map(id => augmentEffect(bundle, id))
  const transformation = effects.find(effect => effect.shiftsStyleTo)?.shiftsStyleTo
  if (transformation) { proposed = transformation; evidence.push('已选属性转换海克斯重心') }
  const team = analyzeTeamComposition(bundle, state, hero.id)
  let teamShift = false
  if (!transformation && ['22', '110', '81', '145', '10', '96', '24', '17'].includes(hero.id)) {
    if (team.allyApCount >= 4 && routeItems('AD_ONHIT', hero, bundle).length) {
      proposed = 'AD_ONHIT'; teamShift = true; evidence.push('我方实时 4+ AP，混伤英雄补充 AD/特效')
    } else if (team.allyAdCount >= 4 && routeItems('AP', hero, bundle).length && supportsApRoute(hero)) {
      proposed = 'AP'; teamShift = true; evidence.push('我方实时 4+ AD，混伤英雄补充法伤')
    }
  }
  const path = trackBuildPath(bundle, state, hero.id, state.buildPathId)
  const counts = inferItemCommitment(bundle, state.currentItemIds)
  const fromItems = committedStyle(counts)
  const manual = lockedStyle(hero, state.selectedArchetypeId)
  const earlyTransform = evidence.length > 0 && completedItemIds(bundle, state.currentItemIds).length < 2
  const style = manual || (earlyTransform ? proposed : fromItems || path?.style || proposed)
  const source = manual ? 'manual' : earlyTransform ? teamShift ? 'team' : 'augments' : fromItems ? 'items' : path ? 'items' : evidence.length ? 'augments' : 'hero-default'
  const tempo = style === 'TANK' ? 'frontline' : style === 'SUPPORT' ? 'support'
    : ultimate || (hero.id === '22' && style === 'AP' && !ultimateSealed) ? 'ultimate'
      : style === 'AP' || style === 'AD_CASTER' ? 'abilities' : 'attacks'
  let warning: string | null = completedItemIds(bundle, state.currentItemIds).length >= 2 && fromItems && fromItems !== (manual || proposed)
    ? '已有成装投入，转型需承担金币与装备栏成本；自动建议优先沿用现有装备' : null
  if (hero.id === '22' && style === 'AP') {
    warning = [warning, 'AP 收益集中于大招；E 为侦查，技能流不等于所有技能都受法强强化'].filter(Boolean).join('；')
  }
  if (ultimateSealed) warning = [warning, '回归基本功已封禁 R，不能采用大招控制循环'].filter(Boolean).join('；')
  return {
    id: routeId(hero.id, style), style, tempo,
    title: `${ROUTE_LABELS[style]}${tempo === 'ultimate' ? ' · 大招控制' : ''}`,
    source,
    evidence: source === 'manual' ? ['玩家手动锁定路线（机制规则，非组合胜率）']
      : source === 'items' ? ['已有成装形成路线投入', ...evidence]
        : evidence.length ? [...evidence, '机制推断，尚无此组合的联合胜率验证']
          : ['英雄默认定位；可随已确认海克斯调整'],
    warning,
    playstyleTip: ultimateSealed ? 'R 已封禁，请围绕可用的基础技能与普攻安排打法，避免按大招路线投入'
      : routePlaystyleTip(hero.id, style),
    itemIds: path && path.style === style ? [...path.coreItems, ...path.laterItems.map(row => row.itemId)]
      : routeItems(style, hero, bundle).filter((id) => Boolean(bundle.items[id])),
    bootId: path && path.style === style && path.boots[0] ? path.boots[0] : style === 'AD_CASTER' || (style === 'AP' && skill) ? '3158'
      : style === 'AP' ? '3020' : style.startsWith('AD_') ? '3006' : '3158'
  }
}
