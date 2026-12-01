# 0.6.0 发版执行记录

日期：2026-12-01，Asia/Shanghai。用户授权：逐个完成剩余事项，然后发版。起点为 `e35acad622624c4ed7ef257e50273719b4a7af3c` 之后尚未提交的第四阶段与阻塞修复改动，未删除或覆盖前期记录。

**当前状态：v0.6.0 已提升为 GitHub 稳定版并设为 Latest；Release 附件与 SHA-256 未变。** 正式发布工作流、Windows 安装升级、macOS／Windows 门禁及资产均已核验。真实游戏／多屏 DPI／在线更新交互仍未完成实机验收，现按用户要求发布稳定版并在说明中保留此边界。

## 逐项执行

| 项目 | 当前结果 | 剩余条件 |
| --- | --- | --- |
| BUG-019～025 | 前轮已修复；本轮继续保留全部正式回归 | 新提交的 Windows 门禁与实际更新安装验收 |
| 模式准入／BUG-026 | 已实现保守适配和未知／非目标模式降级，接入 Live、选人、推荐、购物、手动与自动识屏、HUD 和本地战绩边界 | 当前 Windows 客户端的真实目标／非目标模式及重连样本验证；不能仅凭合成 fixture 宣称完成 |
| 手动识屏入口／BUG-027 | 界面按钮与快捷键统一缓存重置、候选闭合与模式检查；导入截图不再覆盖真实对局候选 | Windows 游戏图像验证 |
| Windows 原生门禁／BUG-028 | 修复按构造标题查找窗口：加载生产页后标题会改变；改用该窗口的原生 HWND | Windows CI 实际执行 |
| 本地玩家识别／BUG-029 | 完整 Riot ID 优先，弱标识必须唯一；拒绝冲突与歧义，不猜第一位玩家 | 同名场景正式回归与 Windows 目标样本 |
| 非发布 CI 与候选包 | 增加 Windows 候选安装版／便携版 artifact，供正式发版前验收 | 提交推送后等待远端结果 |
| 安装／升级自动化 | 增加仅允许隔离 Windows GitHub runner 执行的 `pnpm test:install`；校验固定旧版安装器摘要，实际安装 0.5.2 后升级候选，检查偏好文件保留、安装后包与真实 Portable 运行时 | Windows CI 首次运行；不代表完成实际在线更新交互或便携替换脚本验收 |
| 版本及中文说明 | `package.json` 准备为 `0.6.0`，CHANGELOG 增加对应段落并明确能力边界 | 全部门禁和实机验收完成后才能推送 `v0.6.0` |
| Windows 游戏／安装更新 | 待验收 | 真实游戏、模式来源、HUD 输入／穿透、快捷键、OCR、DPI／多屏、重连、NSIS／Portable 安装升级 |

## 模式证据与降级

- Riot 官方 `queues.json` 于本轮实际读取，450 为普通 ARAM、720 为 ARAM Clash、2400 为 ARAM: Mayhem；地图或 `gameMode = ARAM` 不能独立证明目标模式。
- LCU 本地 `/lol-gameflow/v1/session` 采用白名单解析，只保留队列、对局、阶段、运行／自定义标志和英雄 ID；不保留昵称、账号标识、密码或令牌。LCU 并非 Riot 正式支持的第三方接口，字段缺失／类型变化必须降级，不能猜测。
- Live 响应前后分别读取当前 gameflow，要求相同正数 gameId、2400 队列、InProgress、客户端运行、非自定义；还需本地玩家映射成功、ARAM／地图 12、完整十人英雄多重集合一致。选择阶段另要求相同 gameId 与 ChampSelect。
- 未知／非目标模式时保留连接事实，但停止适用性未经确认的局内识屏、购物提示和推荐；候选清空、晚到 OCR 结果作废，不新增玩家确认步骤。Live 读取临时失败会撤销模式许可，同时保留会话和已有可靠记录，避免把瞬断当作结束。
- 已识别 Mayhem 后仍将活动规则标为 `unverified`。不据队列自动选择常规或活动统计；展开面板明确显示所选资料的补丁／模式仅作参考。
- 实现参考已读取的公开提取 schema，其维护者明确提示可能过期；它仅用于建立严格边界，不能替代当前 Windows 样本。因此正向实战兼容验收仍开放。

## 缺陷与回归

- **BUG-026，P1**：原通路对任意有效对局开放识屏及海克斯推荐。先在真实 `visionLoop` 上增加两个用例：未知模式仍调用自动识屏、非目标模式手动识屏仍成功；修复前 **2 失败／26 对照通过**。新增模式解析、前后会话一致性、队列排除、时效、阵容、本地玩家、地图、重连、未知推荐清空及晚到结果回归。
- **BUG-027，P1**：原 `ocr:capture-screen` IPC 直接识屏写候选，绕过快捷键通路已有的缓存失效处理；导入图片也会覆盖当前实战候选。统一入口并增加实际 IPC handler 回归；截图分析结果只可回填演练状态，不作为当前游戏画面证据。此项按代码路径审查登记，不冒充已进行 Windows 实机复现。
- **BUG-028，P1**：原 Windows 冒烟用构造时标题 `FindWindowW`，生产页加载后的标题不同，导致门禁在真实打包前失败。工程审查在锁定 Electron 的本机探针核实标题变化；改用 `getNativeWindowHandle()` 直接取本窗口 HWND，Windows 分支仍需实际 runner 验证。
- **BUG-029，P2**：本地玩家匹配将完整 Riot ID 与显示名用 OR 合并，排在前面的同名不同 tag 玩家会被误认；英雄集合校验无法区分本地玩家是谁。实际 `ReadOnlyLiveWatcher` 回归先失败：期待英雄 1，实际为 222；改为完整 ID 唯一精确匹配，缺失时才允许无冲突的唯一弱标识，删除取第一位玩家的兜底，并补身份优先级回归。
- **BUG-030，P1（验收门禁）**：首次真实 Windows runner 在创建 OCR 合成样图后，离屏窗口的 `capturePage()` 抛出 `UnknownVizError`，导致安装打包被门禁正确阻止。此前生产 HUD 截图、Win32 HWND／几何、快捷键检查均通过。第一次改用隐藏普通窗口及 `stayHidden` 后，Windows [46469541711](https://github.com/mik-myp/hex-aram-assistant/actions/runs/46469541711) 仍失败；随后本地离屏 `paint` 探针还取得空首帧，均保留为失败尝试，不能写作修复成功。最终将 OCR 样图改为固定的 900×180 文本 PNG，增加跨平台解码／尺寸断言，保留输出图；生产 HUD 页面真实截图仍单独验证。这样不再将临时样图窗口的合成表面时序与 OCR 结果混作一次验收，不跳过 OCR，期待识别 `HELLO WORLD` 的断言保持不变。等待本地与远端验证。
- **BUG-031，P1（生产 OCR）**：固定样图通过后，Windows [46470652308](https://github.com/mik-myp/hex-aram-assistant/actions/runs/46470652308) 首次进入生产 WinRT 适配器即返回 `error`。增加仅包含白名单阶段／HRESULT／超时类别的错误码后，[46471482949](https://github.com/mik-myp/hex-aram-assistant/actions/runs/46471482949) 明确在 **3223ms** 被现有 3200ms 请求时限终止，不能归因为识别错误或缺少语言包。首次请求同时承担 PowerShell／CLR／OCR 引擎初始化，原实现不区分新进程与常驻请求。正式新增生命周期测试先得到 **2 失败／3 通过**：4500ms 首次初始化被提前终止、冷启动与常驻超时无法区分；随后为新进程首次请求设置独立 12 秒总预算，常驻请求仍为 3200ms，并验证失败清理后可创建新进程。Windows 冒烟增加首次与复用两次真实识别，结果仍待 runner 确认，不能仅凭延长预算宣称修复。
- **BUG-032，P2（生产 OCR）**：独立工程复审确认 WinRT 位图没有显式释放，文件流只在识别成功路径关闭，decoder／bitmap／recognize 异常时常驻进程仍可能持有图像文件。改为逐帧初始化资源并在 `finally` 释放位图和流，再清空引用；响应发送移至清理之后，避免 JS 收到响应后立即改写同一路径。保留阶段／HRESULT 诊断并区分 JS 写文件、回复解析和匹配错误。Windows [46472711059](https://github.com/mik-myp/hex-aram-assistant/actions/runs/46472711059) 已证明扩大首次预算后**首帧成功、复用第二帧失败**；当时第二帧仍是通用 error，不能未经进一步验证就归因为文件占用。下一次冷／热双识别继续严格作为门禁。

## 本轮验证与发布结果

本地验证完成：

- `pnpm check`：24 个文件、201 项通过；105 个源码文件，零显式 any、无硬上限超标；11 个建议行数预警。
- `pnpm build`、`pnpm audit:deps` 与 `git diff --check` 通过，全依赖零已知告警。
- 本机真实 Electron 原生检查 8 项通过；新增未知模式下实际生产 HUD 清空推荐、恢复演练的检查。Windows geometry／OCR 在本机明确跳过。
- 本机实际重新构建 `0.6.0` macOS arm64 `.app` 并完成 `pnpm test:package`，生产入口、种子、QA 排除与包内 Koffi 加载通过。未发布 DMG，未将本机结果当作 Windows 验收。
- `RELEASE_TAG=v0.6.0 node scripts/verify-release-version.mjs` 通过；严格提取对应中文更新说明通过。
- 新增安装自动化仅做本地语法／流程契约检查，必须以远端 Windows 实际执行为准。

候选提交 `ceee16794215dac5415fec56d39cfb8bc44b500f` 已推送至 `main`。首次非发布验证：[Actions 46468065781](https://github.com/mik-myp/hex-aram-assistant/actions/runs/46468065781)。Windows 安装依赖、201 项回归、审计与构建通过；原生检查的生产页／preload、Koffi、剪贴板、位图、透明 HUD、显示元数据、未知模式降级、快捷键和 Win32 自有窗口几何通过，随后遇 BUG-030，打包／安装正确跳过。macOS job 当时排队，不能记为远端通过。修复后的 CI 与 artifact 结果将在完成后追加。此前 [155 项回归与七项修复](release-blocker-fixes-2026-12-01.md) 保留为历史，不拿旧包证明新代码。

### 后续执行：WinRT 复用与 HUD 截图

- `3cf349c` 的 [Actions 46473909573](https://github.com/mik-myp/hex-aram-assistant/actions/runs/46473909573) 实际结果为失败：Windows 首次识别通过，第二次在 JS `image-write` 阶段 1ms 内失败，并未进入第二次 WinRT 识别；不能再将其解释为冷启动超时。macOS 则在隐藏 HUD 的 `capturePage(stayHidden: true)` 遇到 `UnknownVizError`，尚未运行该提交的远端打包。
- 本机上轮 `pnpm pack:mac && pnpm test:package` 已确认成功，仅证明 `3cf349c` 的 macOS arm64 包内入口、种子和 Koffi 正常。
- 为 WinRT 临时文件增加两个正式回归：每帧路径独立且完成后移除、超时后移除。原实现 **2 失败／5 通过**，确认共享固定文件名与生命周期缺口；这不是在 macOS 上复现 Windows 内核文件占用。随后每次请求创建私有临时目录并在 `finally` 删除，成功、错误与超时均经过清理；关闭 worker 等待已在执行的请求完成。继续保留 WinRT 清理后才回响应的顺序，不能把私有路径当成可省略资源释放的理由。
- HUD 冒烟按生产流程 `showInactive()` 后等待两次动画帧再截图；仍要求三张生产卡片不重叠、选卡时无购物面板，增加截图非空及尺寸断言，不将截图失败改成跳过。
- 最新本地 `pnpm check && pnpm build && pnpm test:native`：**25 文件、208 测试通过**；105 源码文件、0 any、无硬上限违规，12 个建议行数预警；原生检查 9 项通过，Windows 专属项目在 macOS 明确跳过。Windows 冷／热双识别、打包与安装仍等待本次修复后的远端结果。

### 后续执行：首次 Windows 打包与竞态复审

- `54f3f49` 的 [Actions 46550978953](https://github.com/mik-myp/hex-aram-assistant/actions/runs/46550978953) 已实际通过 Windows **11 项原生检查**，包含同一生产适配器的冷／热两次 `HELLO WORLD` 识别，随后 NSIS／Portable 构建成功。包验证在 `asar.extractFile` 读取入口时报 `out/main/index.js was not found`，安装验证尚未执行。这是 BUG-021 原修复只覆盖条目列表、遗漏提取参数的平台分隔符：保留原记录，补充将规范 `/` 路径转回本机 `normalize()` 后传给 asar。新增测试用锁定 asar 的真实 Filesystem 实现配合 `path.win32` 执行脚本中的同一提取表达式，先得到 **1 失败／6 通过**，不能只用模拟字符串通过掩盖实际 Windows 路径问题。
- 同次 macOS 截图已成功生成，失败变为图像尺寸 1024×677 与显示前 1280×720 不符。显示窗口会被 runner 桌面工作区约束，改在 `showInactive()` 与两次动画帧之后测量布局及窗口尺寸，截图和几何断言采用同一实际画面；本机原生检查继续通过。
- **BUG-033，P2（生产 OCR）**：独立复审与正式回归复现：旧 worker 超时后，新 worker 已在等待，旧进程缓冲 stdout 才到达，原回调直接使用全局 resolver，使新请求得到 `STALE-FROM-OLD-WORKER`。回归先 **1 失败／7 通过**；stdout 入口增加进程归属检查，仅当前 worker 可改写缓冲或完成请求。
- **BUG-034，P2（生产 OCR）**：独立复审与正式回归复现：A 正在识别、B 已排队，此时关闭只杀死 A，B 随后重建 worker，关闭等待 B 后返回但新进程仍存活且已没有 idle timer。回归先 **1 失败／8 通过**。关闭以 generation 作废旧排队及写图中的请求，停机期间拒绝新请求，等待旧队列清理完毕；关闭完成后的正常新请求仍可按需启动。

### 后续执行：Windows 安装覆盖验证

- `245be02` 的 [Actions 46552756809](https://github.com/mik-myp/hex-aram-assistant/actions/runs/46552756809)：macOS 全部门禁通过；Windows 的 212 项回归、审计、构建、11 项原生检查、NSIS／Portable 构建及包内入口／原生库验证通过，随后在安装升级验收读取 manifest 时失败。旧版 0.5.2 安装已验证，候选安装命令成功退出，但新版版本号、偏好保留、安装后包和 Portable 断言尚未完成，不能记为安装升级通过。
- **BUG-035，P2（安装验收脚本）**：锁定的 `@electron/asar` 按归档路径缓存包头／文件偏移。脚本读取旧版后，NSIS 覆盖同一路径，第二次读取仍使用旧偏移，CI 报 `Unexpected token 'A'`。新增正式回归实际创建两份内容／偏移不同的 ASAR，读取旧版后用完整文件覆盖同一路径；修复前分支得到 `Unexpected token '\\0'`，确认缓存的旧偏移读取新版数据会失败。每次读取安装 manifest 前调用 `asar.uncache(archive)`，保留完整版本、偏好与运行时断言；不以此错误推断发布包损坏。
- 首次 Windows CI `[46554626805](https://github.com/mik-myp/hex-aram-assistant/actions/runs/46554626805)` 在 213 项测试中因回归夹具失败而停止，未进入打包／安装步骤。日志显示 `asar.createPackage()` 返回时其输出流尚未完全写入，测试立即在同一路径重建档案，导致夹具自身读到零字节。保留失败记录并改为先在候选路径构建归档、等待 manifest 可读且文件大小稳定，再通过完整文件复制模拟 NSIS 覆盖；回归显式断言未清缓存时读取失败，再断言生产 `installedManifest()` 读到 `0.6.0`。修正夹具后的 Windows Actions 仍须实际通过后才能确认该门禁闭合。
- HUD 截图等待调整为三张真实贴标 DOM 就绪后再等待两次动画帧，避免截图取得绘制前的旧表面。本机重新截图人工检查三张贴标可见、文字清晰且互不重叠；受测环境阻断远端图片请求，卡面图标缺图属于隔离测试条件。Windows 冷／热 OCR 后另增加实际临时目录清理断言。
- 独立复审 `245be02` 的 generation／stopping：未发现确定性新阻塞；隔离探针 5／5 通过，覆盖重复关闭、排队／写图／清理期间关闭和关闭后重启。这不替代 Windows 实际识别。
- `fd078ff` 推送后，GitHub Windows 因夹具尚未等待 ASAR 输出结束而失败；macOS job 通过。夹具重写后本地 BUG-035 回归连续 5 次通过；完整 `pnpm check && pnpm audit:deps && pnpm build && pnpm test:native` 通过：**26 文件、213 项测试**，依赖审计零已知漏洞，105 源码文件、0 any、无硬上限违规，12 个建议行数预警；本机原生检查 9 项通过，Windows 专属项明确跳过。新的修正尚未提交／推送，必须以其 Windows Actions 中安装／升级结果追加；不沿用先前失败提交的结果。
- 修正提交 `c7f997bfe7d99ebb04e204745d49c963c4072096` 的[双平台 Actions](https://github.com/mik-myp/hex-aram-assistant/actions/runs/46555672092) 已全部成功：Windows 213 项测试、依赖审计、生产构建、11 项原生检查、NSIS／Portable 构建、包内入口与原生依赖加载、实际安装升级检查均通过；macOS 端测试、审计、构建、原生检查、arm64 包和包内验证均通过。
- 同一 Windows run 产物 `HexBuddy-Windows-Candidate` artifact（ID `15444285106`，255,076,183 bytes）已生成。随附 Windows 安装报告确认：已安装经摘要核对的 0.5.2；覆盖升级到 0.6.0 后偏好文件保留；安装版生产入口、种子数据和 Koffi 加载成功；Portable wrapper 实际解包并运行 Electron 45.5.0／Windows x64 的 Koffi。native QA 中 Win32 窗口客户区几何、WinRT OCR 冷／热两次识别也通过。实机游戏截图、目标／非目标模式、DPI／多屏与线上更新仍未验收。
- 发布前再次查询 GitHub，稳定 latest 仍为 `v0.5.2`（2026-11-28 发布），远端不存在 `v0.6.0` tag；版本校验和严格 CHANGELOG 提取已通过。拟用 `v0.6.0` 标签运行现有发布工作流，所有门禁再次在打包后、发布前执行；工作流只发布 GitHub prerelease (`make_latest: false`)。
- **正式发版完成：** [`v0.6.0` GitHub Release](https://github.com/mik-myp/hex-aram-assistant/releases/tag/v0.6.0) 于 2026-12-01 02:06 UTC 发布，属性 `prerelease=true`；[发布 Actions 46557807314](https://github.com/mik-myp/hex-aram-assistant/actions/runs/46557807314) 全部成功，包含最后一次 Windows 安装升级验收。标签解引用到 `8c464dc65f305ebfdd4d5c422f5365a537c0b6c`。
- 已发布附件及 GitHub API 返回的 SHA-256：`HexBuddy-Setup-0.6.0.exe` 136,231,787 bytes，`7debef5fb4699d29abdc46b038ae646df6ffe97bdd79c81f95b9f50521442732`；`HexBuddy-Portable-0.6.0.exe` 118,819,337 bytes，`62bd1c62cf6d59184be58ba857b2314ae80621da4e35a1b443f7ede823de0a45`；`latest.yml` 345 bytes，`568ce1c9a093196162e94e3a048318c8d3f8e07c0658a18d6f104af4b4d98d9c`。
- 发布后复核 `/releases/latest` 仍返回稳定 `v0.5.2`，因此预发布没有替换稳定下载／自动更新渠道。尚待真实游戏截图与选卡、队列与活动模式样本、高 DPI／多显示器／输入穿透、真实在线更新交互及 Portable 替换脚本；这些边界在发布说明中已明确标注。

### 发布渠道与剩余环境边界（发布时记录）

首次发布时曾按当时流程将 0.6.0 作为预发布版；用户后来明确要求直接发布稳定版。本次完成提升后，该段仅作为历史决策记录，不代表当前发布状态。

## 稳定版提升记录

- 用户明确要求直接发布稳定版，不再使用预发布版。保留既有 `v0.6.0` 标签与 Release ID `464182948`，将其 Release 属性改为稳定版并设为 Latest，不重建标签、不重传安装包。
- 更新 tag 工作流为 `prerelease: false`、`make_latest: true`，并调整回归断言，确保后续标签直接生成稳定版；更新 README、徽章、CHANGELOG、贡献指南和提取器下载说明。
- Windows 自动安装升级、包内原生依赖、冷／热 OCR 检查和 macOS／Windows CI 已通过；真实游戏模式样本、多屏高 DPI、游戏内输入穿透、在线更新交互和 Portable 替换流程仍待对应实机／交互验收。
- GitHub API 于 2026-12-01 10:32（Asia/Shanghai）确认 `/releases/latest` 返回 `v0.6.0`，Release `prerelease=false`；三个附件仍为原文件，大小与 SHA-256 均未变化。更新说明已同步到 Release 正文。
- 主分支提交 `604e198589a9298b91dc5e2bd71db868c0254bf4` 已推送。发布说明同步 [Actions 46562251753](https://github.com/mik-myp/hex-aram-assistant/actions/runs/46562251753) 成功；桌面验证 [Actions 46562251802](https://github.com/mik-myp/hex-aram-assistant/actions/runs/46562251802) 的 Windows 与 macOS jobs 全部成功，包含 Windows 安装升级／Portable 运行时、macOS 包内验证，以及两端回归、依赖审计、生产构建和原生冒烟。

尚无真实 Windows League 环境／目标与非目标模式样本，以下仍开放：当前 LCU 正向结构兼容、真实中文卡片 OCR／快捷键、游戏内点击与穿透／置顶、死亡与选卡实际遮挡、高 DPI／多屏／Alt+Tab／重连，以及真实在线更新和便携替换脚本交互。v0.6.0 已按用户要求作为稳定版发布；后续取得实机证据用于持续验证与修复，不能将 hosted runner 合成图、模拟状态或静态审查替代。

## 实际查阅资料

- Riot 官方队列：<https://static.developer.riotgames.com/docs/lol/queues.json>
- Riot 官方 Live Client 与 LCU 支持边界：<https://developer.riotgames.com/docs/lol#game-client-api>
- 当前提取的模式目录：<https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/v1/queues.json>
- LCU schema 维护声明：<https://github.com/MingweiSamuel/lcu-schema/blob/gh-pages/README.md>
- 提取 schema（可能过期，不是当前实机证据）：<https://raw.githubusercontent.com/MingweiSamuel/lcu-schema/gh-pages/lcu/openapi.json>
- NSIS 官方静默安装参数：<https://nsis.sourceforge.io/Docs/Chapter3.html>；旧版安装器取自已发布 `v0.5.2`，本轮通过 GitHub Release API 实际核对名称、106428484 字节大小及 `sha256:b63047dd35b72f9e4c61aac9b378709696d5a98596a6c8310addbe289988a99a`，执行前再次校验。
- Electron 官方离屏绘制与隐藏页面截图：<https://www.electronjs.org/docs/latest/tutorial/offscreen-rendering>、<https://www.electronjs.org/docs/latest/api/web-contents#contentscapturepagerect-opts>。按官方源码文档实际核对；截图修复仍以真实 Windows runner 结果为准。

没有将 raw／镜像或 schema 当作第二份独立胜率数据来源；没有读取游戏内存、模拟输入或触发游戏操作。
