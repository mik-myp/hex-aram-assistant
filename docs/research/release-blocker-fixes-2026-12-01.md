# 发版阻塞修复记录：BUG-019～025

执行始于 2026-11-30，跨日续记于 2026-12-01，Asia/Shanghai。依据：[发版就绪评估](release-readiness-2026-11-30.md)。原 BUG-001～018 及前次失败证据继续保留。

> 后续用户已授权逐项完成并发版；模式准入、BUG-026～028、`0.6.0` 准备及远端 CI 进度见[最新执行记录](release-execution-2026-12-01.md)。本文的版本与未提交描述保留为七项修复结束时的历史状态。

**当前结论：七项已完成代码修复及本地回归；仍不能直接发布正式版。** Windows 托管 CI、真实游戏／安装更新与模式准入仍未完成。不能将本文的代码修复状态理解为这些环境已经验收。

本轮没有升级应用版本、提交／推送、创建标签或发布 Release，版本仍为 `0.5.2`；没有覆盖工作区已有的第四阶段改动。

## 逐项结果

| 编号 | 修复 | 正式回归与证据 | 当前状态 |
| --- | --- | --- | --- |
| BUG-019 | 下载前与安装前都强制要求有效的已发布 SHA-256 摘要；移除安装校验的宽松参数。API 回退缺摘要时明确提示从官方发布页手动下载，不请求 `.exe` 或调用安装进程 | `updater.regression.test.ts` 模拟 API 403→HEAD 回退，断言不下载；即使注入当前进程文件路径也拒绝安装。有效摘要下载与安装分支作为对照；`spawn` 被 mock，不执行真实 `.exe` | 代码／本地回归通过；Windows 实际安装待验收 |
| BUG-020 | 提取 `updateDownload.ts`，分别限制响应头 12 秒、正文／写盘停滞 15 秒、单次下载总时限 10 分钟。用原生 `pipeline` 处理背压、读写错误、取消和句柄关闭，再清理 `.part` 并回退镜像。更新检查的 10 秒 signal 保留到 JSON 正文读取。下载防重入状态提前到文件系统等待之前 | `updater.regression.test.ts` 的原正文停滞用例通过；`updateDownload.regression.test.ts` 覆盖正常落盘、无效摘要、空包、截断、超长、hash 错误、网络中断、写盘失败取消源、持续来字节但超过总时限。另验证镜像失败清理、重新下载及并发调用不会重叠写入 | 代码／本地回归通过；真实 Windows 网络／更新待验收 |
| BUG-021 | 通过 `packaged-entries.mjs` 将 asar 条目统一为 `/` 后检查生产入口、原生文件和 QA 排除，真实包检查脚本使用同一函数 | `packagedEntries.regression.test.mjs` 6 项，覆盖两类分隔符、三类 Windows QA 泄漏和真实缺入口。另用锁定 asar 实现、`path.win32` 和真实现存包头复跑：生产入口通过，注入 QA 被拒绝。本机重新打包并运行包内 Koffi 检查通过 | 代码／本地回归通过；Windows 产物实际检查待 CI |
| BUG-022 | 正式 tag 工作流接入 `pnpm check`、全依赖审计、生产构建、真实 Electron 冒烟、Windows x64 打包与包验收，通过后才上传／发布。打包显式 `--publish never`。移除发布时刷新可变种子的步骤，使用该提交的资源 | `releaseWorkflow.regression.test.mjs` 解析真实 YAML，验证必要门禁位置、失败不得忽略、包验收在实际打包后、发布前。发布与非发布 CI 使用同一 Node 24／pnpm 锁定安装策略 | 配置／本地契约回归通过；尚未触发远端发布工作流 |
| BUG-023 | 将 PowerShell run 块中的三条独立检查改为已有 `pnpm check` 短路链，前一项非零即失败，不再由最后测试的成功掩盖。新增发版标签与 manifest 版本一致性检查，CHANGELOG 仍严格提取 | `releaseWorkflow.regression.test.mjs` 校验短路命令和版本守卫；不匹配、空值、预发布或异常 tag 会失败，不会为了发版自动改版本。tag 通过环境变量传入命令，不直接拼接进 shell | 配置／本地契约回归通过；Windows 工作流执行待验收 |
| BUG-024 | 将“自动发现新候选”开关与“已展示候选的闭合监测”分开。关闭自动发现后，手动识别出的卡片仍自动监测消失；手动正命中时失效旧自动画面签名，防止先前空帧吞掉第一次闭合检测；清理后不再开始下一轮自动发现 | `liveSession.regression.test.ts` 验证关闭开关后无额外点击即可恢复出装，清理后不再发现新卡；`ocrOfferClosure.regression.test.ts` 保留真实签名／缓存／状态机，在自动发现开／关时验证“旧空帧→手动识卡→回到相同空帧”，持有列表始终为空 | 代码／本地回归通过；真实选卡待验收 |
| BUG-025 | 已有一次空帧、尚待闭合确认时禁用画面去重，unchanged 不清零 miss；移除 900ms 后单次空识别立即闭合的捷径，始终要求两次检测，以保留抗噪。删除已不需要的 offer 显示时间状态 | `liveSession.regression.test.ts`：快速闭合＋稳定空帧正常恢复；自动发现开／关 × 600ms／1000ms 单帧噪声均保留候选。原刷新、闭合不猜已选与会话隔离用例继续通过。真实闭合多等待一次约 450ms 轮询，不要求玩家确认 | 代码／本地回归通过；真实游戏图像待验收 |

界面说明同时将“SHA-256 官方签名”更正为“完整性校验”，说明缺少可信摘要时需手动下载。摘要校验不等于 Authenticode 代码签名；没有宣称已给可执行文件签名。

## 先失败再通过

1. 将前次 `.qa` 诊断转为正式测试后，先运行：

   ```sh
   pnpm exec vitest run tests/updater.regression.test.ts tests/liveSession.regression.test.ts --reporter=dot
   ```

   未修代码上 **4 项失败、25 项对照通过**：无摘要仍下载成功、正文停滞不退出、关闭自动识屏后候选残留、快速选卡闭合失败。

2. 提取包条目校验但尚未修路径、尚未改工作流时运行：

   ```sh
   pnpm exec vitest run tests/packagedEntries.regression.test.mjs tests/releaseWorkflow.regression.test.mjs --reporter=dot
   ```

   **6 项失败、2 项对照通过**，确认 Windows 入口与 QA 路径问题、发布必要门禁和短路链缺失，而非仅检查新代码能否执行。

3. 修复后原四项失败用例全部通过。流式下载改用 `pipeline` 后，测试等待真实文件句柄关闭，再断言传输结束；网络假时钟与真实 fs I/O 分开，不将等待磁盘关闭误报为网络超时失效。

4. 最后需求复核发现手动识卡前旧空缓存、900ms 后单帧噪声两种组合尚未覆盖，先纳入正式测试：`liveSession.regression.test.ts` 与 `ocrOfferClosure.regression.test.ts` **4 项失败、24 项对照通过**。继续补上手动失效缓存和始终两次确认后，**28 项全部通过**。原始缺陷编号继续使用 BUG-024／025，没有将尚不完整的第一次修复当作最终关闭。

## 本轮已完成验证

- `pnpm check`：**21 个文件、155 项正式测试通过**，相对上一轮增加 32 项；架构与 Node／Web 类型检查通过。当前 10 个建议行数预警，未超过 450 行硬上限、无显式 any。更新服务从超过建议值缩至约 337 行，传输生命周期独立模块约 76 行。
- `pnpm build`：生产 main／preload／renderer 构建通过。
- `pnpm audit:deps`：官方 npm registry 全依赖 **0 已知告警**，不作为未知漏洞证明。
- `pnpm test:native`：本机真实 Electron **7 项通过**；Windows geometry／OCR 明确跳过，没有以合成图或 macOS 替代 Windows 游戏验收。
- `pnpm pack:mac` 及 `pnpm test:package`：实际重新构建 macOS arm64 `.app`，检查生产入口、种子、QA 排除和包内 Koffi 加载通过。未公证、未发布安装器。
- Win32 语义包头复查：`.qa/release-review/windows-asar-path-fixed.json`，`productionAccepted=true`、`rejectsQa=true`；这是跨平台路径验证，不是 Windows 原生运行。
- `git diff --check`：通过。

本轮测试使用受控 HTTP／OCR 结果和本地文件系统；没有运行真实安装进程、修改游戏、读取进程内存或模拟键鼠。临时诊断原始结果保存在忽略提交的 `.qa/`，持续门禁使用正式 `tests/`，不再依赖临时探针。

## 尚未关闭的正式版条件

1. **模式准入仍需实施与实战样本。** 已再次核对 Riot 官方队列区分普通 ARAM 和 Mayhem，但当前没有可核对的 Windows 本地响应，尚不能证明所取队列属于当前对局及活动规则。本轮没有硬接一个未验证的社区字段，也没有新增手动模式确认或选卡补录。原[模式核验与实施条件](live-evidence-and-mode-boundaries-2026-11-30.md)继续开放；不能宣称当前所有模式均可使用本项目建议。
2. **远端 Windows CI 尚未运行。** 本地契约测试通过不等于 GitHub runner 已完成安装、透明窗口、原生 OCR 和 Windows 包加载；工作流需要提交后实际运行。当前未提交／推送。
3. **Windows 游戏与安装更新。** 仍需全局键、HUD 点击与穿透／置顶、真实 OCR、快速选卡、关闭自动识屏、多屏负坐标与 125%／150%／175% DPI、Alt+Tab／重连、NSIS 和 Portable 升级等实际验收。
4. **发版版本与中文说明。** 在上述条件满足后，确定新版本并同步 manifest／tag／CHANGELOG／产物名；本轮只增加一致性守卫，没有自行改为下一版本。

完整第二统计源、逐表数据血缘、性能诊断等继续按第四阶段排期，不将长期规划混作本轮七项缺陷修复；也不将本轮七项修复混作全部发版条件已经满足。

## 本轮核对的一手资料

实际读取官方资料补充网络与平台语义，未新增技术栈或变更依赖版本：

- Node 24 Streams／pipeline：<https://nodejs.org/docs/latest-v24.x/api/stream.html>
- GitHub Release assets 与 digest：<https://docs.github.com/en/rest/releases/assets>
- GitHub Actions shell／PowerShell 退出行为：<https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax>
- Release action v2 输入定义（含缺失产物时失败）：<https://github.com/softprops/action-gh-release/blob/v2/action.yml>
- Riot 官方队列常量：<https://static.developer.riotgames.com/docs/lol/queues.json>

代码与测试是具体修复依据，官方资料不能替代目标平台实测。
