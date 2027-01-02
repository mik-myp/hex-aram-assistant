import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SITE_ORIGIN = 'https://hex.vectio.cc'

const RARITY_ORDER = [
  { key: 'prismatic', label: '棱彩阶强化', badge: '棱彩' },
  { key: 'gold', label: '黄金阶强化', badge: '黄金' },
  { key: 'silver', label: '白银阶强化', badge: '白银' }
]

const ROLE_LABELS = {
  mage: '法师',
  marksman: '射手',
  tank: '坦克',
  fighter: '战士',
  assassin: '刺客',
  support: '辅助'
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function toHeroSlug(alias, fallbackId) {
  const cleaned = String(alias || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return cleaned || `hero-${String(fallbackId || 'unknown').replace(/[^a-z0-9]/gi, '')}`
}

/**
 * Resolve an output path strictly inside `baseDir` using the supplied path implementation
 * (injectable for `path.win32` cross-platform testing).
 */
export function resolveSafeChildPath(baseDir, segments, pathImpl = path) {
  const root = pathImpl.resolve(baseDir)
  const target = pathImpl.resolve(root, ...segments)
  const rel = pathImpl.relative(root, target).replace(/\\/g, '/')
  if (!rel || rel === '..' || rel.startsWith('../') || pathImpl.isAbsolute(rel)) {
    throw new Error(`Refusing to write outside output root: ${segments.join('/')}`)
  }
  return target
}

function smoothWinRate(wins, games, prior = 0.5, k = 150) {
  if (!games || games <= 0) return prior
  return (wins + k * prior) / (games + k)
}

function formatPct(value) {
  return `${(value * 100).toFixed(1)}%`
}

function formatDeltaPct(delta) {
  const pct = (delta * 100).toFixed(1)
  return `${delta >= 0 ? '+' : ''}${pct}%`
}

function formatGames(games) {
  if (games >= 10000) return `${(games / 10000).toFixed(1)}万`
  if (games >= 1000) return `${(games / 1000).toFixed(1)}k`
  return String(games)
}

function computeHeroAugmentGroups(bundle, hero) {
  const rows = bundle.heroAugments?.[hero.id] ?? []
  const prior = typeof hero.smoothedWinRate === 'number' ? hero.smoothedWinRate : 0.5
  const byRarity = { prismatic: [], gold: [], silver: [] }
  for (const row of rows) {
    const [augmentId, games, wins] = row
    const meta = bundle.augments?.[augmentId]
    if (!meta || !byRarity[meta.rarity] || games < 30) continue
    const wr = smoothWinRate(wins, games, prior, 150)
    byRarity[meta.rarity].push({
      id: augmentId,
      name: meta.name,
      rarity: meta.rarity,
      games,
      winRate: wr,
      delta: wr - prior
    })
  }
  for (const key of Object.keys(byRarity)) {
    byRarity[key].sort((a, b) => b.winRate - a.winRate || b.games - a.games)
  }
  return byRarity
}

export function renderHeroPageHtml(bundle, hero, slug) {
  const patch = bundle.meta?.patch || '最新'
  const groups = computeHeroAugmentGroups(bundle, hero)
  const coreBuild = (bundle.coreBuilds?.[hero.id] ?? [])[0]
  const coreItems = (coreBuild?.items ?? [])
    .map((id) => bundle.items?.[id]?.name)
    .filter(Boolean)
    .slice(0, 5)
  const topShoe = hero.topShoes?.[0] ? bundle.items?.[hero.topShoes[0].itemId]?.name : null
  const roleText = (hero.roles ?? []).map((r) => ROLE_LABELS[r] || r).join(' / ') || '海斗英雄'
  const title = `${hero.name}（${hero.title}）海克斯大乱斗攻略 · 海克斯推荐与出装 | HexBuddy`
  const desc = `版本 ${patch} ${hero.name} 海克斯大乱斗（ARAM Mayhem）胜率 ${formatPct(hero.smoothedWinRate)}（${hero.tier}），包含棱彩/黄金/白银海克斯推荐、核心出装与技能加点参考。`
  const canonical = `${SITE_ORIGIN}/hero/${slug}/`

  const sectionsHtml = RARITY_ORDER.map(({ key, label, badge }) => {
    const list = groups[key].slice(0, 8)
    const rowsHtml = list.length
      ? list
          .map(
            (row, index) => `
          <tr>
            <td class="num">${index + 1}</td>
            <td class="name">${escapeHtml(row.name)}</td>
            <td class="num accent">${escapeHtml(formatPct(row.winRate))}</td>
            <td class="num ${row.delta >= 0 ? 'pos' : 'neg'}">${escapeHtml(formatDeltaPct(row.delta))}</td>
            <td class="num muted">${escapeHtml(formatGames(row.games))} 场</td>
          </tr>`
          )
          .join('')
      : `<tr><td colspan="5" class="muted">当前版本暂无足够样本</td></tr>`
    return `
      <section class="card" aria-label="${escapeHtml(label)}">
        <div class="card-head">
          <h2>${escapeHtml(label)}</h2>
          <span class="pill pill-${escapeHtml(key)}">${escapeHtml(badge)} Top ${list.length}</span>
        </div>
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>海克斯强化</th>
              <th class="num">平滑胜率</th>
              <th class="num">相对英雄差</th>
              <th class="num">样本量</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </section>`
  }).join('\n')

  const coreBuildHtml = coreItems.length
    ? `<div class="build-list">${[...(topShoe ? [`鞋履：${topShoe}`] : []), ...coreItems]
        .map((name) => `<span class="item-chip">${escapeHtml(name)}</span>`)
        .join('')}</div>`
    : '<p class="muted">当前版本出装数据收集中，可在 HexBuddy 客户端查看完整流派推荐。</p>'

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="color-scheme" content="dark" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'" />
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(desc)}" />
  <link rel="canonical" href="${escapeHtml(canonical)}" />
  <meta property="og:type" content="article" />
  <meta property="og:site_name" content="HexBuddy 海斗军师" />
  <meta property="og:url" content="${escapeHtml(canonical)}" />
  <meta property="og:title" content="${escapeHtml(title)}" />
  <meta property="og:description" content="${escapeHtml(desc)}" />
  <link rel="icon" type="image/png" href="/favicon.png" />
  <style>
    :root { color-scheme: dark; --bg:#060a12; --card:#0b1322; --line:rgba(200,170,110,.22); --gold:#c8aa6e; --cyan:#0ac8b9; --text:#eef3fb; --muted:#94a3b8; }
    * { box-sizing:border-box; }
    body { margin:0; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif; background:var(--bg); color:var(--text); line-height:1.6; }
    a { color:var(--cyan); text-decoration:none; }
    a:hover { text-decoration:underline; }
    .shell { max-width:1040px; margin:0 auto; padding:20px 18px 56px; }
    .nav { display:flex; align-items:center; justify-content:space-between; gap:12px; padding-bottom:16px; border-bottom:1px solid var(--line); margin-bottom:24px; flex-wrap:wrap; }
    .brand { font-weight:700; color:#f0e6d2; font-size:15px; }
    .cta { display:inline-block; background:var(--cyan); color:#061018; font-weight:700; padding:7px 14px; border-radius:999px; font-size:13px; }
    .cta:hover { text-decoration:none; opacity:.92; }
    .hero-head { display:flex; flex-wrap:wrap; align-items:flex-end; justify-content:space-between; gap:16px; margin-bottom:22px; }
    h1 { margin:0; font-size:28px; color:#f6ecd8; }
    .sub { color:var(--muted); font-size:14px; margin-top:4px; }
    .metrics { display:flex; gap:10px; flex-wrap:wrap; }
    .metric { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:8px 14px; font-size:13px; }
    .metric strong { color:var(--cyan); font-size:16px; margin-left:6px; font-variant-numeric:tabular-nums; }
    .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(300px,1fr)); gap:16px; margin-top:18px; }
    .card { background:var(--card); border:1px solid var(--line); border-radius:12px; padding:16px; }
    .card-head { display:flex; align-items:center; justify-content:space-between; margin-bottom:10px; }
    h2 { margin:0; font-size:16px; color:#f0e6d2; }
    .pill { font-size:11px; padding:2px 8px; border-radius:999px; border:1px solid var(--line); color:var(--gold); }
    .pill-prismatic { color:#e9d5ff; border-color:rgba(192,132,252,.45); }
    .pill-gold { color:#fde68a; border-color:rgba(251,191,36,.45); }
    .pill-silver { color:#cbd5e1; border-color:rgba(148,163,184,.45); }
    table { width:100%; border-collapse:collapse; font-size:13px; }
    th, td { padding:6px 4px; border-bottom:1px solid rgba(255,255,255,.06); text-align:left; }
    th { color:var(--muted); font-weight:500; font-size:12px; }
    .num { text-align:right; font-variant-numeric:tabular-nums; white-space:nowrap; }
    .accent { color:var(--cyan); font-weight:600; }
    .pos { color:#34d399; font-weight:600; }
    .neg { color:#fda4af; }
    .muted { color:var(--muted); }
    .build-list { display:flex; flex-wrap:wrap; gap:8px; margin-top:10px; }
    .item-chip { background:#101c31; border:1px solid var(--line); border-radius:8px; padding:5px 10px; font-size:13px; color:#e2e8f0; }
    .foot { margin-top:32px; padding-top:16px; border-top:1px solid var(--line); font-size:12px; color:var(--muted); display:flex; justify-content:space-between; flex-wrap:wrap; gap:10px; }
  </style>
</head>
<body>
  <div class="shell">
    <nav class="nav" aria-label="站点导航">
      <a class="brand" href="/">HexBuddy 海斗军师</a>
      <div>
        <a href="/hero/">全部 173 英雄图鉴</a>
        &nbsp;·&nbsp;
        <a class="cta" href="/#download">免费下载 Windows 桌面端</a>
      </div>
    </nav>

    <header class="hero-head">
      <div>
        <h1>${escapeHtml(hero.name)} · ${escapeHtml(hero.title)}</h1>
        <div class="sub">版本 ${escapeHtml(patch)} · 海克斯大乱斗（ARAM: Mayhem）· ${escapeHtml(roleText)}${hero.skillOrder ? ` · 加点 ${escapeHtml(hero.skillOrder)}` : ''}</div>
      </div>
      <div class="metrics">
        <div class="metric">梯队<strong>${escapeHtml(hero.tier)}</strong></div>
        <div class="metric">平滑胜率<strong>${escapeHtml(formatPct(hero.smoothedWinRate))}</strong></div>
        <div class="metric">分析对局<strong>${escapeHtml(formatGames(hero.games))}</strong></div>
      </div>
    </header>

    <section class="card" aria-label="核心出装路线">
      <div class="card-head">
        <h2>常规核心出装参考</h2>
        <span class="pill">版本 ${escapeHtml(patch)}</span>
      </div>
      ${coreBuildHtml}
    </section>

    <main class="grid">
      ${sectionsHtml}
    </main>

    <footer class="foot">
      <span>数据口径：相对英雄基础胜率的贝叶斯平滑差值，仅供单卡横向参考。HexBuddy 永久免费开源、默认 100% 纯只读。</span>
      <a href="/hero/">返回全部英雄列表</a>
    </footer>
  </div>
</body>
</html>
`
}

export function renderHeroIndexHtml(bundle, entries) {
  const patch = bundle.meta?.patch || '最新'
  const rowsHtml = entries
    .map(
      ({ hero, slug }) => `
        <a class="hero-link" href="/hero/${escapeHtml(slug)}/">
          <span class="tier">${escapeHtml(hero.tier)}</span>
          <span class="hname">${escapeHtml(hero.name)}</span>
          <span class="htitle">${escapeHtml(hero.title)}</span>
          <span class="wr">${escapeHtml(formatPct(hero.smoothedWinRate))}</span>
        </a>`
    )
    .join('\n')

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="color-scheme" content="dark" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'" />
  <title>海克斯大乱斗全英雄攻略图鉴（版本 ${escapeHtml(patch)}）| HexBuddy 海斗军师</title>
  <meta name="description" content="HexBuddy 海克斯大乱斗（ARAM: Mayhem）全部 ${entries.length} 位英雄胜率排行、棱彩/黄金/白银海克斯推荐与核心出装速查。" />
  <link rel="canonical" href="${SITE_ORIGIN}/hero/" />
  <link rel="icon" type="image/png" href="/favicon.png" />
  <style>
    :root { color-scheme: dark; --bg:#060a12; --card:#0b1322; --line:rgba(200,170,110,.22); --gold:#c8aa6e; --cyan:#0ac8b9; --text:#eef3fb; --muted:#94a3b8; }
    * { box-sizing:border-box; }
    body { margin:0; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif; background:var(--bg); color:var(--text); }
    a { color:inherit; text-decoration:none; }
    .shell { max-width:1120px; margin:0 auto; padding:20px 18px 56px; }
    .nav { display:flex; align-items:center; justify-content:space-between; gap:12px; padding-bottom:16px; border-bottom:1px solid var(--line); margin-bottom:22px; flex-wrap:wrap; }
    .brand { font-weight:700; color:#f0e6d2; }
    .cta { background:var(--cyan); color:#061018; font-weight:700; padding:7px 14px; border-radius:999px; font-size:13px; }
    h1 { margin:0 0 6px; font-size:26px; color:#f6ecd8; }
    .sub { margin:0 0 20px; color:var(--muted); font-size:14px; }
    .grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(210px,1fr)); gap:10px; }
    .hero-link { display:flex; align-items:center; gap:8px; background:var(--card); border:1px solid var(--line); border-radius:10px; padding:10px 12px; font-size:13px; }
    .hero-link:hover { border-color:var(--cyan); }
    .tier { font-size:11px; font-weight:700; color:var(--gold); min-width:22px; }
    .hname { font-weight:600; color:#f8fafc; }
    .htitle { color:var(--muted); font-size:12px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; flex:1; }
    .wr { color:var(--cyan); font-weight:700; font-variant-numeric:tabular-nums; }
  </style>
</head>
<body>
  <div class="shell">
    <nav class="nav" aria-label="站点导航">
      <a class="brand" href="/">← 返回 HexBuddy 官网首页</a>
      <a class="cta" href="/#download">免费下载 Windows 桌面端</a>
    </nav>
    <h1>海克斯大乱斗全英雄攻略图鉴</h1>
    <p class="sub">版本 ${escapeHtml(patch)} · 共收录 ${entries.length} 位英雄，按平滑胜率排序。局内三选一原位贴标请使用免费开源的 Windows 桌面端。</p>
    <main class="grid">
      ${rowsHtml}
    </main>
  </div>
</body>
</html>
`
}

export function renderSitemapXml(slugs, lastmod) {
  const urls = [
    `${SITE_ORIGIN}/`,
    `${SITE_ORIGIN}/hero/`,
    ...slugs.map((slug) => `${SITE_ORIGIN}/hero/${slug}/`)
  ]
  const body = urls
    .map(
      (loc) =>
        `  <url>\n    <loc>${escapeHtml(loc)}</loc>\n    <lastmod>${escapeHtml(lastmod)}</lastmod>\n  </url>`
    )
    .join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`
}

export function renderRobotsTxt() {
  return `User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /admin/\nSitemap: ${SITE_ORIGIN}/sitemap.xml\n`
}

export async function generateSiteHeroes({ seedBundlePath, siteDir, pathImpl = path }) {
  const raw = await readFile(seedBundlePath, 'utf-8')
  const bundle = JSON.parse(raw)
  const heroes = Object.values(bundle.heroes ?? {}).sort(
    (a, b) =>
      (b.smoothedWinRate ?? 0) - (a.smoothedWinRate ?? 0) ||
      String(a.id).localeCompare(String(b.id))
  )

  const usedSlugs = new Set()
  const entries = heroes.map((hero) => {
    let slug = toHeroSlug(hero.alias, hero.id)
    if (usedSlugs.has(slug)) slug = `${slug}-${hero.id}`
    usedSlugs.add(slug)
    return { hero, slug }
  })

  const heroRoot = resolveSafeChildPath(siteDir, ['hero'], pathImpl)
  await rm(heroRoot, { recursive: true, force: true })
  await mkdir(heroRoot, { recursive: true })

  for (const { hero, slug } of entries) {
    const heroDir = resolveSafeChildPath(siteDir, ['hero', slug], pathImpl)
    await mkdir(heroDir, { recursive: true })
    const htmlPath = resolveSafeChildPath(siteDir, ['hero', slug, 'index.html'], pathImpl)
    await writeFile(htmlPath, renderHeroPageHtml(bundle, hero, slug), 'utf-8')
  }

  const indexPath = resolveSafeChildPath(siteDir, ['hero', 'index.html'], pathImpl)
  await writeFile(indexPath, renderHeroIndexHtml(bundle, entries), 'utf-8')

  const lastmod = String(bundle.meta?.snapshotAt || new Date().toISOString()).slice(0, 10)
  const sitemapPath = resolveSafeChildPath(siteDir, ['sitemap.xml'], pathImpl)
  await writeFile(
    sitemapPath,
    renderSitemapXml(
      entries.map((entry) => entry.slug),
      lastmod
    ),
    'utf-8'
  )

  const robotsPath = resolveSafeChildPath(siteDir, ['robots.txt'], pathImpl)
  await writeFile(robotsPath, renderRobotsTxt(), 'utf-8')

  return {
    patch: bundle.meta?.patch || '',
    heroCount: entries.length,
    heroRoot,
    sitemapPath,
    robotsPath
  }
}

const isCli =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))

if (isCli) {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const seedBundlePath = path.join(repoRoot, 'resources', 'seed-data', 'seed-bundle.json')
  const siteDir = path.join(repoRoot, 'site')
  const result = await generateSiteHeroes({ seedBundlePath, siteDir })
  console.log(
    `Generated ${result.heroCount} static hero SEO pages (patch ${result.patch}) in ${path.relative(repoRoot, result.heroRoot)}`
  )
}
