# 第四阶段后续任务执行记录

日期：2026-11-30，Asia/Shanghai。任务依据：[第四阶段审计与规划](zero-extra-actions-and-audit-2026-11-30.md)。

## 执行顺序与当前状态

先处理发版前 P0，不在运行时迁移中混入未经游戏样本验证的自动选卡识别。下表区分实际完成、资料核验和等待环境，不能将“工作流已配置”算作平台验收通过。

| 顺序 | 第四阶段事项 | 当前状态 | 剩余条件 |
| --- | --- | --- | --- |
| 1 | DEP-001 依赖迁移及 Windows 验收 | **进行中**：工具链迁移、全依赖审计、本机原生冒烟和 macOS arm64 打包检查完成 | Windows 工作流实际运行、真实游戏 HUD／OCR／快捷键／更新安装及目标架构验收，未整体关闭 |
| 2 | 实战已选海克斯的可靠自动证据 | 已核验 Riot 文档及官方示例，**未证实可靠已选来源** | Windows 当前游戏版本的只读 OpenAPI／响应或正常游玩画面样本；不新增补录或把候选推定为持有 |
| 3 | 规则／模式识别与接入边界 | 已核验官方队列常量及现有代码，**识别实现未完成** | 常规大乱斗、Mayhem、活动规则及其他模式的当前客户端脱敏快照；不能仅用 ARAM 或地图 ID 区分 |
| 4 | 多来源与逐表数据血缘 | 补充核验了上游固定快照的跨版本复用声明，**实现未开始** | 接入逐表／逐英雄来源及缺失状态；第二统计源需单独验证口径与许可 |
| 5 | 持续 UI／原生回归 | 已增加真实 Electron 冒烟、打包产物检查和双平台非发布 CI 配置 | GitHub CI 结果、浏览器步骤自动化与真实脱敏 OCR fixture；当前 CI 尚未运行 |
| 6～9 | 可读性、攻略直达、诊断性能、大文件与失败恢复 | 尚未进入实施 | 继续按第四阶段原表执行；原有 11 个建议行数预警仍保留 |

本轮没有提交／推送、创建标签或发布 Release，版本保持 `0.5.2`。第四阶段已有功能改动继续保留在工作区，未重写其历史验收结果。

> 同日追加的[发版就绪评估](release-readiness-2026-11-30.md)结论为**暂不放行正式版**：原 123 项基础回归与本机门禁通过，但新增更新器／HUD 诊断共 4 项失败，另发现 Windows 包验收路径与发布门禁缺陷。已连续登记 BUG-019～025，全部待修；模式边界、Windows 实机和版本说明仍需收口。下文迁移通过记录不代表这些后续发现已修复。

> 2026-12-01 续记：[七项阻塞修复与回归](release-blocker-fixes-2026-12-01.md)已完成，正式回归为 155 项。上述“全部待修”是修复前时点；当前七项为代码／本地回归通过，尚不能以此关闭模式准入或 Windows 验收。

## DEP-001：选型与兼容性核验

未来方向是维持现有 Electron 单主进程、隔离 preload、React HUD 与 Koffi Win32 边界，建立真实原生／打包门禁后再扩展业务；不更换桌面框架，也不借升级重新设计界面。

实际查询 npm 官方 registry 的当日稳定 `latest`，对照 Electron 分段 breaking changes、electron-vite 官方 React/TS 默认模板及 Vite／Vitest 官方迁移指南后，落地以下版本：

| 包 | 迁移前实际安装 | 迁移后实际安装 | 处理 |
| --- | --- | --- | --- |
| Electron | 36.9.5 | **45.5.0** | 审核 37～45 迁移，处理异步剪贴板和官方二进制安装入口 |
| electron-vite | 3.1.0 | **6.0.0** | 使用 `build.externalizeDeps`，不继续调用旧插件 |
| Vite | 6.4.6 | **8.4.0** | 对照 7／8 迁移指南，配置使用 `.mts` 明确 ESM，避免原生加载器警告 |
| @vitejs/plugin-react | 4.7.0 | **6.3.0** | 对齐 Vite 8 与官方模板的插件主版本 |
| Vitest | 3.2.7 | **5.1.2** | 对照 4／5 迁移，保留新版本默认 mock 清理行为，修正启动副作用测试时机 |
| electron-builder | 26.18.0 | **26.18.0** | 声明最低范围提升至当前锁定版本；补实际打包和 glob 消费者回归 |
| Koffi | 3.3.8 | **3.3.8** | 不无谓升级；测试真实 Electron 及打包后加载，Win32 调用仍待 Windows |

Tailwind 及其 Vite 插件声明同步到已经锁定的 4.3.5，不声称这是一次实际安装版本升级。其余依赖不因存在新版就一并跨主版本变更。

- 开发 Node 兼容范围设为 `^22.12.0 || ^24.0.0 || >=26.0.0`，CI 选 Node 24 LTS。开发 Node 与 Electron 内嵌 Node 是不同环境。
- 当前本机开发 Node 26.5.0、pnpm 11.15.1；Electron 45.5.0 内嵌 Node 24.22.3／Chromium 156.0.8078.109。
- 新 Electron 不再支持 macOS 12 及 Windows ia32；macOS 最低 13，桌面目标使用 64 位。现有 Windows 构建继续以 x64 为验收目标，没有新增或声称完成 Windows ARM64 支持。
- Electron 45 的 sandbox preload 变更已经检查：项目保持现有 `sandbox: false`／`contextIsolation: true`，preload 仅依赖 Electron 桥接，不通过降低隔离规避迁移。原生冒烟确认 renderer 中 `require` 不可用并能通过真实 preload 完成 bootstrap。

### 已修改的迁移行为

1. `clipboard.readText`／`writeText` 按 Promise 处理。装备复制等待成功后反馈，失败向调用者传播；定时恢复等待异步读取且防止旧任务覆盖新复制。普通文本复制 IPC 也返回写入 Promise。
2. `scripts/ensure-electron.mjs` 调用 Electron 官方 `install.js`，在安装阶段显式下载／校验；删除原先仅 macOS 生效的手工下载解压分支，下载失败返回非零状态。
3. `electron.vite.config.ts`／`vitest.config.ts` 改为 `.mts`，同步 TypeScript include；不修改整个应用的模块类型，不关闭配置警告来掩盖问题。
4. Vitest 5 在测试前清除 mock 调用记录。preload 测试改在测试体中执行启动导入，继续验证真正的 `exposeInMainWorld`，不放宽断言或关闭默认清理。

### 新增缺陷记录：BUG-018

**P1，异步恢复剪贴板与新复制竞争。** 迁移后的最初实现只串行化主动复制，没有将已经开始的异步定时恢复纳入同一队列。恢复写入较慢时，之后复制的新装备名会被恢复的旧文本覆盖。

- 新用例先复现：`pnpm exec vitest run tests/clipboard.regression.test.ts` 返回 1，4 项中 1 项失败，最终文本为 `previous text` 而非新装备名。
- 修复：将恢复也排进同一写入队列，并保留请求版本校验；已开始的恢复先结束，再执行新复制。
- 同命令修复后 **4／4 通过**。同文件还覆盖原文本异步恢复、写失败不报成功、连续复制顺序。
- 恢复功能仍只恢复文本，不声称保留图片、HTML 等全部剪贴板格式；原生验收不改写用户剪贴板。

## 依赖审计与限定覆盖

全部审计明确使用 `https://registry.npmjs.org`，不将镜像不支持 audit 的错误视为通过。

| 时点 | 全依赖审计结果 |
| --- | --- |
| 第四阶段原始基线 | **53 条**：2 critical、14 high、28 moderate、9 low |
| 受维护运行时／工具链迁移后 | **1 moderate**：打包器依赖的 minimatch |
| 限定覆盖并验证后 | **0 已知告警**，`pnpm audit` 返回 0 |

剩余 minimatch 公告涉及 globparts 放大。不是对所有旧 minimatch 全局强制覆盖，而是仅对两个已核对的消费者限定版本：

```yaml
overrides:
  "app-builder-lib@26.18.0>minimatch": "11.0.9"
  "@electron/universal@2.0.3>minimatch": "11.0.9"
```

minimatch 11 存在重大内部及 API 变化，不能宣称与 9／10 全面兼容。已核对当前两个消费者使用的 API，并以真实 `FileMatcher`／universal 依赖执行 3 项回归：应用资源包含、目录和排除规则、原生库解包及 basename 匹配。覆盖前和覆盖后均通过，另完成本机实际打包；Windows 打包仍待 CI。

退出条件：上游打包器自行升级到修复依赖后重新检查并移除对应覆盖，重跑这些回归及各目标实际打包。审计零告警仅表示本次 registry 公告匹配结果，不代表不存在未知漏洞或完成全部应用安全证明。

## 可重复原生与打包验收

### `pnpm test:native`

用 Vite 构建隔离的临时原生测试入口，启动真实 Electron、生产 preload、生产 renderer 和真实种子／推荐引擎；不使用浏览器假 bridge 代替原生 IPC。测试使用临时 userData／sessionData，阻断远程 HTTP(S)，不启动 League watchers。

本机 **macOS 26.6.2 arm64** 已通过 7 项：生产界面 bootstrap、Koffi 加载、剪贴板 Promise 读取、位图往返、透明 HUD 三卡边界、桌面显示器元数据、系统快捷键注册→暂停录制→所有者销毁→恢复。Windows 窗口几何／原生 OCR 明确标记 `skipped`。

- HUD 截图在 1280×720 窗口、130% HUD 下检查卡片不重叠、不越界，选卡时无出装面板；截图为真实生产组件。远程图片被阻断，**不属于图标加载验收**。
- 对置顶、穿透、capture protection 仅验证 API 调用可执行，**不等于真实游戏输入命中、捕获排除或独占全屏验收**；测试窗口未通过生产 `windowManager` 的完整创建路径。
- 本机首次隐藏窗口截图报 `UnknownVizError`，改用官方支持的 `capturePage(undefined, { stayHidden: true })` 后通过；这是验收捕获方式修正，不冒充游戏捕屏缺陷修复。
- 本机 F23／F24 单独注册成功、同时注册冲突；F10／F11 同时注册成功。验收使用后一组合，继续严格断言生命周期。应用注册失败提示改为可能占用或系统不支持，不再直接归咎微信／QQ。
- 进程退出码不足以判断 Electron 测试通过。驱动同时核对唯一 runId、`completed` 和失败项；防止关闭隐藏窗口后提前退出、复用旧报告造成假绿。
- Windows 分支准备了自身窗口几何及合成文本图的 WinRT OCR 检查；语言包不可用明确跳过。**合成文本图不能替代真实游戏海克斯截图**。
- 临时入口 `out/native-smoke` 在 finally 清理，防止混入产品 `out/**/*` 打包规则；截图和报告放在忽略提交的 `.qa/`。

### `pnpm pack:mac` 与 `pnpm test:package`

已实际完成本机 ad hoc 签名的 macOS arm64 `.app` 目录构建，未公证、未发布 DMG 或 Release。可重复产物检查验证：

- asar 包含生产 main／preload／renderer，没有 native-smoke、tests、`.qa`；
- Koffi `.node` 确实存在于 `app.asar.unpacked`；
- 外置种子和图标指纹与当前源码资源一致，版本仍为 0.5.2；
- **运行打包后的 Electron 可执行文件**，以测试专用 Node 模式加载包内 Koffi 3.3.8，确认不是只加载工作区依赖。

这不是安装器执行、游戏联调、更新替换或所有架构验收。打包器关于其他操作系统 Koffi 可选包未包含的提示，不等于当前 arm64 原生库缺失；实际本机包内库加载已单独检查。

### 非发布 CI

新增 `.github/workflows/verify-desktop.yml`，在 PR、main 推送或手动触发时验证 Windows／macOS：锁文件安装、类型／架构／回归、全依赖审计、生产构建、原生冒烟、非发布打包、包内原生库检查，上传隔离 QA 报告及 HUD 截图。

- 权限仅 `contents: read`；无创建 tag／Release 步骤，打包显式 `--publish never`。
- Actions 版本已从各官方仓库核对并固定到完整 commit SHA。
- **本轮尚未提交／推送，因此该工作流尚未在 GitHub 上运行。** 即使未来托管 runner 通过，也不能代替真实游戏、安装器交互、多屏与高 DPI 验收。

## 验证记录与复跑顺序

本轮最终门禁：`pnpm check` **17 个文件、123 项测试**通过，Node／Web 类型和架构通过；`pnpm build`、`pnpm test:native`、`pnpm audit:deps`、`git diff --check` 通过。本机打包及 `pnpm test:package` 通过。源码仍有原 11 个 350 行建议预警，没有超过 450 行硬上限或显式 any。

```sh
pnpm install --frozen-lockfile --registry=https://registry.npmjs.org
pnpm check
pnpm build
pnpm test:native
pnpm audit:deps
# 按当前操作系统选择其一，仅本地打包：
pnpm pack:mac
# Windows: pnpm dist:win
pnpm test:package
git diff --check
```

包内检查默认识别本机默认输出目录，也可 `pnpm test:package /绝对路径/HexBuddy.app`（Windows 可传 `win-unpacked` 目录）。修改代码后须先重新构建对应包，不能用旧包证明新代码已打包。

## 下一项的核验结果

见 [实战自动证据、模式边界与数据血缘核验](live-evidence-and-mode-boundaries-2026-11-30.md)。没有新增猜测已选、自动操作游戏、玩家补录或未经样本确认的模式字段适配。

## 一手资料

均于 2026-11-30 实际查询；本地命令和产物是本轮验收依据，资料不替代实测。

- Electron 45.5.0 breaking changes：<https://github.com/electron/electron/blob/v45.5.0/docs/breaking-changes.md>
- Electron 45.5.0 clipboard：<https://github.com/electron/electron/blob/v45.5.0/docs/api/clipboard.md>
- Electron 45.5.0 globalShortcut：<https://github.com/electron/electron/blob/v45.5.0/docs/api/global-shortcut.md>
- Electron 45.5.0 webContents.capturePage：<https://github.com/electron/electron/blob/v45.5.0/docs/api/web-contents.md>
- electron-vite 6 变更：<https://github.com/alex8088/electron-vite/blob/v6.0.0/CHANGELOG.md>
- 官方 React/TS 模板：<https://github.com/alex8088/quick-start/tree/master/packages/create-electron/template/react-ts>
- Vitest 5 迁移：<https://vitest.dev/guide/migration.html>；Vitest 4 迁移：<https://v4.vitest.dev/guide/migration.html>
- Vite 8 迁移：<https://vite.dev/guide/migration.html>；Vite 7 迁移：<https://v7.vite.dev/guide/migration.html>
- minimatch 变更：<https://github.com/isaacs/minimatch/compare/v10.2.6...v11.0.1>
- Actions 官方仓库：<https://github.com/actions/checkout>、<https://github.com/actions/setup-node>、<https://github.com/actions/upload-artifact>、<https://github.com/pnpm/action-setup>
