/* Standalone site: no imports, storage, cookies, analytics or external requests. */
(() => {
  'use strict'
  const githubLatest = 'https://github.com/mik-myp/hex-aram-assistant/releases/latest'
  const element = id => document.getElementById(id)
  const text = (id, value) => { element(id).textContent = String(value) }
  const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  const integer = value => Number.isSafeInteger(value) && value >= 0
  const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[A-Za-z-][\dA-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][\dA-Za-z-]*))*)?$/

  async function readJson(url, maxBytes) {
    let reader
    try {
      const response = await fetch(url, { method: 'GET', credentials: 'omit', redirect: 'error',
        cache: 'no-cache', signal: AbortSignal.timeout(8000), headers: { Accept: 'application/json' } })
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
    if (!record(raw) || raw.schemaVersion !== 1 || typeof raw.patch !== 'string' ||
        !/^\d{2}\.\d{1,2}$/.test(raw.patch) || typeof raw.generatedAt !== 'string' ||
        raw.generatedAt.length > 64 || !/^\d{4}-\d{2}-\d{2}T/.test(raw.generatedAt) ||
        !Number.isFinite(Date.parse(raw.generatedAt))) return null
    const keys = ['matchesCount', 'playerSamples', 'coveredHeroes', 'qualifiedAugmentStages', 'qualifiedAugmentCombos', 'qualifiedAugmentItems']
    if (!keys.every(key => integer(raw[key])) || !integer(raw.matchesCount * 10) || raw.playerSamples !== raw.matchesCount * 10) return null
    return { patch: raw.patch, generatedAt: raw.generatedAt, ...Object.fromEntries(keys.map(key => [key, raw[key]])) }
  }

  async function loadStats() {
    const button = element('refresh-stats')
    if (button.disabled) return
    button.disabled = true
    try {
      const summary = parseSummary(await readJson('/api/v1/stats/summary.json', 16 * 1024))
      const fields = { patch: 'patch', matches: 'matchesCount', heroes: 'coveredHeroes', items: 'qualifiedAugmentItems', combos: 'qualifiedAugmentCombos' }
      for (const [id, key] of Object.entries(fields)) {
        const value = summary?.[key]
        text(`stat-${id}`, value === undefined ? '—' : typeof value === 'number' ? value.toLocaleString('zh-CN') : value)
      }
      text('stats-status', summary ? `聚合快照时间：${new Date(summary.generatedAt).toLocaleString('zh-CN')}`
        : '聚合服务连接中 / 可离线使用内置种子')
    } finally { button.disabled = false }
  }
  element('refresh-stats').addEventListener('click', () => { void loadStats() })
  void loadDownloads()
  void loadStats()
})()
