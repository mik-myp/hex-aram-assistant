import { analyzeTeamComposition } from './teamCompAnalyzer'
import { augmentEffect } from './augmentItemRules'
import { trackBuildPath } from './buildPathTracker'
import {
  canRecommendItem,
  completedItemIds,
  isBootlessHero,
  itemConstraint
} from './itemConstraints'
import type {
  BuildRouteDecision,
  EffectiveBuildStyle,
  GameLiveState,
  HeroMeta,
  SeedBundle
} from '@shared/types'
import {
  archetypeBuildStyle,
  availableBuildStyles,
  defaultBuildStyle,
  routeId,
  routeItems,
  ROUTE_LABELS,
  supportsApRoute,
  routePlaystyleTip
} from './buildProfiles'
import { itemFitsStyle } from '../data/boundItemSelection'
import { resolveStyleBoots } from '../data/archetypeBuilder'
import { measuredTeamAlternative, suggestBuildPivot } from './buildPivotSignals'
import { AD_CASTER_HERO_IDS } from './buildProfiles'
import { effectiveBuildPathStyle, isDerivedBuildPath } from './heroItemPool'

/**
 * Strictly directional starter/component items that unambiguously signal a player's intended build
 * direction at 0 completed items. Universal pieces (boots, potions, Tear, Sheen, Ruby Crystal,
 * Kindlegem, basic Long Sword/Amp Tome, 800g anti-heal components) are deliberately excluded.
 */
const DIRECTIONAL_STARTER_COMPONENTS: Readonly<Record<EffectiveBuildStyle, readonly string[]>> = {
  AP: ['3802', '3112', '3145', '1058', '1026', '2508', '3108', '4630', '3113', '3191', '4632'],
  AD_CRIT: ['1038', '1018', '6670', '3086', '3144', '3184'],
  // Recurve Bow (1043) builds into AP Nashor's Tooth (3115) and Crit Runaan's (3085) — never treat it as AD_ONHIT-only.
  AD_ONHIT: ['3051'],
  AD_CASTER: ['3134', '2020', '3133', '3077', '3044', '3177'],
  TANK: ['2051', '1011', '6660', '3211', '3082', '1031', '1057', '3024', '3801'],
  SUPPORT: ['3114', '4642']
}

export function inferStarterComponentIntent(
  bundle: SeedBundle,
  hero: HeroMeta,
  itemIds: readonly string[],
  defaultStyle: EffectiveBuildStyle
): { style: EffectiveBuildStyle; itemId: string; itemName: string } | null {
  if (completedItemIds(bundle, itemIds).length > 0) return null
  const styles = availableBuildStyles(hero, bundle)
  // Any component that builds into the hero's own default-style core items (e.g. Serrated Dirk
  // into Collector for Crit ADCs, Giant's Belt into Rylai's for AP mages, Aether Wisp into Ardent
  // Censer for enchanters) is building the default route, never pivoting away from it.
  const defaultCoreItems = new Set<string>(routeItems(defaultStyle, hero, bundle))
  for (const path of bundle.heroBuildPaths?.[hero.id] ?? []) {
    if (!isDerivedBuildPath(path) && effectiveBuildPathStyle(bundle, path) === defaultStyle) {
      for (const id of path.coreItems) defaultCoreItems.add(id)
    }
  }
  const defaultCoreComponents = new Set<string>()
  for (const coreId of defaultCoreItems) {
    for (const compId of bundle.itemRecipes?.[coreId]?.from ?? []) {
      defaultCoreComponents.add(compId)
    }
  }
  const votes = new Map<EffectiveBuildStyle, { count: number; itemId: string }>()
  for (const id of itemIds) {
    if (defaultCoreComponents.has(id)) continue
    for (const style of styles) {
      if (DIRECTIONAL_STARTER_COMPONENTS[style].includes(id)) {
        const prev = votes.get(style)
        votes.set(style, { count: (prev?.count ?? 0) + 1, itemId: prev?.itemId ?? id })
      }
    }
  }
  if (votes.size === 0) return null
  const ranked = [...votes.entries()].sort(
    (a, b) =>
      b[1].count - a[1].count || Number(b[0] === defaultStyle) - Number(a[0] === defaultStyle)
  )
  const [style, info] = ranked[0]
  // Only override default direction when the player explicitly bought an unambiguous directional piece
  if (style === defaultStyle) return null
  return {
    style,
    itemId: info.itemId,
    itemName: bundle.items[info.itemId]?.name ?? info.itemId
  }
}

export function inferItemCommitment(
  bundle: SeedBundle,
  itemIds: string[],
  defaultStyle?: EffectiveBuildStyle
) {
  const counts = {
    builtTankCount: 0,
    builtSupportCount: 0,
    builtApCount: 0,
    builtAdCritCount: 0,
    builtOnHitCount: 0,
    builtBurnCount: 0,
    builtAdCasterCount: 0
  }
  for (const id of itemIds) {
    const item = bundle.items[id]
    // Components, consumables, and all-stat quest rewards (e.g. Golden Spatula 994403)
    // must not lock the player into an unrelated full build style.
    if (!item || item.totalGold < 2000 || item.types.includes('Boots') || id === '994403') continue
    const rule = itemConstraint(bundle, id)
    const crit = rule.hasCrit || item.types.includes('CriticalStrike')
    const onHit =
      (rule.hasOnHit && item.types.includes('AttackSpeed')) || id === '3124' || id === '3091'
    if (['2501', '3053', '3748'].includes(id)) counts.builtTankCount++
    else if (['3181', '6631', '3078'].includes(id)) counts.builtAdCasterCount++
    else if (id === '6676' && defaultStyle === 'AD_CASTER') counts.builtAdCasterCount++
    else if (id === '126697' && defaultStyle === 'AD_CRIT') counts.builtAdCritCount++
    else if (id === '4005' && defaultStyle !== 'SUPPORT') counts.builtApCount++
    else if (id === '3083' && defaultStyle === 'SUPPORT') continue
    else if (id === '6333' && defaultStyle?.startsWith('AD_')) {
      if (defaultStyle === 'AD_CRIT') counts.builtAdCritCount++
      else if (defaultStyle === 'AD_ONHIT') counts.builtOnHitCount++
      else counts.builtAdCasterCount++
    } else if (id === '3085' && defaultStyle === 'AD_ONHIT') counts.builtOnHitCount++
    else if (['3072', '3139'].includes(id)) counts.builtAdCritCount++
    else if (id === '123430' && defaultStyle !== 'AP') counts.builtAdCritCount++
    else if (id === '2510' && defaultStyle !== 'AP') counts.builtOnHitCount++
    else if (id === '3087' && defaultStyle === 'AP') continue
    else if (id === '3146' && defaultStyle?.startsWith('AD_')) counts.builtAdCasterCount++
    else if (itemFitsStyle(bundle, id, 'SUPPORT')) counts.builtSupportCount++
    else if (itemFitsStyle(bundle, id, 'AP')) counts.builtApCount++
    else if (itemFitsStyle(bundle, id, 'TANK')) counts.builtTankCount++
    else if (crit) counts.builtAdCritCount++
    else if (onHit) counts.builtOnHitCount++
    else if (
      itemFitsStyle(bundle, id, 'AD_CASTER') &&
      item.types.some((type) =>
        ['AbilityHaste', 'CooldownReduction', 'ArmorPenetration'].includes(type)
      )
    )
      counts.builtAdCasterCount++
    if (item.types.includes('Burn') || /灼烧|burn/i.test(item.fullDesc)) counts.builtBurnCount++
  }
  return counts
}

function committedStyle(
  counts: ReturnType<typeof inferItemCommitment>,
  defaultStyle?: EffectiveBuildStyle
): EffectiveBuildStyle | null {
  const ranked: Array<[EffectiveBuildStyle, number]> = [
    ['SUPPORT', counts.builtSupportCount],
    ['AP', counts.builtApCount],
    ['TANK', counts.builtTankCount],
    ['AD_ONHIT', counts.builtOnHitCount],
    ['AD_CRIT', counts.builtAdCritCount],
    ['AD_CASTER', counts.builtAdCasterCount]
  ]
  ranked.sort(
    (a, b) => b[1] - a[1] || Number(b[0] === defaultStyle) - Number(a[0] === defaultStyle)
  )
  return ranked[0][1] > 0 ? ranked[0][0] : null
}

function lockedStyle(
  hero: HeroMeta,
  bundle: SeedBundle,
  selected: string | null | undefined
): EffectiveBuildStyle | null {
  const styles = availableBuildStyles(hero, bundle)
  const explicit = styles.find((s) => routeId(hero.id, s) === selected)
  if (explicit) return explicit
  const variant = bundle.heroBuildPaths?.[hero.id]?.find(
    (path) => path.id === selected && !isDerivedBuildPath(path)
  )
  if (variant) return effectiveBuildPathStyle(bundle, variant)
  if (!selected?.startsWith(`${hero.id}-`)) return null
  const legacy = selected.slice(hero.id.length + 1)
  if (legacy === 'staple') return defaultBuildStyle(hero, bundle)
  if (legacy.startsWith('derived-')) {
    const derivedStyle = legacy.slice('derived-'.length).toUpperCase().replaceAll('-', '_')
    const matchedStyle = styles.find((s) => s === derivedStyle)
    if (matchedStyle) return matchedStyle
  }
  if (['crit', 'tank', 'burn', 'haste', 'onhit', 'heal', 'mobility'].includes(legacy)) {
    return archetypeBuildStyle(hero, bundle, legacy)
  }
  return null
}

export function inferBuildRoute(
  bundle: SeedBundle,
  state: GameLiveState,
  hero: HeroMeta
): BuildRouteDecision {
  const picked = state.pickedAugmentIds.map((id) => bundle.augments[id]).filter(Boolean)
  const ids = new Set(picked.map((a) => a.id))
  const text = picked.map((a) => a.name).join(' ')
  const ultimateSealed = ids.has('1004') || /回归基本功/.test(text)
  const ultimate = !ultimateSealed && (ids.has('3055') || /终极刷新|终极唤醒|奥术公理/.test(text))
  const skill = ids.has('2087') || (!ultimateSealed && ids.has('3055')) || ultimate
  const apSignal =
    ids.has('1205') || ids.has('1030') || /巫师式思考|超凡邪恶|沃格勒特的巫师帽/.test(text)
  const adConversion = /魔法转物理/.test(text)
  const defaultStyle = defaultBuildStyle(hero, bundle)
  const styles = availableBuildStyles(hero, bundle)
  let proposed = defaultStyle
  const evidence: string[] = []
  if (
    apSignal &&
    supportsApRoute(hero, bundle) &&
    !adConversion &&
    !(hero.id === '22' && ultimateSealed)
  ) {
    proposed = 'AP'
    evidence.push('法强／属性转换机制与英雄法术路线相容')
  } else if (
    skill &&
    (AD_CASTER_HERO_IDS.has(hero.id) ||
      (bundle.heroBuildPaths?.[hero.id] ?? []).some(
        (path) =>
          !isDerivedBuildPath(path) &&
          effectiveBuildPathStyle(bundle, path) === 'AD_CASTER' &&
          path.games >= 500
      ))
  ) {
    proposed = 'AD_CASTER'
    evidence.push('明确技能／大招强化核心支持技能控制循环，不等同于法强增益')
  } else if (
    picked.some((a) =>
      ['双刀流', '台风', '双发快射', '点亮他们！', '虚幻武器', '嗡嗡怪兽'].includes(a.name)
    ) &&
    styles.includes('AD_ONHIT') &&
    (defaultStyle === 'AD_ONHIT' ||
      (bundle.heroBuildPaths?.[hero.id] ?? []).some(
        (path) =>
          !isDerivedBuildPath(path) &&
          effectiveBuildPathStyle(bundle, path) === 'AD_ONHIT' &&
          path.games >= 3000
      ) ||
      (defaultStyle === 'AD_CRIT' &&
        (bundle.heroBuildPaths?.[hero.id] ?? []).some(
          (path) =>
            effectiveBuildPathStyle(bundle, path) === 'AD_ONHIT' &&
            path.games >= Math.max(3000, hero.games * 0.08)
        )))
  ) {
    proposed = 'AD_ONHIT'
    evidence.push('已选普攻特效机制，优先持续普攻路线')
  }
  const transformId = [...state.pickedAugmentIds]
    .reverse()
    .find((id) => augmentEffect(bundle, id).shiftsStyleTo)
  const transformation = transformId ? augmentEffect(bundle, transformId).shiftsStyleTo : undefined
  if (transformation) {
    proposed = transformation
    evidence.push('已选属性转换海克斯重心')
  }
  const team = analyzeTeamComposition(bundle, state, hero.id)
  let teamShift = false
  const completed = completedItemIds(bundle, state.currentItemIds)
  const apPath = measuredTeamAlternative(bundle, hero.id, 'AP')
  const adPath = measuredTeamAlternative(bundle, hero.id, 'AD')
  if (!transformation && !evidence.length && completed.length === 0) {
    if (team.allyApCount >= 4 && adPath) {
      proposed = adPath.style
      teamShift = true
      evidence.push('我方实时 4+ AP，采用英雄高样本 AD 路径补位')
    } else if (team.allyAdCount >= 4 && apPath && defaultStyle !== 'AP') {
      // Tank/AP hybrids are also eligible: a tank path must not hide a measured AP alternative.
      proposed = 'AP'
      teamShift = true
      evidence.push('我方实时 4+ AD，采用英雄高样本 AP 路径补充法伤')
    }
  }
  const selectedPath = bundle.heroBuildPaths?.[hero.id]?.find(
    (path) => path.id === state.selectedArchetypeId && !isDerivedBuildPath(path)
  )
  const path = selectedPath
    ? { ...selectedPath, style: effectiveBuildPathStyle(bundle, selectedPath) }
    : trackBuildPath(bundle, state, hero.id, state.buildPathId)
  const counts = inferItemCommitment(bundle, state.currentItemIds, defaultStyle)
  const fromItems = committedStyle(counts, defaultStyle)
  const starterIntent =
    completed.length === 0
      ? inferStarterComponentIntent(bundle, hero, state.currentItemIds, defaultStyle)
      : null
  // A derived path cannot turn ambiguous equipment into evidence for an unrelated style.
  const investedPath =
    completed.length > 0 &&
    path &&
    (!isDerivedBuildPath(path) || path.style === defaultStyle || path.style === fromItems)
      ? path
      : null
  const manual = lockedStyle(hero, bundle, state.selectedArchetypeId)
  const earlyTransform = evidence.length > 0 && completed.length < 2
  // When the player already bought an unambiguous directional starter (e.g. Lost Chapter on Ashe/Malphite)
  // before any strong augment conversion, follow their zero-click shopping intent immediately.
  const followStarter = Boolean(starterIntent && !manual && !transformation && !earlyTransform)
  const style =
    manual ||
    transformation ||
    (earlyTransform
      ? proposed
      : followStarter && starterIntent
        ? starterIntent.style
        : fromItems || investedPath?.style || proposed)
  const source = manual
    ? 'manual'
    : transformation
      ? 'transformation'
      : earlyTransform
        ? teamShift
          ? 'team'
          : 'augments'
        : followStarter || fromItems || investedPath
          ? 'items'
          : evidence.length
            ? 'augments'
            : 'hero-default'
  if (followStarter && starterIntent) {
    evidence.push(
      `已随出门/散件【${starterIntent.itemName}】切至 ${ROUTE_LABELS[starterIntent.style]}`
    )
  }
  const tempo =
    style === 'TANK'
      ? 'frontline'
      : style === 'SUPPORT'
        ? 'support'
        : ultimate || (hero.id === '22' && style === 'AP' && !ultimateSealed)
          ? 'ultimate'
          : style === 'AP' || style === 'AD_CASTER'
            ? 'abilities'
            : 'attacks'
  let warning: string | null =
    completed.length >= 2 && fromItems && fromItems !== (manual || proposed)
      ? '已有成装投入，转型需承担金币与装备栏成本；自动建议优先沿用现有装备'
      : null
  if (transformation && !manual && completed.length >= 2)
    warning = `已检测到【${bundle.augments[transformId ?? '']?.name ?? '属性转换'}】转型，保留已有成装，后续空位按新方向补齐（满格后再考虑替换）`
  if (hero.id === '22' && style === 'AP') {
    warning = [warning, 'AP 收益集中于大招；E 为侦查，技能流不等于所有技能都受法强强化']
      .filter(Boolean)
      .join('；')
  }
  if (ultimateSealed)
    warning = [warning, '回归基本功已封禁 R，不能采用大招控制循环'].filter(Boolean).join('；')
  const itemIds: string[] = []
  const candidates =
    path?.style === style
      ? [
          ...path.coreItems,
          ...path.laterItems.map((row) => row.itemId),
          ...routeItems(style, hero, bundle)
        ]
      : routeItems(style, hero, bundle)
  for (const id of candidates) {
    if (
      !itemIds.includes(id) &&
      canRecommendItem(bundle, { ...state, myHeroId: hero.id }, id, itemIds)
    )
      itemIds.push(id)
    if (itemIds.length >= 5) break
  }
  return {
    pivotSuggestion: suggestBuildPivot(bundle, state, hero, style, apSignal && !adConversion),
    id: routeId(hero.id, style),
    style,
    tempo,
    title: `${ROUTE_LABELS[style]}${tempo === 'ultimate' ? ' · 大招控制' : ''}`,
    source,
    evidence:
      source === 'manual'
        ? ['玩家手动锁定路线（机制规则，非组合胜率）']
        : source === 'items'
          ? ['已有成装形成路线投入', ...evidence]
          : evidence.length
            ? [...evidence, '机制推断，尚无此组合的联合胜率验证']
            : ['英雄默认定位；可随已确认海克斯调整'],
    warning,
    playstyleTip: ultimateSealed
      ? 'R 已封禁，请围绕可用的基础技能与普攻安排打法，避免按大招路线投入'
      : [
          routePlaystyleTip(hero.id, style),
          !teamShift && (team.allyAdCount >= 4 || team.allyApCount >= 4)
            ? '我方伤害结构单一，可在有真实样本支撑时手动选择副路线补位；已有成装继续保留'
            : ''
        ]
          .filter(Boolean)
          .join('；'),
    itemIds,
    bootId: isBootlessHero(hero.id)
      ? ''
      : (resolveStyleBoots(
          bundle,
          hero,
          style,
          path && path.style === style ? path.boots : undefined,
          Boolean(source === 'manual' && path && path.id === state.selectedArchetypeId)
        )[0] ??
        (style === 'AD_CASTER' || (style === 'AP' && skill)
          ? '3158'
          : style === 'AP'
            ? '3020'
            : style === 'TANK'
              ? '3111'
              : style.startsWith('AD_')
                ? '3006'
                : '3158'))
  }
}
