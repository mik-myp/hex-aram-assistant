/* Standalone site: no imports, storage, cookies, analytics or external requests. */
(() => {
  'use strict'
  const githubLatest = 'https://github.com/mik-myp/hex-aram-assistant/releases/latest'
  const element = id => document.getElementById(id)
  const text = (id, value) => { element(id).textContent = String(value) }
  const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  const integer = value => Number.isSafeInteger(value) && value >= 0
  const notFound = Symbol('404')
  const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[A-Za-z-][\dA-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][\dA-Za-z-]*))*)?$/

  async function readJson(url, maxBytes) {
    let reader
    try {
      const response = await fetch(url, { method: 'GET', credentials: 'omit', redirect: 'error',
        cache: 'no-cache', signal: AbortSignal.timeout(8000), headers: { Accept: 'application/json' } })
      if (response.status === 404) { await response.body?.cancel(); return notFound }
      if (!response.ok || !response.body || Number(response.headers.get('content-length')) > maxBytes) {
        await response.body?.cancel()
        return null
      }
      reader = response.body.getReader()
      const decoder = new TextDecoder('utf-8', { fatal: true }), parts = []
      let size = 0
      for (;;) {
        const chunk = await reader.read()
        if (chunk.done) break
        size += chunk.value.byteLength
        if (size > maxBytes) return null
        parts.push(decoder.decode(chunk.value, { stream: true }))
      }
      parts.push(decoder.decode())
      return JSON.parse(parts.join(''))
    } catch { return null }
    finally {
      if (reader) { await reader.cancel().catch(() => {}); reader.releaseLock() }
    }
  }

  function parseManifest(raw) {
    if (!record(raw) || raw.schemaVersion !== 1 || typeof raw.version !== 'string' ||
        raw.version.length > 64 || !semver.test(raw.version) || raw.tag !== `v${raw.version}` ||
        !Array.isArray(raw.assets) || raw.assets.length !== 2) return null
    const assets = []
    for (const kind of ['Setup', 'Portable']) {
      const name = `HexBuddy-${kind}-${raw.version}.exe`
      const matches = raw.assets.filter(asset => record(asset) && asset.name === name)
      if (matches.length !== 1) return null
      const asset = matches[0]
      if (!integer(asset.size) || asset.size <= 0 || asset.size > 512 * 1024 * 1024 ||
          typeof asset.sha256 !== 'string' || !/^[a-f\d]{64}$/i.test(asset.sha256)) return null
      assets.push({ kind: kind.toLowerCase(), name, size: asset.size, sha256: asset.sha256.toLowerCase() })
    }
    return { version: raw.version, assets }
  }

  async function loadDownloads() {
    const manifest = parseManifest(await readJson('/downloads/latest.json', 64 * 1024))
    if (!manifest) {
      for (const kind of ['setup', 'portable']) element(`${kind}-link`).href = githubLatest
      text('release-status', '镜像清单暂不可用，请从 GitHub Releases 下载最新版本。')
      return
    }
    for (const asset of manifest.assets) {
      const { kind, name, size, sha256 } = asset
      // Always derive same-origin links; never use a URL supplied by the manifest.
      element(`${kind}-link`).href = `/downloads/${encodeURIComponent(name)}`
      text(`${kind}-link`, kind === 'setup' ? '下载安装版' : '下载便携版')
      text(`${kind}-meta`, `${name} · ${(size / 1024 / 1024).toFixed(1)} MB`)
      text(`${kind}-sha`, sha256)
      element(`${kind}-checksum`).hidden = false
    }
    text('release-status', `当前镜像版本 v${manifest.version} · 下载后请核对 SHA-256`)
  }

  function parseSummary(raw) {
    const keys = ['matchesCount', 'playerSamples', 'coveredHeroes', 'qualifiedAugmentStages', 'qualifiedAugmentCombos', 'qualifiedAugmentItems']
    if (!record(raw) || !exact(raw, ['schemaVersion', 'patch', 'generatedAt', ...keys]) || raw.schemaVersion !== 1 || typeof raw.patch !== 'string' ||
        !/^\d{2}\.\d{1,2}$/.test(raw.patch) || typeof raw.generatedAt !== 'string' ||
        !timestamp(raw.generatedAt)) return null
    if (!keys.every(key => integer(raw[key])) || raw.matchesCount > 100_000_000 || raw.playerSamples !== raw.matchesCount * 10 ||
        raw.coveredHeroes > Math.min(1000, raw.playerSamples) || raw.qualifiedAugmentStages > Math.floor(raw.playerSamples * 4 / 30) ||
        raw.qualifiedAugmentCombos > Math.floor(raw.playerSamples * 15 / 20) ||
        raw.qualifiedAugmentItems > Math.floor(raw.playerSamples * 36 / 5)) return null
    return { patch: raw.patch, generatedAt: raw.generatedAt, ...Object.fromEntries(keys.map(key => [key, raw[key]])) }
  }
  function exact(raw, keys) { return Object.keys(raw).length === keys.length && keys.every(key => Object.hasOwn(raw, key)) }
  function timestamp(value) {
    return typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) &&
      Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value
  }
  function parseIndex(raw) {
    if (!record(raw) || !exact(raw, ['schemaVersion', 'generatedAt', 'activePatch', 'latestPatch', 'totalMatchesCount', 'patches']) ||
        raw.schemaVersion !== 1 || !timestamp(raw.generatedAt) || !integer(raw.totalMatchesCount) ||
        !Array.isArray(raw.patches) || !raw.patches.length || raw.patches.length > 3) return null
    const patches = [], keys = ['patch', 'generatedAt', 'matchesCount', 'playerSamples', 'coveredHeroes',
      'qualifiedAugmentStages', 'qualifiedAugmentCombos', 'qualifiedAugmentItems']
    let previous = Infinity
    for (const row of raw.patches) {
      if (!record(row) || !exact(row, keys)) return null
      const parsed = parseSummary({ ...row, schemaVersion: 1 })
      if (!parsed) return null
      const [major, minor] = parsed.patch.split('.').map(Number), order = major * 100 + minor
      if (order >= previous) return null
      previous = order; patches.push(parsed)
    }
    const active = patches.find(row => row.patch === raw.activePatch)
    if (!active || raw.latestPatch !== patches[0].patch || patches.reduce((sum, row) => sum + row.matchesCount, 0) !== raw.totalMatchesCount) return null
    return { active, latest: patches[0], totalMatchesCount: raw.totalMatchesCount }
  }

  async function loadStats() {
    const button = element('refresh-stats')
    if (button.disabled) return
    button.disabled = true
    try {
      const raw = await readJson('/api/v1/stats/index.json', 16 * 1024)
      const index = raw === notFound ? null : parseIndex(raw)
      const summary = raw === notFound ? parseSummary(await readJson('/api/v1/stats/summary.json', 16 * 1024)) : index?.active
      const fields = { patch: 'patch', matches: 'matchesCount', heroes: 'coveredHeroes', items: 'qualifiedAugmentItems', combos: 'qualifiedAugmentCombos' }
      for (const [id, key] of Object.entries(fields)) {
        const value = summary?.[key]
        text(`stat-${id}`, value === undefined ? '—' : typeof value === 'number' ? value.toLocaleString('zh-CN') : value)
      }
      const accumulation = index && index.latest.patch !== index.active.patch
        ? `${index.latest.patch} 积累中 ${index.latest.matchesCount} 局 · 近3版本共 ${index.totalMatchesCount} 局 · ` : ''
      text('stats-status', summary ? `${accumulation}聚合快照时间：${new Date(summary.generatedAt).toLocaleString('zh-CN')}`
        : '聚合服务连接中 / 可离线使用内置种子')
    } finally { button.disabled = false }
  }
  element('refresh-stats').addEventListener('click', () => { void loadStats() })
  void loadDownloads()
  void loadStats()
})()
