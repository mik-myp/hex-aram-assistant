# 发版就绪评估与新增待修事项

日期：2026-11-30，Asia/Shanghai。审查基准：`main` 的 `e35acad622624c4ed7ef257e50273719b4a7af3c` 加当前未提交／未跟踪的第四阶段改动。

> 后续已执行修复：[BUG-019～025 修复记录](release-blocker-fixes-2026-12-01.md)。七项已完成代码修复与本地回归，正式测试增至 155 项；Windows 实测、模式准入及正式版准备仍未关闭。**下文保留修复前审查时的开放状态与失败证据，不代表最新代码仍有相同失败。**

**结论：当前不放行正式版。** 可以继续准备内部验证包，但不能将本机 macOS 通过、测试数量或依赖审计零告警等同于 Windows 游戏链路已验收。本轮发现的缺陷均为**待修复**，没有因为登记文档就将其关闭。

本轮只评估和保存诊断证据，没有修改产品源码、升级版本、提交／推送、创建标签或发布 Release。版本仍为 `0.5.2`。当日实际读取远端 latest Release，仍为 `v0.5.2`，发布时间为 2026-11-28 17:31:08（北京时间）。

## 已通过与未通过的证据

| 项目 | 本轮结果 | 能证明的范围 |
| --- | --- | --- |
| `pnpm check` | 17 个文件、123 项原有测试通过；架构与双端类型通过 | 原有自动化覆盖范围；不包含本轮 `.qa` 诊断 |
| `pnpm build` | 通过 | 生产构建可完成 |
| `pnpm audit:deps` | 官方 registry 全依赖 0 已知告警 | 公告匹配结果，不证明应用不存在缺陷 |
| `pnpm test:native` | 本机 macOS arm64 7 项通过，Windows 项跳过 | 真实 Electron 本机冒烟；不替代 Windows 游戏实测 |
| `pnpm test:package` | 本机现存 macOS arm64 包通过 | 入口与当前构建一致、包内 Koffi 可加载；不代表 Windows 脚本正确 |
| 更新器新增诊断 | **2 项失败** | 无可信摘要仍可自动安装；正文停滞无法退出 |
| HUD 新增诊断 | **2 项失败、1 项对照通过** | 手动识卡闭合和快速选卡闭合缺口；常规较慢闭合对照正常 |
| Windows asar 路径诊断 | **当前判断不通过，统一分隔符后判断通过** | 锁定的 asar 实现配合 `path.win32` 和真实现存包头；不是 Windows 原生运行 |
| 发布工作流审查 | 2 项门禁缺陷，见 BUG-022／023 | 配置与官方 shell 行为核验；没有实际触发发布 |
| Windows CI／实际游戏／安装更新 | **未完成** | 当前不能放行目标平台 |

因此准确状态是“原基础门禁通过，新增边界用例失败”，不能表述为“所有测试全部通过，可以发版”。

## 新增待修事项：BUG-019～025

沿用原 BUG-001～018，编号不替代原缺陷或其历史修复证据。下表全部开放，P1 表示发版前优先处理；其中两个 HUD 分支及部分更新／发布分支在基准代码中已经存在，不能归因于本次依赖升级。

| 编号 | 轴／优先级 | 确认的问题 | 证据与影响 | 关闭条件 |
| --- | --- | --- | --- | --- |
| BUG-019 | 更新正确性／P1 | GitHub API 拒绝后的回退资产无可信摘要，仍可下载并自动安装 | 回退构造 `size=0,digest=null`；安装校验显式传 `requireDigest=false`。模拟 API 403、固定 tag、任意非空下载内容并调用公开更新流程，安装接口实际返回 `ok:true` | 无可信摘要时阻止自动安装，退到发布页；或取得来自可信来源的固定版本摘要／签名后再允许。不得用下载后自行计算的 hash 代替可信摘要 |
| BUG-020 | 工程规范／P1 | 下载收到响应头后正文停滞，更新一直处于下载中 | `fetch()` 返回后即清除 12 秒计时器，后续 `reader.read()` 无正文空闲／总时限。假时钟推进 60 秒后任务仍 pending，不能进入镜像重试 | 为传输正文及流生命周期建立有界超时／中止与清理；补正文停滞、中断和写盘失败回归，明确失败后可重试 |
| BUG-021 | 工程规范／P1 | Windows 包验收脚本按 POSIX 路径比较，正常包也可能被判缺失 | asar 使用系统 `path.join`；Win32 语义返回 `\out\main\index.js`，脚本只接受 `/out/main/index.js`，排除 QA 的正则同样只识别 `/` | 统一 archive 条目的分隔符并覆盖 Win32 路径；让 Windows 实际包验收通过，QA 排除仍能检出泄漏 |
| BUG-022 | 工程规范／P1 | 正式发布路径没有接入新验收门禁 | tag 工作流在普通测试与打包后发布；未执行审计、原生冒烟、包验收，也不依赖独立的 `verify-desktop.yml` | 正式发布依赖同一提交、同一待发布产物的必要门禁；失败时不得执行发布步骤 |
| BUG-023 | 工程规范／P1 | Windows 发布工作流三条独立命令可能掩盖前面的失败 | 默认 PowerShell 的同一 `run` 块依次执行架构、类型、测试；缺少逐条退出检查，最后的成功退出码可能覆盖前面原生命令失败 | 拆成独立步骤，或调用已有 `pnpm check` 的短路链，或逐条检查退出码；验证前两项失败会阻止后续打包／发布 |
| BUG-024 | 需求匹配／P1 | 关闭自动识屏后，手动识别的候选无法正常自动闭合 | 自动循环因开关关闭直接返回；手动识屏只处理正命中，后来空识别也不清旧候选。诊断中仍有 3 张候选，出装持续 `blocked` | 将“自动发现新选卡”与“已展示候选的闭合处理”分开；无需额外确认／补录，旧候选能清理并恢复出装 |
| BUG-025 | 需求匹配／P1 | 快速选卡后的空帧确认被画面去重吞掉 | 识别后约 600ms 空帧只累计 1 次 miss；后续 unchanged 帧清零 miss。连续 5 次仍 `offered/blocked`；1200ms 后闭合的对照可正常恢复 | 待闭合确认时完成必要的下一次检测，保留抗噪；覆盖快速选卡、稳定空帧、噪声及刷新场景 |

代码位置：

- BUG-019：[回退资产](../../src/main/updater/updateService.ts#L104)、[安装前校验](../../src/main/updater/updateService.ts#L341)、[可选摘要分支](../../src/main/updater/updateIntegrity.ts#L13)。正常 GitHub REST 资产已有 `digest`；问题是回退／缺摘要路径，不能误称全部更新都没有校验。
- BUG-020：[连接计时器](../../src/main/updater/updateService.ts#L267)、[正文与背压等待](../../src/main/updater/updateService.ts#L291)。60 秒来自假时钟，不是线上网络耗时实测。
- BUG-021：[asar 条目比较与 QA 排除](../../scripts/verify-packaged-app.mjs#L25)。平台语义复现不代表当前 `.exe` 本身缺少入口。
- BUG-022：[正式发布工作流](../../.github/workflows/build-windows.yml#L46)、[独立非发布工作流](../../.github/workflows/verify-desktop.yml#L45)。后者尚未推送运行，不能当作已有成功记录。
- BUG-023：[多命令 run 块](../../.github/workflows/build-windows.yml#L46)。与 Node 22／24 的差异无关，不据此声称 Node 22 不受支持。
- BUG-024：[手动识屏正命中分支](../../src/main/game/visionLoop.ts#L32)、[自动开关提前返回](../../src/main/game/visionLoop.ts#L60)。
- BUG-025：[去重选项与 miss 清零](../../src/main/game/visionLoop.ts#L85)、[闭合条件](../../src/main/game/visionLoop.ts#L120)、[底层 unchanged 返回](../../src/main/ocr/augmentOcr.ts#L203)。
- HUD 影响共同通过 [shoppingAvailability](../../src/shared/augmentSelection.ts#L21) 传播：旧候选会使出装一直暂停。

## 仍须完成的接入与验收

1. **目标模式边界。** 现有 Live 快照只解析 `gameData.gameTime`，任意有效 `inGame` 都进入同一实战路径。官方区分普通 ARAM 450 与 Mayhem 2400；仅 ARAM 字符串或地图不能证明目标模式。发版前应落实已支持／未知／不支持的保守边界，未知时停止不适用的自动推荐。真实模式快照尚未取得，不能将本项称为已完成 Windows 复现。详见[原核验记录](live-evidence-and-mode-boundaries-2026-11-30.md)。
2. **Windows x64。** 先让修正后的非发布 CI 实际通过，再验证真实透明 HUD、游戏截屏／原生 OCR、快捷键录制与注销、输入穿透／置顶、选卡闭合、多屏与 125%／150%／175% DPI、全屏／无边框与 Alt+Tab、重连／换局，以及 NSIS／Portable 安装与更新。合成 OCR 图、浏览器 bridge 和 macOS 冒烟不能替代这些证据。
3. **发版准备。** `package.json`、新版本 tag、产物名与中文 `CHANGELOG.md` 段落必须一致。当前没有新版本段落；只读以 `v0.5.3` 为例调用说明提取器即报段落缺失，这个例子不代表已决定下一版本号。修复后提交待发布内容，让门禁验证同一提交；完成验收后才打正式标签。

## 可以继续迭代而不必全部挡住本次发布的事项

- 第二独立统计源、完整逐表／逐英雄血缘、诊断性能面板、攻略直达和建议行数拆分，按第四阶段继续排期；先保持来源、缺失和跨版本复用的说明诚实，不把一个源的镜像当作第二来源。
- 实战可靠已选海克斯自动来源尚未证实。当前可保留按英雄／已有装备／阵容的保守参考与候选条件路线，但不能宣称已经根据实际持有海克斯自动变阵，也不能用悬停、卡片消失或推荐首位猜测选择。
- “允许这些功能后续迭代”不意味着忽略上面的 HUD 闭合、更新校验或模式边界缺陷。

## 诊断工件与复跑

本轮探针在 `.gitignore` 排除的 `.qa/release-review/`，不在原 123 项正式回归集合中；以下路径是本机诊断工件，不保证克隆仓库后存在。修复时应将相应用例整理进正式 `tests/`，先保留失败证据再验证修复。

后续修复已将临时测试迁入正式 `tests/`，移除重复临时探针，原始 JSON 结果保留；下列命令仅记录发现时的复现方式。最新复跑使用修复记录中的正式回归与 `pnpm check`。

- `update-readiness.test.ts`：2 项失败。Windows 自动安装分支由 `process.platform` 临时替换并 mock `spawn` 验证；没有执行任何真实 `.exe`，不是 Windows 原生验收。
- `hud-readiness.test.ts` 及 `hud-readiness-results.json`：2 项失败、1 项对照通过。调用生产状态机，受控 OCR 返回值覆盖开关、时间与去重组合，不模拟真实识别准确率。
- `windows-asar-path.json`：加载锁定的 asar `Filesystem` 实现，仅替换其 `path` 为 `path.win32`，使用现存真实包头。当前比较为 false，统一分隔符后为 true。

```sh
# 这两条在当前未修代码上预期失败，不能算作绿色门禁：
pnpm exec vitest run --dir .qa/release-review .qa/release-review/update-readiness.test.ts
pnpm exec vitest run --dir .qa/release-review .qa/release-review/hud-readiness.test.ts

# 原有门禁仍须保留，并在修复后连同新增正式回归重跑：
pnpm check
pnpm build
pnpm audit:deps
pnpm test:native
# 先构建当前目标包，再执行：
pnpm test:package
git diff --check
```

推荐执行次序：先修 BUG-019／020／024／025 并补正式回归；再修 BUG-021～023，让发布门禁可执行且失败会中止；完成模式边界和 Windows 实机验收；最后收口版本与中文说明。无需为完成所有长期规划而无限延期，也不能跳过已确认的发布阻塞。

## 当日查阅的一手资料

- GitHub Release assets（包含 `digest`）：<https://docs.github.com/en/rest/releases/assets?apiVersion=2022-11-28>
- 当前线上正式 Release API：<https://api.github.com/repos/mik-myp/hex-aram-assistant/releases/latest>
- GitHub Actions shell 退出行为（PowerShell 的 `$LASTEXITCODE`）：<https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#jobsjob_idstepsshell>
- 锁定 asar 3.4.1 的 `Filesystem.listFiles()`：<https://github.com/electron/asar/blob/v3.4.1/src/filesystem.ts#L173-L190>
- Node 24 Stream 错误、背压与销毁说明：<https://nodejs.org/docs/latest-v24.x/api/stream.html>
- Riot 官方队列常量：<https://static.developer.riotgames.com/docs/lol/queues.json>

文档补充网络／平台语义，具体缺陷结论以当前本地生产代码、定点探针和明确的未验收边界为依据，不将资料阅读写成实机通过。
