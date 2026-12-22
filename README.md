# HexBuddy（海斗军师）

<p>
  <a href="https://github.com/mik-myp/hex-aram-assistant/releases/latest"><img src="./docs/badges/release.svg" alt="HexBuddy Releases" /></a>
  <img src="./docs/badges/safety.svg" alt="100% Read-Only" />
  <img src="./docs/badges/platform.svg" alt="Windows 10/11" />
  <img src="./docs/badges/license.svg" alt="统计数据 CC BY-NC 4.0；源代码 MIT" />
</p>

**面向《英雄联盟》端游海克斯大乱斗（ARAM: Mayhem）的免费开源、100% 纯只读桌面军师。**

围绕**选人 30 秒**、**选卡 3 秒**与**泉水 10 秒**，HexBuddy 通过全透明鼠标穿透的原位空间 HUD，把替补席换人建议与悬停预览、三/四选一相对英雄胜率差与首选/避坑指令、下件大件直给与敌方点名克制、满装属性铁砧排序直接贴在游戏原位；团战期间自动收起保帧率，主窗口提供高密度攻略图鉴、海克斯百科反查与环境就绪状态条。全程本机运行，零外部 AI 账号依赖。

> HexBuddy 聚焦原生 C++/WinRT + 图标指纹双通道识卡、海克斯机制索引、动态出装、属性铁砧排序与开黑换人指令。攻略统一参考当前版本全量统计，版本变更详见 [CHANGELOG.md](./CHANGELOG.md)。

---

## 📥 下载与开始使用（Windows 10 / 11 x64）

前往 [**官网与国内镜像入口**](https://hex.000328.xyz/) 或 [**GitHub Releases**](https://github.com/mik-myp/hex-aram-assistant/releases/latest) 下载：

- **安装版（推荐）** `HexBuddy-Setup-<ver>.exe`：支持自定义安装路径与桌面快捷方式。
- **免安装便携版** `HexBuddy-Portable-<ver>.exe`：单文件双击即用，放在个人目录即可随身携带。

> **画面模式提示**：为使透明原位 HUD 稳定叠加在游戏画面上方，请保持英雄联盟默认的 **无边框（Borderless）** 或 **窗口化（Windowed）** 模式（传统独占全屏会屏蔽桌面合成层）。
>
> **安全校验与 SmartScreen 说明**：下载后建议对照官方发布清单核验 SHA-256，并确认文件来自 GitHub Release 或你信任的镜像。摘要匹配只能确认文件与清单一致，不能证明发布者身份；首次运行仍可能出现 Windows SmartScreen 未知发布者提示。详见[代码签名政策](./SECURITY.md)与 [CHANGELOG.md](./CHANGELOG.md)。

---

## ✨ 三大黄金时刻：全链路原位护航

| 黄金时刻 | 核心能力 |
| :--- | :--- |
| **选人 30 秒**<br>*开局定基调* | • **10 槽替补席原位贴标 + 悬停预览**：在客户端顶部替补席头像下方安全距离处标注胜率差、流派定位、阵容缺口与本命高亮；悬停替补英雄即刻弹出流派与核心海克斯预览，换人更有把握<br>• **可自由拖拽并折叠的左侧开局速览卡**：一键看懂主/副流派、召唤师技能、加点顺序、当前版本已核验模式修正与三阶必追海克斯 Top 2，支持拖动并记忆位置，避免遮挡客户端<br>• **开黑一句话团队换人指令**：结合全队 AD/AP/前排结构与替补席强度，直接输出可语音报点的换人建议 |
| **选卡 3 秒**<br>*拒绝选择困难* | • **原生 C++/WinRT + 260 项图标指纹双通道识卡**：生产包内置零第三方依赖的原生 C++/WinRT Helper（内存直传 BGRA、零临时文件、**彻底告别 PowerShell 杀软告警**），配合中心加权粗筛 + 精匹配图标指纹、切屏回前台即时唤醒与按里程碑分级节流巡检，大幅降低局内空载抓屏开销<br>• **相对英雄胜率差 + 原位首选/避坑**：直接标注相对英雄基础胜率差（`+X.X%` / `-X.X%`）、首选/备选/避坑冲突（含回归基本功自动互斥大招装与大招强化）、16 组黄金连招与同阶重随参考<br>• **后台静默已选追踪（零局内弹窗）**：结合 Live API 属性差分、专属召唤师技能、免费赠装与卡片点击落点后台静默记录已选海克斯，彻底取消局内顶部已选条与人工确认弹窗 |
| **泉水 10 秒**<br>*每一分钱花在刀刃上* | • **下件大件高亮直给 + 紧凑路线**：阵亡及**复活后 7 秒泉水缓冲**期间自动展开，直接以图标和中文名高亮下一件核心大件，配合简洁后续路线，在商店双击合成一步到位；4 海克斯与满六神装齐全后自动退隐不再打扰（随时可按 `Alt + H` 呼出）<br>• **敌方核心威胁点名克制**：综合英雄路径、已选海克斯联动、队友重伤/破盾去重与敌方实时出装，直接点名敌方回复、护盾或前排威胁英雄（如“针对蒙多医生/赛恩前排，优先补穿透”）动态变阵<br>• **属性铁砧 14 词条专项排序**：结合流派、敌方硬控/双抗与暴击溢出避坑，拿到「属性！」海克斯或六神满装时主动露出铁砧首选与避选 |

> **口径诚信声明**：三选一卡片展示的 `+X.X%` / `-X.X%` 是该英雄持有该海克斯的平滑胜率相对英雄基础胜率的差值，用于横向比较单卡表现，并非本局胜率保证；界面同时展示样本量与低样本提示。

---

## 🖼️ 界面预览

### 1. 局内三选一原位贴标（相对英雄胜率差 + 首选/避坑与连招提示）
![局内三选一原位空间 HUD](./docs/screenshots/hud-3pick.png)

### 2. 选人 10 槽替补席原位贴标 + 可折叠开局速览卡
![选人替补席 10 槽原位贴标](./docs/screenshots/hud-bench.png)

### 3. 泉水动态出装（下件大件高亮直给 + 敌方威胁点名克制）
![泉水动态出装与敌方点名克制](./docs/screenshots/hud-fountain.png)

### 4. 主窗口攻略图鉴（英雄战术档案 + 流派参考 + 三阶海克斯榜单）
![主窗口静态攻略图鉴](./docs/screenshots/main-guide.png)

---

## 🎛️ 攻略词典、高刷无扰显隐与快捷键

- **主窗口攻略图鉴与海克斯百科**：173 位英雄单屏速查（中文/外号/拼音首字母秒搜）、260 项海克斯反查 Top 10 天选适配与避坑英雄，底部附零轮询**环境就绪状态条**（一眼确认客户端连接、管理员权限对等、显示模式与识屏引擎状态）。
- **高刷满帧无扰显隐节奏与自由拖拽**：默认开启团战自动隐藏 HUD，存活交战期间及 4 海克斯 + 满六神装后彻底隐藏透明窗口释放帧率；选人、选卡、阵亡及复活后 7 秒自动浮出，战斗中随时按 `Alt + H` 临时呼出 12 秒（鼠标悬停或展开抽屉自动续期），再按一次立即收起；选人速览卡与局内顶部条均支持自由拖拽并持久记忆位置。
- **全比例与混合 DPI 客户区追踪**：Win32 剥离标题栏与隐形阴影边框，支持 `100% ~ 225%` 混合多屏 DPI、`16:9` / `16:10` / `21:9` 超宽带鱼屏与 `4K`，切屏自动隐藏、切回瞬间恢复；点击主窗口右上角「位置校准」即可进入多分辨率与真实截图叠底校准。
- **轻量内存休眠**：关闭主窗口或进入对局后真销毁主窗口渲染进程，对局结束自动休眠 HUD 与 OCR Helper。

| 默认快捷键 | 功能说明（均可在设置中心修改、停用或重置） |
| :--- | :--- |
| `Alt + H` | 显示 / 隐藏局内原位空间 HUD（含 Win32 只读前台兜底，团战呼出 12 秒并支持悬停续期） |
| `Alt + S` | 手动触发一次当前屏幕海克斯识别 |
| `Ctrl + K` | 主窗口内全局拼音速查英雄、海克斯、装备与设置 |

---

## 🛡️ 100% 纯只读安全与隐私边界

- **纯只读游戏通信**：LCU 仅执行 `GET` 查询与只读事件订阅；对局状态仅读取拳头官方本地只读接口 `GET https://127.0.0.1:2999/liveclientdata/allgamedata`。**零 `POST / PUT / PATCH`**，不自动抢选、换人、改天赋或接受对局。
- **零进程侵入与零画面外传**：绝不读写游戏进程内存、绝不注入 DLL、绝不修改游戏文件、绝不模拟键鼠；视觉识别 100% 在本机完成，绝不上传游戏截图。
- **国服匿名众包统计（默认开启纯匿名统计 · 随时一键关闭）**：默认端点 [`https://hex.000328.xyz`](https://hex.000328.xyz/)，只读拉取静态聚合 JSON（支持同补丁全量融合、高分段高维补充与相邻小补丁保守过渡先验）。新安装及旧版配置升级均一次性开启纯匿名贡献，升级后手动关闭会持续保留；仅在局外上传脱敏统计，彻底剥离账号、昵称、QQ、Riot ID、PUUID、Account ID、原始对局 ID、精确时间与聊天记录，可在设置页随时预览脱敏 JSON 并一键关闭贡献（关闭贡献不会重置匿名安装标识）。关闭贡献或离线仍可只读使用静态聚合与本地种子；聚合进度公开展示于 [官网看板](https://hex.000328.xyz/#community) 与 `/api/v1/stats/summary.json`。
- **强校验国内镜像自更新**：优先从 GitHub Releases API 获取权威摘要（不可达时自动回退自有镜像清单与 GitHub HTML），下载顺序为自有域名镜像 → GitHub 官方 → 第三方镜像代理，**每条通道下载及安装前均强制执行文件名、精确字节大小与 SHA-256 三重校验**。便携版优先下载到当前文件所在目录，权限不足时回退到下载目录或临时目录；校验完成后打开新文件所在目录，关闭当前应用再手动替换。

---

## 🛠️ 本地开发、架构门禁与 CI/CD

本项目仅面向 **Windows x64** 交付安装版与便携版。技术栈为 Electron + React 19 + TypeScript + Tailwind CSS v4 + Base UI (`shadcn/ui`) + 零依赖 C++/WinRT OCR Helper；独立统计服务端（`server/cn-stats/`）与独立静态官网（`site/`）零第三方运行依赖，与桌面客户端源码严格隔离。

```sh
pnpm install                    # 安装锁定依赖并激活 .githooks/pre-commit
pnpm fetch-seed                 # 刷新国服种子、图标指纹与服务端装备目录
pnpm dev                        # 启动开发环境
pnpm check:win                  # 架构门禁 → 补丁规则 → Oxlint/Oxfmt → 双端 TS → Win32 模拟全量测试 → 生产构建
pnpm eval:replay                # 离线回放脱敏选卡与 HUD 图像种子用例
pnpm eval:replay --json         # 输出可供自动化采集的回放指标
pnpm --dir server/cn-stats test # 独立国服统计服务端测试
node server/cn-stats/scripts/build.mjs
node scripts/sync-cn-stats-item-catalog.mjs --check
```

Windows 完整打包与原生验收：

```sh
pnpm build:ocr-native           # Windows 下通过 MSVC 编译零依赖 C++/WinRT OCR Helper
pnpm audit:deps                 # 全依赖（含 Electron 运行时）安全审计
pnpm build && pnpm test:native  # 生产构建与真实 Electron 冒烟
pnpm dist:win && pnpm test:package
pnpm manifest:release           # 对最终安装包生成 release/latest.json 镜像校验清单
```

- **强制工程规范**：贡献前请阅读 [AGENTS.md](./AGENTS.md) 与 [CONTRIBUTING.md](./CONTRIBUTING.md)。每次提交自动触发 `pnpm check:win`（零显式 `any`、分层与服务隔离、`path.win32` 跨平台校验）。
- **诊断公开反馈（自动报告默认关闭）**：设置中心「诊断与更新」可独立选择自动报告严重故障，或预览脱敏诊断后单独确认发送；项目服务器使用维护者的服务器侧凭据创建公开 GitHub Issue，玩家无需 GitHub 账号。局内暂缓、失败保留队列并退避重试、闪退可下次启动补报、重复故障归并；公开正文采用应用侧 20 KiB UTF-8 预算并标记截断。导出本地诊断包不会暗中上传；关闭自动报告不撤回已公开内容。部署凭据、接口与限制见 [服务部署说明](./server/cn-stats/README.md)。
- **Windows-only CI 与两步发版**：[Verify Windows desktop (no release)](.github/workflows/verify-desktop.yml) 仅在 `windows-latest` 执行全量编译（含 C++/WinRT Helper 编译与 `--self-test`）、打包、原生校验与 NSIS/Portable 安装测试；[Build Windows (.exe)](.github/workflows/build-windows.yml) 仅在 `main` 全绿后推送 `v*` 标签触发正式发布；[sync-seed-data.yml](.github/workflows/sync-seed-data.yml) 每周定时巡检新补丁并自动提审草稿 PR。
- **Windows 稳定性验收**：以 [自动化 QA 与实机问题处理说明](./docs/windows-qa.md) 中的 Windows CI、原生冒烟和离线回放为常规验收；不要求玩家填写测试表或手工记录 FPS，自动化结果与可选的维护者实机抽测分别说明。
- **运维与官网部署**：独立官网见 [site/README.md](./site/README.md)，统计服务与同域名零日志反代部署见 [server/cn-stats/README.md](./server/cn-stats/README.md)。

---

## Windows 代码签名政策

项目正在申请接入 SignPath Foundation 开源代码签名计划（当前工作流尚未对发布包签名）：**Free code signing provided by SignPath.io, certificate by SignPath Foundation**（pending approval；正式启用后仅对 GitHub-hosted `windows-latest` 上由版本标签触发并通过发布门禁的构件执行签名，并按 Committer、Reviewer、Approver 分离职责）。当前首次运行仍可能出现 Windows SmartScreen 未知发布者提示，完整漏洞上报、签名角色与隐私政策见 [SECURITY.md](./SECURITY.md)。

---

## 📜 数据来源与开源协议

- **源代码协议**：基于 [MIT License](./LICENSE) 开源。
- **项目长期承诺**：HexBuddy 永久保持免费开源；项目官方发行、功能与服务不收费、不商业化。源代码许可证与数据许可证分别适用于各自内容。
- **统计数据署名**：国服海克斯大乱斗基础统计数据源自 [czgreat/aramhex-data](https://github.com/czgreat/aramhex-data)，遵循 [**CC BY-NC 4.0（署名-非商业性使用 4.0 国际）**](https://creativecommons.org/licenses/by-nc/4.0/deed.zh-hans) 协议。该数据及其衍生内容不得用于商业用途。
- **游戏资产版权**：英雄、装备、海克斯中文描述与图标源自腾讯官方公开图鉴接口与 CommunityDragon，版权归 Riot Games 所有。本项目与 Riot Games / 腾讯无任何隶属、授权或背书关系。
