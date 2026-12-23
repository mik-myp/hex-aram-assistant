import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

function matchChangelogSection(changelogText, matcher) {
  const lines = changelogText.split(/\r?\n/)
  let capturing = false
  const collected = []

  for (const line of lines) {
    if (/^##\s+\[/.test(line)) {
      if (capturing) break
      if (matcher(line)) {
        capturing = true
        continue
      }
    } else if (capturing) {
      collected.push(line)
    }
  }

  const body = collected
    .join('\n')
    .replace(/^\s*---\s*$/gm, '')
    .trim()
  return body.length > 0 ? body : null
}

/**
 * Strictly extracts the exact Markdown section for `rawVersion` without falling back to `[Unreleased]`.
 */
export function extractExactChangelogSection(changelogText, rawVersion) {
  const cleanVer = (rawVersion || '').trim().replace(/^[vV]/, '')
  if (!cleanVer) return null
  const escaped = cleanVer.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const exactRegex = new RegExp(`^##\\s+\\[v?${escaped}\\]`, 'i')
  return matchChangelogSection(changelogText, (h) => exactRegex.test(h))
}

/**
 * Extracts the Markdown release notes body for a given tag/version (e.g. `v0.4.0` or `0.4.0`)
 * from `CHANGELOG.md`. Falls back to `[Unreleased]` if an exact version section is not found.
 */
export function extractChangelogSection(changelogText, rawVersion) {
  const exactMatch = extractExactChangelogSection(changelogText, rawVersion)
  if (exactMatch) return exactMatch

  const unreleasedMatch = matchChangelogSection(changelogText, (h) =>
    /^##\s+\[unreleased\]/i.test(h)
  )
  if (unreleasedMatch) return unreleasedMatch

  return `HexBuddy ${rawVersion || '新版本'} 发布（默认 100% 纯只读安全模式）。`
}

const isCliEntry =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))

const RELEASE_FOOTER = `

---

### 📥 下载说明
- **安装版（推荐）**：\`HexBuddy-Setup-{ver}.exe\`，支持自定义安装路径与桌面快捷方式。
- **免安装便携版**：\`HexBuddy-Portable-{ver}.exe\`，单文件双击即用。
- 可在「助手设置 → 诊断与关于」选择正式版或预发布版更新渠道；首次从 1.0.9 或更早版本体验预发布版，请手动下载安装。切回正式版不会自动降级。

> 本工具默认 100% 纯只读，不读写游戏内存、不注入、不修改任何游戏目录文件；实验性客户端交互功能默认关闭并由玩家自行知情开启。完整历史见 [CHANGELOG.md](https://github.com/mik-myp/hex-aram-assistant/blob/main/CHANGELOG.md)。`

/** Returns every released version tag (e.g. `v0.4.0`) that has its own section in CHANGELOG.md. */
export function listChangelogVersions(changelogText) {
  return [...changelogText.matchAll(/^##\s+\[v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\]/gim)].map(
    (m) => `v${m[1]}`
  )
}

/**
 * Builds the GitHub Release body for a tag. Strict: throws if the exact version section is missing or empty,
 * so CI fails loudly instead of publishing a placeholder body.
 */
export function buildReleaseBody(changelogText, rawVersion) {
  const cleanVer = (rawVersion || '').trim().replace(/^[vV]/, '')
  if (!cleanVer) throw new Error('[extract-changelog] Missing version/tag argument')
  const versions = listChangelogVersions(changelogText)
  if (!versions.some((v) => v.toLowerCase() === `v${cleanVer.toLowerCase()}`)) {
    throw new Error(`[extract-changelog] CHANGELOG.md has no "## [v${cleanVer}]" section`)
  }
  const exactSection = extractExactChangelogSection(changelogText, cleanVer)
  if (!exactSection) {
    throw new Error(`[extract-changelog] CHANGELOG.md section "## [v${cleanVer}]" is empty`)
  }
  return exactSection + RELEASE_FOOTER.replaceAll('{ver}', cleanVer)
}

if (isCliEntry) {
  const args = process.argv.slice(2)
  const isRelease = args.includes('--release')
  const listOnly = args.includes('--list')
  const [targetTag = '', outPath = ''] = args.filter((a) => !a.startsWith('--'))
  const changelogPath = resolve(process.cwd(), 'CHANGELOG.md')
  const raw = await readFile(changelogPath, 'utf-8')

  if (listOnly) {
    process.stdout.write(`${listChangelogVersions(raw).join('\n')}\n`)
    process.exit(0)
  }

  let extracted
  try {
    extracted = isRelease
      ? buildReleaseBody(raw, targetTag)
      : extractChangelogSection(raw, targetTag)
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err))
    process.exit(1)
  }

  if (outPath) {
    const absOut = resolve(process.cwd(), outPath)
    await mkdir(dirname(absOut), { recursive: true })
    await writeFile(absOut, `${extracted}\n`, 'utf-8')
    console.log(
      `[extract-changelog] Wrote ${extracted.length} chars for ${targetTag || 'Unreleased'} -> ${outPath}`
    )
  } else {
    process.stdout.write(`${extracted}\n`)
  }
}
