/* Standalone site: no imports, storage, cookies, analytics or external requests. */
(() => {
  'use strict'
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
      for (const kind of ['setup', 'portable']) {
        element(`${kind}-link`).href = '#release-status'
        text(`${kind}-link-label`, kind === 'setup' ? '安装版暂不可用' : '便携版暂不可用')
      }
      text('release-status', '镜像清单暂不可用，请稍后刷新页面重试。')
      return
    }
    for (const asset of manifest.assets) {
      const { kind, name, size, sha256 } = asset
      // Always derive same-origin links; never use a URL supplied by the manifest.
      element(`${kind}-link`).href = `/downloads/${encodeURIComponent(name)}`
      text(`${kind}-link-label`, kind === 'setup' ? '下载安装版' : '下载便携版')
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

  function wireInteractiveUi() {
    if (typeof document.querySelectorAll !== 'function') return

    const tabs = [...document.querySelectorAll('[data-moment-tab]')]
    const panels = [...document.querySelectorAll('[data-moment-panel]')]
    const selectMoment = activeIndex => {
      for (const tab of tabs) {
        const active = tab.dataset.momentTab === activeIndex
        tab.classList.toggle('is-active', active)
        tab.setAttribute('aria-selected', active ? 'true' : 'false')
      }
      for (const panel of panels) {
        panel.hidden = panel.dataset.momentPanel !== activeIndex
      }
    }
    for (const tab of tabs) {
      tab.addEventListener('click', () => selectMoment(tab.dataset.momentTab))
    }

    const privacyDrawer = element('privacy-drawer')
    if (privacyDrawer) {
      for (const trigger of document.querySelectorAll('[data-open-privacy]')) {
        trigger.addEventListener('click', () => { privacyDrawer.open = true })
      }
      if (typeof window !== 'undefined' && window.location?.hash === '#privacy') {
        privacyDrawer.open = true
      }
    }

    const dialog = element('lightbox')
    const lightboxImg = element('lightbox-img')
    const lightboxCaption = element('lightbox-caption')
    const lightboxClose = element('lightbox-close')
    if (dialog && typeof dialog.showModal === 'function' && lightboxImg && lightboxCaption && lightboxClose) {
      const openLightbox = (src, caption) => {
        if (!/^\/screenshots\/[a-z0-9-]+\.png$/.test(src)) return
        lightboxImg.src = src
        lightboxImg.alt = caption || ''
        lightboxCaption.textContent = caption || ''
        dialog.showModal()
      }
      for (const trigger of document.querySelectorAll('[data-lightbox-src]')) {
        trigger.addEventListener('click', event => {
          event.preventDefault()
          openLightbox(trigger.dataset.lightboxSrc || '', trigger.dataset.lightboxCaption || '')
        })
      }
      lightboxClose.addEventListener('click', () => dialog.close())
      dialog.addEventListener('click', event => {
        if (event.target === dialog) dialog.close()
      })
    }

    const reducedMotion = typeof window !== 'undefined' && typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches

    if (!reducedMotion && typeof window !== 'undefined') {
      for (const container of document.querySelectorAll('[data-spotlight]')) {
        const frame = container.classList.contains('hex-frame') ? container : container.querySelector('.hex-frame')
        if (!frame) continue
        container.addEventListener('pointermove', event => {
          const rect = frame.getBoundingClientRect()
          if (!rect.width || !rect.height) return
          const x = ((event.clientX - rect.left) / rect.width) * 100
          const y = ((event.clientY - rect.top) / rect.height) * 100
          const rx = ((y - 50) / 50) * -2.6
          const ry = ((x - 50) / 50) * 3.2
          frame.style.setProperty('--mx', `${x.toFixed(1)}%`)
          frame.style.setProperty('--my', `${y.toFixed(1)}%`)
          frame.style.setProperty('--rx', `${rx.toFixed(2)}deg`)
          frame.style.setProperty('--ry', `${ry.toFixed(2)}deg`)
        })
        container.addEventListener('pointerleave', () => {
          frame.style.setProperty('--rx', '0deg')
          frame.style.setProperty('--ry', '0deg')
        })
      }

      if (typeof IntersectionObserver === 'function') {
        const revealNodes = [...document.querySelectorAll('[data-reveal]')]
        const observer = new IntersectionObserver(entries => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue
            entry.target.classList.remove('is-reveal-pending')
            entry.target.classList.add('is-visible')
            observer.unobserve(entry.target)
          }
        }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' })
        for (const node of revealNodes) {
          const rect = node.getBoundingClientRect()
          if (rect.top < window.innerHeight * 0.92) {
            node.classList.add('is-visible')
          } else {
            node.classList.add('is-reveal-pending')
            observer.observe(node)
          }
        }
      }
    }
  }

  element('refresh-stats').addEventListener('click', () => { void loadStats() })
  wireInteractiveUi()
  void loadDownloads()
  void loadStats()
})()
