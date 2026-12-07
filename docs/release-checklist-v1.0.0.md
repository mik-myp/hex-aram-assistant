# HexBuddy v1.0.0 验收、发布与代码签名清单

本文件是维护者的执行表，不是已完成验收的声明。当前仓库版本仍为 `0.9.4`；Phase 3 不改版本、不改 `CHANGELOG.md`、不提交、不推送、不打标签。下列发布操作由维护者在审核后执行。规范优先级见 [AGENTS.md](../AGENTS.md) 与 [CONTRIBUTING.md](../CONTRIBUTING.md)。

## Windows 实机核销

每行须填写执行人、日期、Windows/游戏版本、应用提交 SHA、设备与截图/录像/日志证据；失败记录复现步骤与修复后复测结果。未填项保持“待核销”，不能用本地 Win32 模拟或 GitHub runner 冒烟代签。日志须脱敏。

| 核销项目 | 通过标准 | 结果 / 执行人 / 证据 |
| --- | --- | --- |
| Windows 10 / 11 x64 冷启动 | 安装版和便携版均能启动，种子/OCR/原生模块就绪，退出无残留进程 | 待核销 |
| 1080p、2K、4K | 选人 10 槽、三卡、四卡、泉水出装与窗口边界正确；无遮挡误点 | 待核销 |
| 125% / 150% 混合 DPI 多屏 | 跨屏、主屏切换、负坐标显示器与恢复窗口后贴标稳定 | 待核销 |
| 21:9 带鱼屏 | 无边框与窗口化下围绕客户区正确定位，左右卡不溢出 | 待核销 |
| 无边框 / 窗口化 / Alt+Tab | 切出自动隐藏、切回恢复；HUD 空白穿透，不抢焦点，不遮住游戏操作 | 待核销 |
| 心之钢 / 奏响乐主题四卡 | 正确识别四槽、皇冠与行动指令；刷新不自读，关闭后恢复泉水参考 | 待核销 |
| 选人备战席与开局速览 | 满 10 槽不重叠，阵容标签与 3 行速览可读，不妨碍换人 | 待核销 |
| 兜底确认与泉水小件 | 10 秒无打字确认正确关闭；重复小件、余款与拼音速搜码正确，全程手动操作游戏 | 待核销 |
| WeGame 管理员权限对等 | 游戏提权时按明确提示处理，助手与游戏权限对等；不绕过安全策略 | 待核销 |
| 战绩台筛选与本地复盘 | 两个暗色 Base UI 筛选支持键盘/标签，胜负/补丁正确，最多 200 局，心愿卡与旧记录兼容 | 待核销 |
| 战绩卡 QQ / 微信 / 画图 | 复制图片后分别粘贴，中文、图标、KDA 与装备完整，不夹带个人账号字段 | 待核销 |
| 战绩卡保存 PNG | 保存/取消、中文和空格路径、多次生成正常；PNG 尺寸、内容与剪贴板一致 | 待核销 |
| NSIS 覆盖升级 | 从上一正式版升级，路径/快捷方式正确，偏好与历史保留，卸载行为明确 | 待核销 |
| Portable 自替换在线更新 | 程序退出后替换原文件并重启，中文/空格目录正常，失败可恢复旧版 | 待核销 |
| 镜像更新与断网 | 自有源优先，篡改/大小异常被拦截并回退 GitHub；无摘要停用自动安装，断网有明确反馈 | 待核销 |
| 对局内静默与纯只读 | 选人/对局不触发后台版本或数据更新，无游戏写请求、注入、内存读取或模拟输入 | 待核销 |
| 自愿众包与隐私 | 默认关闭，开启/关闭/预览与聚合进度正确；本地战绩不自动等同于上传同意 | 待核销 |

## 两步发版与镜像发布

### 第一步：先验证功能 main

- [ ] 审查 Phase 3 差异，确认无跨层源码导入、原生 `<select>`、显式 `any` 或超长模块；保持当前 `0.9.4` 与未改的 `CHANGELOG.md`。
- [ ] 按顺序运行 `pnpm check:win`、`pnpm --dir server/cn-stats test`、`node server/cn-stats/scripts/build.mjs`、`node scripts/sync-cn-stats-item-catalog.mjs --check`，保存退出码与日志。
- [ ] 正常提交（禁止 `--no-verify`），将功能推入 `main`；等待 **Verify Windows desktop (no release)** 在 `windows-latest` 全绿，记录对应提交 SHA 与 Actions URL。
- [ ] 核对该工作流的 `pnpm check`、`pnpm audit:deps`、`pnpm build`、`pnpm test:native`、Windows x64 打包、`pnpm test:package`、`pnpm test:install` 全部通过，完成上表真实设备核销。

### 第二步：准备版本，再验证对应提交，最后打 Tag

- [ ] 将 `package.json.version` 与 `docs/badges/release.svg` 同步改为 `1.0.0` / `v1.0.0`，刷新 README 当前版本；在 `CHANGELOG.md` 写 `## [v1.0.0] - YYYY-MM-DD` 及面向玩家的中文变更，准确列出仍存在的实机限制。
- [ ] 再跑本地门禁，正常提交版本准备变更并只推 `main`；等待该**精确提交**的 Windows CI 全绿。版本或发布配置变更同样需要验证，不能沿用前一个 SHA 的绿灯。
- [ ] 核对工作区干净、`main` SHA、版本、徽章、更新说明与标签一致；维护者只在此时创建并推送 `v1.0.0`。不得把未经验证的新功能与标签一起推送。
- [ ] 等待 **Build Windows (.exe)** 的全部门禁与发布步骤通过；确认 Release 正文来自对应章节，Setup / Portable 可下载，记录最终文件摘要及发布链接。
- [ ] 如已接入签名，先完成签名和签名后的包体/安装验证，再生成摘要。当前工作流尚未接入 SignPath，也不会自动上传 `latest.json` 到自有域名；下述同步需维护者明确执行。

在与正式标签一致的可信发布目录中放入**最终可分发字节**，再生成清单：

```sh
pnpm manifest:release --dir release --version 1.0.0 --published-at <Release的ISO时间>
```

- [ ] 核对 `release/latest.json` 为 schema 1、版本/Tag 一致、两份产物的精确字节数与 SHA-256 正确，说明仅来自该版更新日志。`latest.json` 是自有协议，不能拿 electron-builder 的 `latest.yml` 替代。
- [ ] 先上传两份 EXE 至 `/srv/hexbuddy/downloads/`，核对与 GitHub Release 文件逐字节摘要一致；禁止覆盖旧版本同名 EXE。
- [ ] 将清单上传为同目录临时文件，通过同文件系统 rename 原子切换为 `latest.json`。不要先公开指向未上传文件的新清单，不要在散列之后重新签名。
- [ ] 部署 `site/index.html`、`styles.css`、`app.js`，校验 `/`、镜像清单、两份下载和 `/api/v1/stats/summary.json`；无聚合时允许摘要 404，但下载不存在文件必须是真实 404。
- [ ] 验证 EXE 成功响应长期不可变缓存、清单 60 秒、站点重新验证，错误响应不长期缓存；访问日志与外层 CDN 请求日志均关闭，不公开数据库/配额/密钥/源码目录。
- [ ] 在上一正式版安装版与便携版各完成一次真实在线更新。演练 GitHub API 失败、镜像缺失、被篡改镜像与官方回退；记录更新前后版本、摘要和录像。

## SignPath Foundation 申请与后续集成

以下依据 [Foundation 条款](https://signpath.org/terms) 和 [GitHub 可信构建集成](https://docs.signpath.io/trusted-build-systems/github) 于 2026-12-07 核对。免费开源签名需申请审核，不能保证获批或获得 SmartScreen 信誉。此次只编写指引，不申请证书、不添加秘密、不更改发布工作流。

### 申请前准备

- [ ] 确认项目持续维护、有正式版本、文档及可验证公开源码，源代码采用 OSI 许可（本仓库 MIT）；公开仓库、维护者身份和联系方式可核验。
- [ ] 单独审视分发内容的许可：内置上游统计为 **CC BY-NC 4.0**，游戏图标/资产归 Riot。MIT 代码不能覆盖这些许可；按 Foundation 对项目全部组件及专有组件的要求说明来源、许可和分发权，必要时先咨询其资格审核。不能仅凭 MIT 就认定整个发行包符合申请条件。
- [ ] 准备仓库 URL、项目介绍、下载/历史 Release、构建工作流、所有者/协作者清单、维护证明及待签 PE 文件布局与样本。说明 Electron 主程序、原生模块、NSIS 和 Portable 包含哪些第三方二进制。
- [ ] 为 GitHub 和 SignPath 启用 MFA，设置作者、审阅者与发布批准者职责；保护 `main` / 发布标签，签名密钥与 API 凭据不向 fork PR、任意分支或未知构建开放。
- [ ] 使用 GitHub 托管 runner，从受保护主干/已验证标签和锁文件构建；审核工作流、外部 Action、下载工具链与权限，做到来源可追溯。可追溯构建不等于所有签名产物可逐字节复现，应明确可验证范围。
- [ ] 准备公开的 Code signing policy、隐私说明；获批后按 Foundation 要求公布署名/链接，每次发布保留人工签名审批与审计证据。

### 获批后的标准插入位置

1. 在 SignPath 中按实际包体配置项目、artifact configuration、签名策略和可信 GitHub 构建来源；由维护者录入 organization ID、project/policy slug 与受限 API token。用受保护的 GitHub Environment 限制发布审批。
2. 在 `build-windows.yml` 的门禁之后衔接签名。先审查 Electron 的 `win.sign` / 签名钩子或等价方案，使需要签名的**应用内 PE 文件在打包前**完成签名；再构建 NSIS / Portable，并签名最终外层 EXE。只给最外层安装器签名不能证明内部 `HexBuddy.exe` 已签名，不能把签名破坏包结构的流程投入发布。
3. 每个签名阶段使用 `actions/upload-artifact` 上传待签文件，将该步骤的 `artifact-id` 作为 SignPath Action 的 `github-artifact-id`。官方当前示例使用 `signpath/github-action-submit-signing-request@v3`、`wait-for-completion: true` 与 `output-artifact-directory`；落地时固定为已审阅提交 SHA，并按获批配置核对输入名，不照抄不存在的策略或凭据。
4. 签名请求必须关联可信工作流运行与人工审批，取回签名结果后只替换预期文件，校验文件集合、Authenticode 发布者/证书链/时间戳及退出码。重新执行 `pnpm test:package`、`pnpm test:install` 和 Windows 实机验收，确保安装/自替换仍可工作。
5. 对最终签名产物重新生成 `latest.json`，确认 GitHub Release API 的 SHA-256 digest、镜像清单、EXE 和发布附件均来自同一份最终字节。签名改变文件大小和摘要，旧值全部失效；若仍发布 `latest.yml`，其 size/sha512 也必须由最终字节重建并核对。
6. 只有全部校验成功才进入现有 GitHub Release 发布位置，再人工同步镜像；签名拒绝、超时或产物校验失败必须阻断，不能把未签文件静默当作已签文件发布。

更新器继续保持 SHA-256 + 精确大小 + 安全文件名校验。自有端点可在 GitHub API 不可用时提供清单和可执行文件，是独立的发布信任来源；TLS 与同源摘要不能抵抗站点和清单同时失陷。当前代码没有增加 Authenticode 运行时验证或清单签名，未来如加入需另行评审，不能在申请签名后擅自弱化现有校验。
