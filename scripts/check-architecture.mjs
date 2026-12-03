import { readdir, readFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

/**
 * Cross-platform check that a relative import from `fromAbsPath` stays strictly inside `boundaryRoot`.
 * Accepts custom path helpers (`path.posix` / `path.win32`) so Win32 path handling is directly unit-testable on macOS/Linux.
 */
export function isRelativeImportWithinDir(
  fromAbsPath,
  specifier,
  boundaryRoot,
  pathApi = { dirname, isAbsolute, relative, resolve }
) {
  if (!specifier.startsWith('.')) return true
  const targetAbs = pathApi.resolve(pathApi.dirname(fromAbsPath), specifier)
  const rel = pathApi.relative(boundaryRoot, targetAbs).replace(/\\/g, '/')
  return rel !== '' && rel !== '..' && !rel.startsWith('../') && !pathApi.isAbsolute(rel)
}

export function isRelativeImportIntoPrefix(
  fromAbsPath,
  specifier,
  rootDir,
  posixPrefix,
  pathApi = { dirname, relative, resolve }
) {
  if (!specifier.startsWith('.')) return false
  const targetAbs = pathApi.resolve(pathApi.dirname(fromAbsPath), specifier)
  const rel = pathApi.relative(rootDir, targetAbs).replace(/\\/g, '/')
  return rel.startsWith(posixPrefix)
}

const ROOT_DIR = process.cwd()
const SRC_DIR = resolve(ROOT_DIR, 'src')

const ENTRY_FILES = new Set(['src/main/index.ts', 'src/renderer/src/App.tsx'])
const ENTRY_MAX_LINES = 220
const UI_PRIMITIVE_MAX_LINES = 180
const MODULE_WARN_LINES = 350
const MODULE_MAX_LINES = 450

async function collectSourceFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true })
  const files = []
  for (const entry of entries) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...(await collectSourceFiles(full)))
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      files.push(full)
    }
  }
  return files
}

function inspectAst(relPath, raw) {
  const scriptKind = relPath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const sf = ts.createSourceFile(relPath, raw, ts.ScriptTarget.Latest, true, scriptKind)
  let hasExplicitAny = false
  let accessesHexbuddyGlobal = false
  const specifiers = []

  const visit = (node) => {
    if (node.kind === ts.SyntaxKind.AnyKeyword) {
      hasExplicitAny = true
    } else if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      specifiers.push(node.moduleSpecifier.text)
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length === 1 &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      specifiers.push(node.arguments[0].text)
    } else if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'window' &&
      node.name.text === 'hexbuddy'
    ) {
      accessesHexbuddyGlobal = true
    }
    ts.forEachChild(node, visit)
  }

  visit(sf)
  return { hasExplicitAny, accessesHexbuddyGlobal, specifiers }
}

export async function runArchitectureCheck() {
  const files = await collectSourceFiles(SRC_DIR)
  const errors = []
  const warnings = []

  for (const absPath of files) {
    const relPath = relative(ROOT_DIR, absPath).replace(/\\/g, '/')
    const raw = await readFile(absPath, 'utf-8')
    const lineCount = raw.split(/\r?\n/).length

    // 1. File Line Budget Enforcement
    if (ENTRY_FILES.has(relPath)) {
      if (lineCount > ENTRY_MAX_LINES) {
        errors.push(`[行数超限] 入口文件 ${relPath} 当前 ${lineCount} 行（上限 ${ENTRY_MAX_LINES} 行）`)
      }
    } else if (relPath.startsWith('src/renderer/src/components/ui/')) {
      if (lineCount > UI_PRIMITIVE_MAX_LINES) {
        errors.push(`[行数超限] 原子 UI 组件 ${relPath} 当前 ${lineCount} 行（上限 ${UI_PRIMITIVE_MAX_LINES} 行）`)
      }
    } else {
      if (lineCount > MODULE_MAX_LINES) {
        errors.push(`[行数超限] 模块 ${relPath} 当前 ${lineCount} 行（硬上限 ${MODULE_MAX_LINES} 行，请按领域职责拆分）`)
      } else if (lineCount > MODULE_WARN_LINES) {
        warnings.push(`[行数预警] 模块 ${relPath} 当前 ${lineCount} 行（建议控制在 ${MODULE_WARN_LINES} 行以内）`)
      }
    }

    const { hasExplicitAny, accessesHexbuddyGlobal, specifiers } = inspectAst(relPath, raw)

    if (specifiers.some(s => s.includes('server/cn-stats') ||
      isRelativeImportIntoPrefix(absPath, s, ROOT_DIR, 'server/'))) {
      errors.push(`[服务隔离违规] ${relPath} 禁止导入独立服务端`)
    }
    if (relPath.endsWith('/CnStatsPrivacySection.tsx') && lineCount > 150) {
      errors.push(`[行数超限] 隐私组件 ${relPath} 必须 ≤ 150 行`)
    }

    // 2. Zero Explicit `any` Enforcement (AST-backed)
    if (hasExplicitAny) {
      errors.push(`[类型违规] ${relPath} 检测到显式 any，请改用具体类型或 unknown + 类型守卫`)
    }

    // 3. Architectural Layer Seam Enforcement (AST-backed)
    if (relPath.startsWith('src/shared/')) {
      if (specifiers.some((s) => /^(electron|node:|react($|\/)|@\/|@renderer)/.test(s))) {
        errors.push(`[分层违规] 纯共享层 ${relPath} 禁止导入 electron / node:* / react 或渲染层模块`)
      }
    }

    if (relPath.startsWith('src/renderer/src/components/ui/')) {
      if (accessesHexbuddyGlobal || specifiers.some((s) => s.startsWith('@/features/'))) {
        errors.push(`[分层违规] 原子 UI 组件 ${relPath} 禁止访问 window.hexbuddy 或业务 features 模块`)
      }
    }

    if (
      relPath.startsWith('src/renderer/src/features/hud/') ||
      relPath === 'src/renderer/src/components/MiniOverlay.tsx'
    ) {
      if (specifiers.some((s) => /^@\/components\/ui\/(dialog|select|alert-dialog|tooltip)$/.test(s))) {
        errors.push(`[穿透窗口违规] 原位 HUD 模块 ${relPath} 禁止挂载 Portal 浮层原语以免破坏鼠标穿透`)
      }
    }
  }

  const serverRoot = resolve(ROOT_DIR, 'server/cn-stats/src')
  const serverFiles = await collectSourceFiles(serverRoot)
  for (const absPath of serverFiles) {
    const relPath = relative(ROOT_DIR, absPath).replace(/\\/g, '/')
    const raw = await readFile(absPath, 'utf-8')
    const { hasExplicitAny, specifiers } = inspectAst(relPath, raw)
    if (hasExplicitAny) errors.push(`[类型违规] ${relPath} 检测到显式 any`)
    if (raw.split(/\r?\n/).length > MODULE_MAX_LINES) errors.push(`[行数超限] ${relPath} 必须 ≤ ${MODULE_MAX_LINES} 行`)
    if (specifiers.some(s => /^(electron|@shared|@renderer|@\/)/.test(s) ||
      !isRelativeImportWithinDir(absPath, s, serverRoot))) {
      errors.push(`[服务隔离违规] ${relPath} 只能引用独立服务端内部模块`)
    }
  }

  for (const w of warnings) {
    console.warn(`⚠️  ${w}`)
  }

  if (errors.length > 0) {
    console.error(`\n❌ 架构与代码规范门禁未通过（共 ${errors.length} 项违规）：`)
    for (const err of errors) {
      console.error(`  - ${err}`)
    }
    process.exit(1)
  }

  console.log(
    `✓ 架构与代码规范门禁通过（已扫描 ${files.length + serverFiles.length} 个源码文件 · 单文件全部 ≤ ${MODULE_MAX_LINES} 行 · 0 分层违规 · 0 any）`
  )
}

const isCliEntry =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))

if (isCliEntry) {
  await runArchitectureCheck()
}
