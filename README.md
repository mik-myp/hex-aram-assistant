<div align="center">

<img src="./resources/icon.png" alt="HexBuddy Logo" width="96" height="96" />

# HexBuddy · 海斗军师

**面向《英雄联盟》端游海克斯大乱斗（ARAM: Mayhem）的免费开源、默认 100% 纯只读桌面助手**

选人 30 秒 · 选卡 3 秒 · 泉水 10 秒 — 实测流派隔离、海克斯与装备双向联动、敌方实时出装反制，直接贴在游戏原位，团战自动隐退不挡视野

<p>
  <a href="https://github.com/mik-myp/hex-aram-assistant/releases/latest"><img src="https://img.shields.io/github/v/release/mik-myp/hex-aram-assistant?label=Release&color=c8aa6e&style=flat-square" alt="Latest Release" /></a>
  <a href="https://github.com/mik-myp/hex-aram-assistant/releases"><img src="https://img.shields.io/github/downloads/mik-myp/hex-aram-assistant/total?label=Downloads&color=0ea5e9&style=flat-square" alt="Total Downloads" /></a>
  <a href="https://github.com/mik-myp/hex-aram-assistant/stargazers"><img src="https://img.shields.io/github/stars/mik-myp/hex-aram-assistant?label=Stars&color=eab308&style=flat-square" alt="GitHub Stars" /></a>
  <img src="https://img.shields.io/badge/Platform-Windows%2010%2F11%20x64-0078d4?style=flat-square" alt="Windows 10/11 x64" />
  <img src="https://img.shields.io/badge/Mode-Default%20100%25%20Read--Only-16a34a?style=flat-square" alt="Default 100% Read-Only" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT%20%7C%20Data%20CC%20BY--NC%204.0-64748b?style=flat-square" alt="License" /></a>
</p>

<p>
  <a href="https://hex.vectio.cc/"><strong>🌐 官网与国内高速镜像下载</strong></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/mik-myp/hex-aram-assistant/releases/latest"><strong>📦 GitHub Releases</strong></a>
  &nbsp;·&nbsp;
  <a href="https://hex.vectio.cc/#community"><strong>📊 国服众包看板</strong></a>
  &nbsp;·&nbsp;
  <a href="#qq-group"><strong>💬 QQ 交流群 (1135890962)</strong></a>
  &nbsp;·&nbsp;
  <a href="./CHANGELOG.md"><strong>📝 更新日志</strong></a>
  &nbsp;·&nbsp;
  <a href="#faq"><strong>❓ 常见问题</strong></a>
</p>

<img src="./docs/screenshots/hud-3pick.png" alt="局内三选一原位空间 HUD：相对英雄胜率差、首选与避坑连招提示" width="900" />

</div>

---

## ✨ 为什么选择 HexBuddy？

- **英雄 + 装备 + 海克斯双向动态推荐**：英雄页「流派参考」、写入游戏的「商店装备套」与局内上方 HUD 共用同一套实测与机制流派模型，严格分流派隔离防装备串味；随已选海克斯实时校准出装与首件变阵，结合敌方已购装备动态触发重伤、破盾、穿透与双抗反制。
- **三通道本地秒识，零杀软误报**：内置零第三方依赖的原生 C++/WinRT 常驻识别管道 + 260 项离线图标指纹（支持同屏已占用排除与同品质秒识，2ms 精准识别【溢流】【夜狩】等共享图标两字卡）+ 去边框 2× 白底黑字自动兜底，全程内存直传、零 PowerShell、零临时文件、零画面外传。
- **高刷满帧无扰显隐**：存活交战期间及 4 海克斯 + 满六神装后自动彻底隐藏释放帧率；支持客户端缩放倍率自适应、`100% ~ 225%` 混合多屏 DPI、`16:9` / `4:3` / `21:9` 带鱼屏与 `4K`，浮窗支持自由拖拽与位置校准。
- **跨版本免盯防自动同步**：融合 `aramhex-data`、自有国服 `.v4` 分流派与购买顺位众包（`hex.vectio.cc`）、腾讯静态库与本机客户端离线资源自愈；即使版本更新初期或海外节点不可达，仍能保持准确的英雄、装备与海克斯推荐。
- **默认 100% 纯只读，永久免费开源**：零内存读写、零 DLL 注入、零改 `game.cfg`、零键鼠模拟、零外部账号依赖；另在设置中心提供默认关闭、主进程物理硬拦截的「实验性客户端交互（L1~L3）」供玩家知情自选。代码开源、功能与服务永久免费。

> [!NOTE]
> **口径诚信说明**：三选一卡片展示的 `+X.X%` / `-X.X%` 是该英雄持有该海克斯的平滑胜率相对英雄基础胜率的差值，用于横向比较单卡表现，并非本局胜率保证；界面会同步展示样本量与低样本提示。

---

## 🎯 核心场景预览

### 1. 选人 30 秒 · 开局多卡对比、替补席贴标与可选备战交互

- **开局英雄多卡并排对比**：原生适配海克斯大乱斗常规 **2 选 1** 与概率出现的 **3 选 1** 初始选卡阶段，在客户端卡片正上方实时并排展示胜率、定位、模式平衡修正与核心海克斯推荐。
- **10 槽替补席原位贴标 + 换人收益对比**：读取本机客户端 UI 缩放倍率与窗口几何，在替补头像下方安全区直标胜率差、定位缺口与本命高亮；悬停即可预览流派倾向与「换入增益 / 换出损失」对比（含唯一前排、唯一物理/法术输出防拆守卫）。
- **左侧开局速览卡**：可拖拽/折叠一屏展示主副流派、召唤师技能、加点顺序、模式平衡修正与全队换人建议。
- **可选「实验性客户端交互（默认全关，知情开启）」**：开启后在选人右侧浮出紧凑交互 HUD，按风险明确分级：
  - **L1 备战便利**：手动/切英雄自动同步推荐召唤师技能（自动遵循 `D/F` 闪现键位）；写入分流派商店推荐装备套，完整保留玩家原有自定义方案（方案过多时自动安全降级避免触发接口上限）。
  - **L2 流程辅助**：可配置延迟的自动接受对局、自动跳过结算赞誉、结算后自动回到房间（均带取消/跳过保护）。
  - **L3 替补席交互**：支持手动 CD 内直换与一次性单目标自动抢替补席（设好目标自动盯防，抢到/超时/换人即自动结束）。

<p align="center">
  <img src="./docs/screenshots/hud-bench.png" alt="选人阶段 10 槽替补席原位贴标与可折叠开局速览卡" width="880" />
</p>

### 2. 局内选卡 3 秒 · 原位三选一、轻量双标与刷新量化

- **原位空间贴标 + 轻量双标**：透明鼠标穿透 HUD 直接在三选一卡片上方标出相对胜率差、首选/反超原因、避坑/机制冲突提醒与国服分轮强弱标签；势均力敌时自动给出「稳健首选 / 本局首选 + ✨追梦联动 / ✨高胜原卡」轻量双标，高波动随机盲盒卡自动折价，兼顾吃分与爽感；后台静默记录已选强化，零确认弹窗打扰。
- **同品阶刷新分位量化**：零点击展示当前最高卡在同品阶海克斯池中的分位排名与刷新预期收益，避免凭感觉盲刷。
- **两字卡与冒号前缀卡深度优化**：攻克【溢流】【夜狩】【神圣干预】及【升级：风暴狂涌】等共享图标/形近字场景的识别盲区；按 Tab 查战绩取消后自动恢复已识别浮层，打开软件攻略不触发误扫。

### 3. 泉水 10 秒 · 分流派多路线、控制分级与实时克制出装

- **下件核心大件高亮 + 变阵原因直给**：阵亡及复活后 7 秒泉水缓冲期自动展开顶部紧凑出装条，直接高亮下件核心大件并说明海克斯/局势触发的目标切换原因，支持点击展开抽屉查看完整路线（团战自动隐藏并重置收起，绝不半截残留）。
- **多路线自由切换 + 坚持赌局不串味**：后期各流派及手选变阵保持独立出装方案而不塌陷回默认路线，既支持玩家按预想玩法坚持赌局，也能在 1–3 件尴尬期平滑查看转阵参考。
- **3 级控制威胁 + 敌方新成装针对 + 队友光环避重**：细分可减免硬控（水银鞋）、压制控制（水银饰带并提示韧性无效）与位移/击飞局（避免硬出水银鞋）；实时监测敌方新购关键成装并点名重伤、破盾、穿透、兰顿与双抗时机；自动避开队友已出的唯一团队光环装备（黑切、鬼书、毒蛇之牙、冰心、深渊面具）；支持奥恩杰作 `7xxx` 装备中文名展示及满装 14 词条铁砧排序。

<p align="center">
  <img src="./docs/screenshots/hud-fountain.png" alt="阵亡泉水动态出装、敌方核心威胁点名克制与属性铁砧排序" width="880" />
</p>

### 4. 主窗口 · 离线海斗攻略图鉴、连招试搭模拟器与无遮挡设置引导

- **全英雄与海克斯秒查 + 交互式「连招与试搭」**：支持中文、外号、拼音首字母速搜 173 位英雄与 260 项海克斯，内置拳头官方海斗技能级平衡改动、装备顺位三口径筛选与「连招与试搭」只读模拟器（可自由预选 0~2 张海克斯实时推演出装路线与下一张高协同搭档）。
- **统一吸顶式「设置引导」**：首次启动自动进入无模糊遮罩的文档流吸顶引导，串联 6 大设置分区、16 项真实卡片，边看边调或一键跳过直接使用开箱推荐默认值。
- **统一 `shadcn/ui` 质感与轻量休眠**：全界面采用官方 `shadcn/ui`（`base-nova`）组件库与 Hextech 视觉体系；底部常驻环境自检条（客户端连接、权限对等、画面模式、识屏引擎一目了然），进局后自动销毁主窗口释放内存。

<p align="center">
  <img src="./docs/screenshots/main-guide.png" alt="HexBuddy 桌面主窗口英雄攻略图鉴与棱彩黄金白银三列海克斯榜单" width="880" />
</p>

---

## 🚀 3 步快速上手（Windows 10 / 11 x64）

1. **下载程序**：前往 [**官网国内高速镜像**](https://hex.vectio.cc/) 或 [**GitHub Releases**](https://github.com/mik-myp/hex-aram-assistant/releases/latest) 下载：
   - **安装版（推荐）** `HexBuddy-Setup-<ver>.exe`：支持自定义安装目录、桌面快捷方式与软件内自动更新（支持稳定版与预发布渠道切换）。
   - **免安装便携版** `HexBuddy-Portable-<ver>.exe`：单文件双击即用，适合放在个人目录随身携带。
2. **确认游戏画面模式**：保持英雄联盟默认的 **无边框（Borderless）** 或 **窗口化（Windowed）** 模式。
3. **启动并进入海克斯大乱斗**：打开 HexBuddy 后自动连接本机客户端，首次启动可跟着顶部「设置引导」快速了解默认项或直接跳过开玩，无需配置任何账号或 API Key。

> [!TIP]
> **画面模式提示**：传统「独占全屏」模式会屏蔽 Windows 桌面合成层，导致透明 HUD 无法显示在游戏上方；切回 **无边框** 即可正常叠加且不影响高刷帧率。

> [!IMPORTANT]
> **SmartScreen 与 SHA-256 校验**：当前 Windows 发布包尚未进行代码签名，首次运行可能出现 Windows SmartScreen「未知发布者」提示。下载后请对照官网或 GitHub Release 发布的清单核对 SHA-256，完整安全与签名说明见 [SECURITY.md](./SECURITY.md)。

### 默认快捷键

均可在主窗口「设置中心」自由修改、停用或重置：

| 快捷键 | 功能说明 |
| :--- | :--- |
| `Alt + H` | 随时显示 / 隐藏局内 HUD（团战中呼出 12 秒，鼠标悬停或展开抽屉自动续期） |
| `Alt + S` | 手动触发一次当前屏幕海克斯识别 |
| `Ctrl + K` | 主窗口内全局拼音速查英雄、海克斯、装备与设置 |

---

## 🛡️ 安全与隐私边界

<table>
  <thead>
    <tr>
      <th align="left" width="140">维度</th>
      <th align="left">HexBuddy 的硬红线</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td width="140"><strong>游戏通信</strong></td>
      <td>默认 <strong>100% 纯只读</strong>：LCU 仅执行 <code>GET</code> 查询与事件订阅；局内仅读拳头官方本地只读接口 <code>https://127.0.0.1:2999/liveclientdata/allgamedata</code>。<br />设置中心另提供默认关闭、主进程物理硬拦截的「实验性客户端交互（L1~L3）」选项，开启前需由玩家明确知情并自担风控风险</td>
    </tr>
    <tr>
      <td width="140"><strong>进程与文件</strong></td>
      <td><strong>绝不</strong>读写游戏进程内存、<strong>绝不</strong>注入 DLL、<strong>绝不</strong>修改 <code>game.cfg</code> 或游戏目录内任何文件、<strong>绝不</strong>模拟键鼠操作</td>
    </tr>
    <tr>
      <td width="140"><strong>视觉识别</strong></td>
      <td>100% 在本机内存完成，<strong>绝不</strong>上传游戏截图或原始识别文本</td>
    </tr>
    <tr>
      <td width="140"><strong>国服众包统计</strong></td>
      <td>默认开启纯匿名统计，局外上传脱敏对局数据（含分流派与技能加点）至 <a href="https://hex.vectio.cc/"><code>https://hex.vectio.cc</code></a>，<strong>彻底剥离账号、昵称、QQ、Riot ID、PUUID、Account ID、原始对局 ID、精确时间与聊天记录</strong>；<br />设置页可随时预览脱敏 JSON 并一键关闭（关闭或离线仍可只读使用聚合数据与本地种子）</td>
    </tr>
    <tr>
      <td width="140"><strong>崩溃诊断与体验统计</strong></td>
      <td>严重故障自动脱敏诊断默认开启（可在设置页随时关闭），经客户端与服务端双重脱敏（不含截图、OCR 原文、账号或明文用户名），显式崩溃实时建单、偶发异常退出按多设备阈值降噪归档；<br />匿名功能使用计数仅在对局结束或退出时上报（零局内开销、零 PII、按天加盐轮换），用于持续校准推荐与识别准确度</td>
    </tr>
    <tr>
      <td width="140"><strong>更新完整性</strong></td>
      <td>优先通过 GitHub Releases API 校验摘要，下载按「自有镜像 → GitHub 官方 → 第三方代理」回退，安装前强制校验<strong>文件名、精确字节大小与 SHA-256</strong></td>
    </tr>
  </tbody>
</table>

---

<a id="faq"></a>

## ❓ 常见问题（FAQ）

<details>
<summary><strong>Q1：使用 HexBuddy 会不会被封号？</strong></summary>

HexBuddy 默认保持 **100% 纯只读**模式：仅读取英雄联盟客户端与本机官方只读接口，绝不读写内存、不注入 DLL、不改写任何游戏配置文件、不模拟任何键鼠输入。设置中另提供默认关闭的「实验性客户端交互（非只读）」分区（L1 推荐技能/商店装、L2 自动接受/跳赞誉/回房、L3 替补席直换/单目标自动抢），并按风险明确分级，玩家可根据自身风险偏好决定是否开启。所有代码完全公开，可随时审查源码。

</details>

<details>
<summary><strong>Q2：为什么启动时需要 Windows 管理员权限？</strong></summary>

国服 WeGame 启动的英雄联盟客户端通常以管理员权限运行。受 Windows UIPI 安全机制限制，普通权限进程无法向管理员权限游戏窗口叠加原位 HUD 或完成前台快捷键兜底。HexBuddy 申请同级权限仅用于只读窗口追踪与透明 HUD 叠层，绝不修改游戏或系统文件。

</details>

<details>
<summary><strong>Q3：下载运行提示 Windows SmartScreen「未知发布者」怎么办？</strong></summary>

本项目永久免费开源，当前尚未接入商业代码签名证书，因此新版本安装包在 Windows 上可能触发 SmartScreen 提醒。请确保仅从 [官网](https://hex.vectio.cc/) 或 [GitHub Releases](https://github.com/mik-myp/hex-aram-assistant/releases/latest) 下载，并核对页面展示的 SHA-256 摘要；确认一致后点击「更多信息 → 仍要运行」即可。

</details>

<details>
<summary><strong>Q4：开启 HUD 会拖慢游戏帧率或挡住视野吗？</strong></summary>

不会。默认开启团战自动隐藏：存活对线/团战期间及 4 海克斯 + 满六神装后，透明窗口会彻底隐藏；进局后自动销毁主窗口渲染进程释放内存；识卡采用按对局里程碑节流的本地轻量检测，不持续录屏。

</details>

<details>
<summary><strong>Q5：匿名统计、崩溃诊断和体验计数会收集哪些数据？可以关闭吗？</strong></summary>

- **国服众包统计**：仅记录 10 人英雄、海克斯、装备、技能、胜负与补丁/时长等纯数值统计，不关联任何个人身份或硬件信息；在「设置 → 数据与隐私」中可随时预览最近一条脱敏 JSON 并一键关闭贡献。统计进度公开展示于 [官网看板](https://hex.vectio.cc/#community)。
- **严重故障脱敏诊断**：默认开启（可在「设置 → 诊断与更新」随时关闭），用于自动定位闪退、未捕获异常与异常退出；不含截图、原始 OCR、账号信息或本地明文用户名，手动反馈前可完整预览脱敏内容（无需 GitHub 账号）。详见 [SECURITY.md](./SECURITY.md)。
- **匿名体验计数**：仅在对局结束或应用退出时上报纯数值聚合计数（如海克斯采纳排名、OCR 通道占比与分辨率档位），零局内性能开销、零个人身份字段。

</details>

---

## 🛠️ 本地开发、运维后台与架构

本项目仅面向 **Windows x64** 交付桌面安装包与便携版：
- **桌面端（`src/`）**：`Electron + React 19 + TypeScript + Tailwind CSS v4 + Base UI (shadcn/ui) + 零依赖 C++/WinRT OCR Helper`
- **统计与诊断服务端（`server/cn-stats/`）**：零第三方运行依赖的 `Node 24 + 原生 SQLite WAL` 服务（64MB 内存预算）
- **独立运维数据后台（`admin/`）**：独立 workspace 的 `React 19 + Vite 8 + Tailwind CSS v4 + shadcn/ui + TanStack Query/Table + Recharts` 静态 SPA，由 Caddy 托管于 `/admin/`，绝不打进桌面 `.exe`
- **独立静态官网（`site/`）**：零第三方依赖静态页面

```sh
pnpm install     # 安装锁定依赖并激活 .githooks/pre-commit
pnpm dev         # 启动桌面端本地开发环境
pnpm dev:admin   # 启动 React 运维数据后台（代理 /api/v1 -> 127.0.0.1:8787）
pnpm check:win   # 提交前强制门禁：架构隔离 → 补丁规则 → Oxlint/Oxfmt → 双端+后台 TS → Win32 全量测试 → 构建
```

<details>
<summary><strong>展开更多开发、打包、运维查询、备份与 CI/CD 命令</strong></summary>

```sh
# 数据种子与离线感知回放
pnpm fetch-seed                           # 刷新国服种子、图标指纹与服务端装备目录
pnpm eval:replay                          # 离线回放脱敏选卡与 HUD 图像种子用例

# 独立服务端与运维后台
pnpm --dir server/cn-stats test
node server/cn-stats/scripts/build.mjs
node scripts/sync-cn-stats-item-catalog.mjs --check
pnpm typecheck:admin && pnpm build:admin

# 维护者 / AI 只读运维排查与异地冷备（需本机只读 Token 或部署 SSH 权限）
pnpm ops:query overview --days 14         # 查看线上总览、版本稳定性与备份健康
pnpm ops:query diagnostics --status open  # 查看待处理异常分组
pnpm ops:query detail "<groupKey>"        # 拉取完整 240 行脱敏日志
pnpm ops:query telemetry --days 14        # 查看匿名体验埋点汇总
pnpm ops:query cn-stats                   # 查看国服众包补丁统计
pnpm ops:backup                           # 拉取最新压缩热备到本地 ~/.hexbuddy-backups/ 并校验 SHA-256

# Windows 完整原生编译、打包与安装验收
pnpm build:ocr-native                     # MSVC 编译零依赖 C++/WinRT OCR Helper
pnpm audit:deps                           # 全依赖安全审计
pnpm build && pnpm test:native            # 生产构建与真实 Electron 冒烟
pnpm dist:win && pnpm test:package        # 打包 NSIS/Portable 并校验产物
pnpm manifest:release                     # 生成 release/latest.json 镜像校验清单
```

- **开发与发布规范**：[AGENTS.md](./AGENTS.md) · [CONTRIBUTING.md](./CONTRIBUTING.md)
- **跨会话工程决策与防踩坑清单**：[docs/engineering-context.md](./docs/engineering-context.md)
- **运维后台、AI 排查与备份恢复手册**：[docs/admin-ops-guide.md](./docs/admin-ops-guide.md)
- **迭代路线图与 Windows QA**：[docs/roadmap.md](./docs/roadmap.md) · [docs/windows-qa.md](./docs/windows-qa.md)
- **独立官网与统计服务部署**：[site/README.md](./site/README.md) · [server/cn-stats/README.md](./server/cn-stats/README.md)
- **Windows-only CI**：[Verify Windows desktop](.github/workflows/verify-desktop.yml) · [Build Windows (.exe)](.github/workflows/build-windows.yml) · [Deploy CN stats service](.github/workflows/deploy-cn-stats.yml) · [Sync seed data](.github/workflows/sync-seed-data.yml)

</details>

---

<a id="qq-group"></a>

## 🤝 参与贡献与反馈

欢迎任何形式的反馈、Bug 报告与 Pull Request！

- **玩家交流群（QQ）**：**`1135890962`**（扫码或搜群号加入，反馈识别/推荐问题、聊海斗套路、获取新版通知）
- **使用中遇到问题**：可直接在软件内「设置 → 诊断与更新」预览脱敏诊断并一键提交（无需 GitHub 账号），或前往 [GitHub Issues](https://github.com/mik-myp/hex-aram-assistant/issues) 反馈。
- **提交代码**：请先阅读 [CONTRIBUTING.md](./CONTRIBUTING.md) 与 [AGENTS.md](./AGENTS.md)，确保本地完整通过 `pnpm check:win`。
- **安全漏洞上报**：请遵循 [SECURITY.md](./SECURITY.md) 通过 GitHub 私密漏洞通道提交，勿公开敏感复现信息。

<p align="left">
  <img src="./docs/screenshots/qq-group-qr.png" alt="HexBuddy 海斗军师 QQ 交流群二维码（群号：1135890962）" width="200" />
</p>

如果 HexBuddy 帮你在海克斯大乱斗里少踩了坑、多爽了几把，欢迎点一个 **Star ⭐** 支持持续维护！

---

<a id="license"></a>

## 📜 开源协议与致谢

### 开源协议与版权边界
- **源代码协议**：本项目源代码基于 [MIT License](./LICENSE) 开源；HexBuddy 永久保持免费开源，官方发行、功能与服务均不收费、不商业化。
- **统计数据协议**：国服海克斯大乱斗基础统计数据源自 [czgreat/aramhex-data](https://github.com/czgreat/aramhex-data)，遵循 [**CC BY-NC 4.0（署名-非商业性使用 4.0 国际）**](https://creativecommons.org/licenses/by-nc/4.0/deed.zh-hans) 协议，仅限非商业使用；任何二次分发或衍生项目均须遵守上游数据署名与非商业条款。
- **游戏资产版权**：英雄、装备、海克斯中文描述与图标源自腾讯官方公开图鉴接口与 [CommunityDragon](https://www.communitydragon.org/)，版权归 Riot Games 所有；本项目与 Riot Games / 腾讯无任何隶属、授权或背书关系。

### 特别致谢
- **社区数据与玩家贡献**：感谢 [czgreat/aramhex-data](https://github.com/czgreat/aramhex-data) 长期维护高质量海克斯大乱斗统计数据，感谢每一位通过匿名众包为国服数据贡献样本、在 GitHub Issues 与 QQ 交流群提供实机反馈和脱敏诊断的玩家。
- **社区衍生项目启发**：感谢开源衍生项目 [OneB1ank/hex-aram-assistant-plus](https://github.com/OneB1ank/hex-aram-assistant-plus) 在局内体验上的探索与思路启发（敌方控制威胁分级、刷新分位量化、团队唯一光环避重与选人阵容维度补强等方向，经 HexBuddy 独立设计与纯只读架构重构融入 `v1.1.11`）。
- **开源基础设施**：感谢 [Electron](https://www.electronjs.org/)、[React](https://react.dev/)、[shadcn/ui](https://ui.shadcn.com/)、[Base UI](https://base-ui.com/)、[Tailwind CSS](https://tailwindcss.com/)、[Tesseract.js](https://github.com/naptha/tesseract.js)、[Koffi](https://koffi.dev/)、[pinyin-pro](https://github.com/zh-lx/pinyin-pro) 等优秀开源项目为本项目提供的底层支撑。

---

## 📈 Star History

<a href="https://www.star-history.com/#mik-myp/hex-aram-assistant&Date">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=mik-myp/hex-aram-assistant&type=Date&theme=dark" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=mik-myp/hex-aram-assistant&type=Date" />
   <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=mik-myp/hex-aram-assistant&type=Date" />
 </picture>
</a>
