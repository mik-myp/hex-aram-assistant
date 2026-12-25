# HexBuddy（海斗军师）企业级工程开发与发布规范

本文档定义 HexBuddy 的**模块分层架构、单文件与组件封装粒度、状态与副作用隔离、TypeScript 防御性类型规范、资源生命周期治理、自动化质量门禁及版本发布标准**。

> **核心原则**：规范不靠口头自觉，本仓库核心指标由 [`scripts/check-architecture.mjs`](./scripts/check-architecture.mjs)（`pnpm check:arch`）在本地与 CI 阶段强制拦截。

---

## 1. 领域分层架构与单向依赖规则（Layered Architecture）

全仓遵循严格的单向依赖流，严禁跨层逆向引用或循环依赖：

```text
Renderer Features (features/*)
   └── UI Primitives (components/ui/*) + Custom Hooks (hooks/*)
          └── Preload Bridge (src/preload) ── IPC ──▶ Main IPC Router (src/main/ipc)
                                                         └── Main Domain Modules (ai / data / game / ocr / shortcuts / state / updater / window)
                                                                └── Shared Pure Core (src/shared/*)
```

| 层级目录 | 职责定义 | 严格禁止事项（由 `pnpm check:arch` 自动校验） |
| :--- | :--- | :--- |
| **`src/shared/`** | 纯领域类型契约、空间几何计算、拼音索引、配置 Schema 容错清洗、Markdown 解析 | **禁止**引入 `electron`、`node:*`、`react` 或渲染层路径（`@/`、`@renderer`），确保可在任意测试与脚本环境纯函数运行。 |
| **`src/main/`** | Electron 主进程，按单一领域切分：`state/`、`window/`、`shortcuts/`、`ipc/`、`game/`、`data/`、`ocr/`、`ai/`、`updater/`、`logger/` | **禁止**将 `src/main/index.ts` 写成“上帝文件”（入口文件仅做启动编排与退出回收，不含具体业务实现）。 |
| **`src/preload/`** | 最小权限上下文隔离桥接（`contextBridge`） | **禁止**将裸 `ipcRenderer` 或 Node `fs/child_process` 直接暴露给 `window`。 |
| **`src/renderer/src/components/ui/`** | 无业务语义的原子 UI 组件库（`@base-ui/react` + `shadcn/ui`） | **禁止**访问 `window.hexbuddy`、**禁止**导入业务领域模块（`features/*`），确保 100% 纯受控可复用。 |
| **`src/renderer/src/features/`** | 按业务领域内聚的模块（`settings/`、`hud/`、`command/`、`onboarding/`），内部按 `sections/`、`components/`、`hooks/` 拆分 | `#mini` 原位穿透 HUD（`features/hud/**`）**禁止**导入带 Portal / Focus Trap 的浮层原语（`dialog`、`select`、`alert-dialog`、`tooltip`），防止破坏鼠标穿透或抢夺游戏焦点。 |
| **`admin/`** | 独立 React 19 + Vite 8 + `shadcn/ui` 运维数据后台（pnpm workspace 子包），CI 构建静态产物由 Caddy 托管于 `/admin/` | **禁止**与 `src/` 互相导入，**绝不**打进桌面端 `.exe` 安装包或便携包；通过 `pnpm typecheck:admin` 纳入提交前门禁。 |
| **`server/cn-stats/`** | 零第三方运行依赖的 Node 24 + 原生 SQLite WAL 独立服务端（众包统计、匿名埋点、诊断归档、后台只读/管理 API） | **禁止**与 `src/` 互相导入；使用 Node `stripTypeScriptTypes` 编译，严禁不可擦除 TS 语法（如 `enum`、constructor 参数属性）。 |

---

## 2. 文件粒度与组件封装规范（Modularity & Granularity）

### 2.1 按职责划分与可读性优先
模块按单一职责与可读性自然拆分，不设机械行数硬上限。严禁为了凑行数挤压多条语句到同一行，也不要过度切碎高内聚代码；应根据领域边界、复用关系和理解成本决定模块粒度。

### 2.2 React 组件封装四准则
1. **单一职责（One File, One Primary Export）**：
   - 一个 `.tsx` 文件只承载一个核心职责组件；若某个视图包含多个独立分页或区块（如设置中心的 6 个分类面板、HUD 的顶部控制栏/三选一徽章/演练校准台），必须拆分为独立的 `sections/*` 或 `components/*` 子文件。
2. **视图与副作用解耦（Presentational vs Custom Hooks）**：
   - 凡组件内包含 `>= 2` 个跨进程 IPC 订阅（`onGameStateUpdated`、`onPrefsUpdated` 等）或复杂异步编排，必须抽离至专属 Custom Hook（如 `useWorkspaceBootstrap`、`useHudSession`），保持 JSX 视图层只负责“输入状态 → 渲染 UI → 派发回调”。
3. **Props 接口收敛（防布尔爆炸与深层透传）**：
   - 避免互斥布尔 Props（如 `isChecking` + `isDownloading` + `isDownloaded`），统一使用判别联合状态机（`phase: 'idle' | 'checking' | 'downloading' | 'downloaded' | 'error'`）。
   - Base UI 触发器组合统一采用 `render={<Button />}` 渲染委托模式（若渲染非 `<button>` 标签须显式声明 `nativeButton={false}`），禁止无意义的额外 `<div>` 包裹。
4. **纯逻辑下沉（Pure Logic Sink）**：
   - 组件内严禁编写超过 25 行的纯数据转换、坐标几何计算或正则解析逻辑；此类逻辑必须下沉至 `src/shared/` 或模块级纯函数并配套单元测试。

---

## 3. TypeScript 防御性类型与错误处理规范

1. **零裸 `any` 纪律**：
   - 全仓启用 `strict: true`，`src/` 下**严禁出现显式 `: any` 或 `as any`**（`pnpm check:arch` 静态扫描拦截）。确实需要类型收敛时使用 `unknown` + 类型守卫（Type Guard）。
2. **跨信任边界“零信任清洗”（Zero-Trust Boundary Validation）**：
   - 所有来自磁盘配置文件、远端 CDN/GitHub JSON、OCR 原始文本与 IPC 调用的数据，必须视作不可信 `unknown`，经由 `src/shared/configSchema.ts` 等 Sanitizer 完成**默认值合并、枚举合法性校验与数值上下界钳制**后方可进入内存状态。
3. **外部 I/O 超时与异常闭环**：
   - 所有网络请求（`fetch`）必须绑定 `AbortSignal.timeout(...)` 显式超时，严禁无限挂起。
   - 用户主动触发的异步操作（热更同步、手动识屏、下载安装包、清理缓存）必须具备 UI 防重入锁（加载态 + 错误反馈提示）；后台守护循环的非致命降级统一记录至脱敏轮转日志 `logDiag()`，严禁裸 `catch {}` 吞灭关键故障上下文。

---

## 4. 桌面端性能、内存与资源生命周期治理

1. **成对挂载与销毁（Paired Teardown）**：
   - 每一个 `ipcRenderer.on`、`window.addEventListener`、`setInterval`、`globalShortcut.register`、WebSocket 连接及原生定时器，必须在 `useEffect` 清理函数或 `app.on('will-quit')` 中严格对称注销，杜绝句柄与闭包内存泄漏。
2. **双窗口内存隔离红线**：
   - 主窗口在关闭驻留托盘或进入实时对局（默认开启）时执行真销毁（`BrowserWindow.destroy()`），释放对应渲染进程；资源预算与节省量以实测为准。
   - `#mini` HUD 窗口仅通过 `data:get-hud-bootstrap` 加载剥离了拼音全拼索引与冗长 HTML 描述后的精简字典；选卡界面关闭时主动调用 `webFrame.clearCache()` 回收解码位图。
   - 离线 OCR Worker 执行“15 秒空闲自动销毁”；回收效果需测量，不将调用销毁等同于操作系统内存瞬时归零。

---

## 5. 合规安全死线（默认纯只读与实验性写入物理隔离）

1. **默认 100% 纯只读通信**：默认状态下仅允许对 LCU 本地接口发起 `GET` 查询/事件订阅及读取官方 Live Client Data API（`GET https://127.0.0.1:2999/liveclientdata/allgamedata`）。
2. **实验性客户端交互物理隔离**：所有非 `GET` 的 LCU 写操作必须统一收口在 `src/main/game/lcuExperimentalWrite.ts`，默认全部关闭；未经过玩家显式知情确认与逐项开启时，主进程底层硬拦截拒绝一切写请求。配置备份导入时必须将实验性开关强制重置为关闭。
3. **零内存读取与零模拟输入**：**严禁**读取游戏进程内存、注入 DLL、修改游戏安装目录文件（如 `game.cfg`、`Config/`）或调用 `SendInput` 模拟键鼠操作（装备快捷搜索仅允许写入系统剪贴板）。
4. **对局内静默免打扰**：当检测到玩家处于选人或实时对局状态时，自动挂起后台版本检查与数据包热更，确保零网速争抢与零弹窗打扰。

---

## 6. 提交、测试与发版自动化门禁

### 6.1 Conventional Commits 规范
```text
<type>(<scope>): <简明描述>
```
- `type`：`feat` | `fix` | `perf` | `refactor` | `ui` | `data` | `docs` | `build` | `ci` | `test`
- `scope`：`hud` | `ocr` | `engine` | `guide` | `settings` | `updater` | `win32` | `sync` | `arch`

### 6.2 提交前 Windows 强制验证与 CI 门禁（只验证 Windows）
HexBuddy 仅交付 Windows（`win32`）安装包与便携版，因此**本地提交前验证与 GitHub Actions 均只面向 Windows 平台**：

1. **提交前本地强制门禁（`pnpm check:win` + `.githooks/pre-commit`）**：
   - 仓库自带 `.githooks/pre-commit`（`pnpm install` 或 `pnpm prepare:hooks` 会自动配置 `core.hooksPath=.githooks`），每次 `git commit` 前强制执行 `pnpm check:win`，**禁止 `--no-verify` 跳过**：
     1. **`pnpm check:arch`**：校验分层与隔离合规性（禁止硬编码 `/` 路径边界，须通过 `path.win32` 回归测试）、HUD Portal 禁令与全仓零显式 `any` 规范。
     2. **`pnpm typecheck` 与 `pnpm typecheck:admin`**：Node 主进程、Web 渲染进程与独立运维后台 `admin/` 三端 `tsconfig` 严格类型检查。
     3. **`pnpm test:win`**（`HEXBUDDY_TARGET_PLATFORM=win32`）：在 `process.platform === 'win32'` 模拟环境下运行全量 `vitest` 单元测试，确保在 macOS/Linux 上提交前即可拦截 Windows 专属分支与 Mock 遗漏。
     4. **`pnpm build`**：`electron-vite` 主进程、Preload 与渲染层生产打包验证。
2. **Windows-only CI 验证（`verify-desktop.yml`）**：
   - 推送到 `main` 或发起 PR 时，仅在 `windows-latest` 上完整运行 `pnpm check`、`pnpm audit:deps`、`pnpm build`、`pnpm test:native`、`electron-builder --win --x64 --publish never`、`pnpm test:package` 与 `pnpm test:install`（不再运行 `macos-latest` 矩阵）。
   - `pnpm test:install` 仅允许在隔离的 Windows GitHub runner 中执行，不可在日常用户环境直接运行；自动化通过仍不替代 Windows 真实游戏、多屏 DPI、输入穿透、安装器与在线更新实机验收。
3. **两步发版铁律（先验 `main` 再打 `v*` 标签）**：
   - 严禁把未经 Windows CI 验证的新改动与 `v*` 标签同时推送；必须先推送 `main` 并确认 `Verify Windows desktop (no release)` 在 `windows-latest` 全绿后，再更新版本与日志并推送匹配 `package.json` 的 `vX.Y.Z` 或 `vX.Y.Z-beta.N` 标签触发对应渠道的 Windows 打包发布。版本提交也须先通过 Windows CI，不得绕过预发布门禁。
   - 正式 Windows 发布工作流（`build-windows.yml`）在发布前同样完整执行上述全部门禁；发版使用已提交种子，不在构建中刷新可变数据；PowerShell 中通过 `pnpm check` 短路链执行检查，禁止由最后一条成功命令掩盖前面的失败。开发 Node 建议使用 24 LTS，完整兼容范围以 `package.json` engines 为准。

#### 可选签名、下载镜像与服务端部署凭据

- 更新渠道隔离：正式版最后原子替换 `latest.json`，预发布最后原子替换 `prerelease.json`，两者不得互相覆盖；Nginx / Caddy 必须同时允许这两个固定清单路径。两渠道的 EXE 均先核验字节数与 SHA-256，再发布对应清单。

- SignPath 尚未启用自动签名。启用前需配置 SIGNPATH_API_TOKEN Secret，以及 SIGNPATH_ORGANIZATION_ID、SIGNPATH_PROJECT_SLUG、SIGNPATH_SIGNING_POLICY_SLUG 和可选 SIGNPATH_ARTIFACT_CONFIGURATION_SLUG Actions Variables；只允许版本标签触发的 GitHub-hosted windows-latest 构建提交签名请求。Committer、Reviewer、Approver 按 SECURITY.md 分离，Approver 不得批准自己的请求。
- build-windows.yml 的下载镜像流程使用 MIRROR_SSH_HOST、MIRROR_SSH_USER、MIRROR_SSH_KEY、MIRROR_SSH_KNOWN_HOSTS 和 MIRROR_DEPLOY_PATH；官网部署另用 SITE_SSH_HOST、SITE_SSH_USER、SITE_SSH_KEY、SITE_SSH_KNOWN_HOSTS 和 SITE_DEPLOY_PATH，避免下载流程尚未配置时意外把镜像凭据交给官网部署脚本。两个目标目录必须分别指向 /srv/hexbuddy/downloads 与 /srv/hexbuddy/site，不能互换。官网脚本同时验证两个路径不相同且互不嵌套；缺少任一对应 Secret 时相应步骤在 Actions Summary 中报告并跳过，发布 GitHub Release 并不代表镜像或官网自动完成同步。EXE 按字节数和 SHA-256 核验后原子发布；同名不同摘要会阻止覆盖，latest.json 最后原子替换。官网只同步 site/index.html、styles.css、app.js 与 screenshots/，使用固定主机指纹、拒绝符号链接并先替换静态资源、最后原子替换 HTML；不会更改 /srv/hexbuddy/downloads、Caddy、统计容器或数据库。首次启用前，在仓库 Settings → Secrets and variables → Actions 配置下载镜像五项 Secret，以及官网五项 SITE_* Secret；官网另复用 MIRROR_DEPLOY_PATH 检查目标边界。镜像与官网两流程共需十项不同的 repository secrets。每个 *_SSH_KEY Secret 保存专用私钥的完整文本，而不是本机文件路径；每个 *_SSH_KNOWN_HOSTS Secret 保存经核验的服务端公钥，禁止使用 StrictHostKeyChecking=no。官网 SSH 账号仅需写入站点目录和 /tmp 暂存区，不应使用 root 私钥。
- deploy-cn-stats.yml 先在 Windows runner 验证目录、测试、独立服务端构建以及运维后台 `admin/` 类型检查与静态构建，再由 Linux runner 编译 `admin/dist/` 并使用 `CN_STATS_SSH_KEY` 和 `CN_STATS_SSH_KNOWN_HOSTS` 两项 repository secrets 部署。将这两项配置为 Actions repository secrets（不是未绑定到 job 的 environment secrets）；缺少任一项时部署 job 明确失败，避免把跳过误报为部署成功。当前 RackNerd 主机、`hexbuddy-cn-deploy` 账号、`/opt/hexbuddy-cn-stats`、`/srv/hexbuddy/site`（含 `/srv/hexbuddy/site/admin`）和 `systemd` 模式固定在工作流及服务器分发器中，不再需要同名目标 Secret。专用公钥必须使用 `restrict,command="/usr/local/sbin/hexbuddy-cn-stats-deploy-dispatch"`；分发器由 root 安装并维护，SSH 只接受带 Actions 运行编号及重试编号的 `prepare` / `upload` / `deploy`。若后续新增归档目录或文件后缀，必须先同步服务器分发器再推送 `main`。部署账号仅可写服务代码、上传暂存区和官网/后台白名单目录，sudoers 仅允许无密码执行 `/usr/bin/systemctl restart hexbuddy-cn-stats`；服务进程对代码只读。归档拒绝越权文件、符号链接、路径穿越和超限内容；部署不触碰 Caddy 配置、统计数据库、public/、下载目录或令牌文件。不要复用 root 私钥。systemd 用 `LoadCredential` 从服务器现有私有令牌文件加载凭据，再通过 `DIAGNOSTICS_GITHUB_TOKEN_FILE=%d/diagnostics_github_token` 交给服务；维护者 Token 不进入 Actions Secrets 或客户端。

更多跨会话工程决策与运维拓扑，见 [`docs/engineering-context.md`](./docs/engineering-context.md) 与 [`docs/admin-ops-guide.md`](./docs/admin-ops-guide.md)。

本节 Windows 提交门禁中的 pnpm check 现在先运行 check:arch 与 check:rules，再执行双端类型检查、Win32 模拟全量测试和生产构建。

### 6.3 面向玩家的 `CHANGELOG.md` 与发版闭环
- 在 [`CHANGELOG.md`](./CHANGELOG.md) 中使用玩家可读的中文分组（`### ✨ 新增功能` / `### ⚡ 体验与性能优化` / `### 🐛 问题修复`）记录变更。
- **仅在确认需要构建并发布正式 Windows 安装包（`Setup.exe`）与便携包（`Portable.exe`）时推送 `v*` 标签**；CI 会自动调用 `scripts/extract-changelog.mjs` 将对应版本中文说明同步至 GitHub Release 与客户端在线更新面板。
- **打标签前必须先在 `CHANGELOG.md` 写好 `## [vX.Y.Z] - YYYY-MM-DD` 段落**：构建流程第一步即以 `--release` 严格模式提取该段落作为 Release 正文（附下载说明），缺失时 CI 直接失败，不会发布空白说明。
- 标签必须与 `package.json` 的应用版本一致；`scripts/verify-release-version.mjs` 在说明提取和打包前检查，不通过时禁止发布。
- **发布后修订说明**：直接修改 `main` 上的 `CHANGELOG.md` 并推送，`sync-release-notes.yml` 会自动把所有已发布版本的 Release 正文同步为最新内容；也可在 Actions 页手动触发。
- **稳定版发布**：推送匹配 `package.json` 版本且不含预发布后缀的 `vX.Y.Z` 标签后，tag 工作流会运行完整检查并发布稳定版，设置 `make_latest: true`。合并代码和发布版本时，应在更新日志及发布说明中准确记录尚未完成的实机验收范围；自动化通过不等于真实游戏环境已验证。
- **预发布**：使用 `1.1.0-beta.1` / `v1.1.0-beta.1` 形式，首个预发布标识符必须以字母开头以兼容 electron-builder 的渠道元数据。工作流发布 `beta.yml` 与 `prerelease.json`，设置 `prerelease: true`、`make_latest: false`，不更改稳定版 Latest 或 `latest.json`。默认更新渠道仍为正式版；预发布渠道接受稳定版与预发布中 SemVer 较新的版本，切回正式版不会自动降级。从 `1.0.9` 及更早版本首次体验预发布需手动下载安装。
