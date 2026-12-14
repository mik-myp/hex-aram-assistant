# HexBuddy 开发与提交规范（AI Agent / 开发者强制守则）

本产品仅面向 **Windows（`win32`）** 端游玩家交付（`.exe` 安装版与便携版）。所有本地验证、提交前门禁与 GitHub Actions 校验均**只以 Windows 为目标平台**，严禁因 macOS 本地通过而把 Windows 缺陷带入主干或发版标签。

## 1. 代码提交前强制 Windows 验证（不可跳过）

- 每次执行 `git commit` 前，**必须**完整通过：
  ```bash
  pnpm check:win
  ```
- `pnpm check:win` 会按顺序执行：
  1. `pnpm check:arch`（架构分层、零显式 `any`、独立服务端路径隔离，含 `path.win32` 跨平台规则）
  2. `pnpm typecheck`（`tsconfig.node.json` 与 `tsconfig.web.json` 严格检查）
  3. `vitest run`（注入 `HEXBUDDY_TARGET_PLATFORM=win32`，强制在 `process.platform === 'win32'` 下运行全量单元测试与回归测试，拦截所有在 macOS 上短路的 Win32 分支与漏导出 Mock）
  4. `pnpm build`（Electron 主进程、Preload 与渲染层生产构建）
- 本仓库已通过 `.githooks/pre-commit`（`core.hooksPath = .githooks`，`pnpm install` 或 `pnpm prepare:hooks` 自动激活）在每次 `git commit` 时强制执行 `pnpm check:win`。**严禁使用 `git commit --no-verify` 跳过检查。**

## 2. Windows 跨平台代码与测试铁律

1. **禁止硬编码 `/` 或 `\` 拼接/比较路径**：
   - 在 `scripts/`、`src/main/`、`server/` 与 `tests/` 中判断目录边界或拼接路径时，一律使用 `node:path` 的 `relative()` / `join()` / `resolve()`，比较相对路径前统一 `.replace(/\\/g, '/')`。
   - 严禁写出 ``!resolve(...).startsWith(`${dir}/`)`` 这类在 Windows 反斜杠下必然误报的判断。
2. **禁止依赖 macOS 短路逃避 Win32 Mock**：
   - 凡是生产代码中存在 `process.platform === 'win32'` 或 `process.platform !== 'win32'` 分支的模块，其对应测试的 `vi.mock(...)` 必须补齐 Win32 分支调用到的全部导出与合理返回值。
   - 新增或修改 `scripts/` 路径/构建逻辑时，必须附带 `path.win32` 单元测试用例。
3. **只验证 Windows，不维护 macOS 验证矩阵**：
   - `.github/workflows/verify-desktop.yml` 与 `.github/workflows/build-windows.yml` 均只运行 `windows-latest`。不要重新引入 `macos-latest` CI 任务。

## 3. 发版两步门禁（禁止未验先打 Tag）

1. **第一步（先推 `main` 验 Windows CI）**：将代码变更（或准备提交）推送到 `main`，等待 `Verify Windows desktop (no release)`（`windows-latest`，覆盖 `pnpm check`、`pnpm audit:deps`、`pnpm build`、`pnpm test:native`、`electron-builder --win`、`pnpm test:package`、`pnpm test:install`）**全部绿灯通过**。
2. **第二步（再发 `vX.Y.Z` 标签）**：确认 `main` 上 Windows CI 全绿后，再更新 `package.json` 版本号与 `CHANGELOG.md` 对应章节，提交并推送 `vX.Y.Z` 标签触发 `Build Windows (.exe)` 正式打包与 GitHub Release 发布。
3. **禁止在同一轮把未经 Windows CI 验证的新功能代码与 `v*` 发布标签一并直接推送**。

模块按单一职责与可读性自然拆分，不设机械行数硬上限；严禁为了凑行数挤压多条语句到同一行或过度切碎高内聚代码。更多架构分层、合规只读红线与发布说明格式，见 [CONTRIBUTING.md](./CONTRIBUTING.md)。
