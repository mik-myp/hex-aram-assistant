<div align="center">

<img src="./resources/icon.png" alt="HexBuddy Logo" width="96" height="96" />

# HexBuddy · 海斗军师

**面向《英雄联盟》端游海克斯大乱斗（ARAM: Mayhem）的免费开源、默认 100% 纯只读桌面助手**

选人 30 秒 · 选卡 3 秒 · 泉水 10 秒 — 把胜率差、下件大件与敌方克制直接贴在游戏原位，团战自动隐退不挡视野

<p>
  <a href="https://github.com/mik-myp/hex-aram-assistant/releases/latest"><img src="https://img.shields.io/github/v/release/mik-myp/hex-aram-assistant?label=Release&color=c8aa6e&style=flat-square" alt="Latest Release" /></a>
  <a href="https://github.com/mik-myp/hex-aram-assistant/releases"><img src="https://img.shields.io/github/downloads/mik-myp/hex-aram-assistant/total?label=Downloads&color=0ea5e9&style=flat-square" alt="Total Downloads" /></a>
  <a href="https://github.com/mik-myp/hex-aram-assistant/stargazers"><img src="https://img.shields.io/github/stars/mik-myp/hex-aram-assistant?label=Stars&color=eab308&style=flat-square" alt="GitHub Stars" /></a>
  <img src="https://img.shields.io/badge/Platform-Windows%2010%2F11%20x64-0078d4?style=flat-square" alt="Windows 10/11 x64" />
  <img src="https://img.shields.io/badge/Mode-100%25%20Read--Only-16a34a?style=flat-square" alt="100% Read-Only" />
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

- **原位贴标，不用切屏**：全透明鼠标穿透 HUD 直接浮在游戏对应区域，三选一卡片旁直接标出**相对英雄胜率差（`+X.X%` / `-X.X%`）**、首选/避坑标签与 16 组黄金连招，后台静默记录已选海克斯，零确认弹窗。
- **双通道本地识卡，告别杀软误报**：内置零第三方依赖的原生 C++/WinRT 识别进程 + 260 项离线图标指纹，全程内存直传、零 PowerShell、零临时文件、零画面外传。
- **高刷满帧无扰显隐**：存活交战期间及 4 海克斯 + 满六神装后自动彻底隐藏释放帧率；支持 `100% ~ 225%` 混合多屏 DPI、`16:9` / `21:9` 带鱼屏与 `4K`，浮窗支持自由拖拽并记忆位置。
- **100% 纯只读，永久免费开源**：零内存读写、零 DLL 注入、零改 `game.cfg`、零键鼠模拟、零外部账号依赖；代码开源、功能与服务永久免费。

> [!NOTE]
> **口径诚信说明**：三选一卡片展示的 `+X.X%` / `-X.X%` 是该英雄持有该海克斯的平滑胜率相对英雄基础胜率的差值，用于横向比较单卡表现，并非本局胜率保证；界面会同步展示样本量与低样本提示。

---

## 🎯 核心场景预览

### 1. 选人 30 秒 · 替补席一眼看清

- **10 槽替补席原位贴标**：在替补头像下方安全区直标胜率差、定位缺口与本命高亮；鼠标悬停替补英雄即可预览流派倾向与核心海克斯。
- **开局速览卡 + 开黑换人指令**：左侧可拖拽/折叠卡片一屏展示主副流派、召唤师技能、加点顺序、模式平衡修正与全队换人建议。

<p align="center">
  <img src="./docs/screenshots/hud-bench.png" alt="选人阶段 10 槽替补席原位贴标与可折叠开局速览卡" width="880" />
</p>

### 2. 泉水 10 秒 · 下件大件一步到位

- **下件核心大件高亮直给**：阵亡及复活后 7 秒泉水缓冲期自动展开，直接高亮下一件核心大件图标与中文名，商店双击合成无需凑小件。
- **敌方核心威胁点名克制 + 属性铁砧排序**：实时结合敌方阵容与出装点名回复/护盾/前排威胁（动态推荐重伤、破盾、穿透）；拿到「属性！」或满装时给出 14 词条铁砧首选与避坑。

<p align="center">
  <img src="./docs/screenshots/hud-fountain.png" alt="阵亡泉水动态出装、敌方核心威胁点名克制与属性铁砧排序" width="880" />
</p>

### 3. 主窗口 · 离线海斗攻略图鉴

- **全英雄与海克斯秒查**：支持中文、外号、拼音首字母速搜 173 位英雄与 260 项海克斯，支持按单张海克斯反查 Top 10 天选适配与避坑英雄。
- **轻量休眠与环境自检**：底部常驻零轮询环境就绪状态条（客户端连接、权限对等、画面模式、识屏引擎一目了然）；进局自动释放主窗口内存。

<p align="center">
  <img src="./docs/screenshots/main-guide.png" alt="HexBuddy 桌面主窗口英雄攻略图鉴与棱彩黄金白银三列海克斯榜单" width="880" />
</p>

---

## 🚀 3 步快速上手（Windows 10 / 11 x64）

1. **下载程序**：前往 [**官网国内高速镜像**](https://hex.vectio.cc/) 或 [**GitHub Releases**](https://github.com/mik-myp/hex-aram-assistant/releases/latest) 下载：
   - **安装版（推荐）** `HexBuddy-Setup-<ver>.exe`：支持自定义安装目录、桌面快捷方式与软件内自动更新。
   - **免安装便携版** `HexBuddy-Portable-<ver>.exe`：单文件双击即用，适合放在个人目录随身携带。
2. **确认游戏画面模式**：保持英雄联盟默认的 **无边框（Borderless）** 或 **窗口化（Windowed）** 模式。
3. **启动并进入海克斯大乱斗**：打开 HexBuddy 后自动连接本机客户端，选人、选卡与回泉水时 HUD 会安静浮出，无需手动配置任何账号或 API Key。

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

## 🛡️ 100% 纯只读安全与隐私边界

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
      <td>默认 <strong>100% 纯只读</strong>：LCU 仅执行 <code>GET</code> 查询与事件订阅；局内仅读拳头官方本地只读接口 <code>https://127.0.0.1:2999/liveclientdata/allgamedata</code>。<br />设置中心另提供默认关闭、主进程硬拦截的「实验性客户端交互」选项，开启前需由玩家明确知情并自担风控风险</td>
    </tr>
    <tr>
      <td width="140"><strong>进程与文件</strong></td>
      <td><strong>绝不</strong>读写游戏进程内存、<strong>绝不</strong>注入 DLL、<strong>绝不</strong>修改 <code>game.cfg</code> 等游戏文件、<strong>绝不</strong>模拟键鼠操作</td>
    </tr>
    <tr>
      <td width="140"><strong>视觉识别</strong></td>
      <td>100% 在本机完成，<strong>绝不</strong>上传游戏截图或原始识别文本</td>
    </tr>
    <tr>
      <td width="140"><strong>国服众包统计</strong></td>
      <td>默认开启纯匿名统计，局外上传脱敏对局数据至 <a href="https://hex.vectio.cc/"><code>https://hex.vectio.cc</code></a>，<strong>彻底剥离账号、昵称、QQ、Riot ID、PUUID、Account ID、原始对局 ID、精确时间与聊天记录</strong>；<br />设置页可随时预览脱敏 JSON 并一键关闭（关闭或离线仍可只读使用聚合数据与本地种子）</td>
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

HexBuddy 默认保持 **100% 纯只读**模式：仅读取英雄联盟客户端与本机官方只读接口，绝不读写内存、不注入 DLL、不改写任何游戏配置文件、不模拟任何键鼠输入。设置中另提供默认关闭的「实验性客户端交互（非只读）」分区（如推荐技能/商店出装写入、自动接受与选人替补席交互），并按风险明确分级，玩家可根据自身风险偏好决定是否开启。所有代码完全公开，可随时审查源码。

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
<summary><strong>Q5：匿名统计和诊断上报会收集哪些数据？可以关闭吗？</strong></summary>

- **国服众包统计**：仅记录 10 人英雄、海克斯、装备、技能、胜负与补丁/时长等纯数值统计，不关联任何个人身份或硬件信息；在「设置 → 数据与隐私」中可随时预览最近一条脱敏 JSON 并一键关闭贡献。统计进度公开展示于 [官网看板](https://hex.vectio.cc/#community)。
- **诊断公开反馈**：默认关闭。仅当你主动开启自动严重故障报告，或在预览脱敏内容后手动确认发送时，才会提交脱敏遥测摘要以创建公开 GitHub Issue（玩家无需 GitHub 账号）。详见 [SECURITY.md](./SECURITY.md)。

</details>

---

## 🛠️ 本地开发与架构

本项目仅面向 **Windows x64** 交付安装版与便携版。技术栈为 **Electron + React 19 + TypeScript + Tailwind CSS v4 + Base UI (`shadcn/ui`) + 零依赖 C++/WinRT OCR Helper**；独立统计服务端（`server/cn-stats/`）与独立静态官网（`site/`）零第三方运行依赖，与桌面端源码严格隔离。

```sh
pnpm install     # 安装锁定依赖并激活 .githooks/pre-commit
pnpm dev         # 启动本地开发环境
pnpm check:win   # 提交前强制门禁：架构隔离 → 补丁规则 → Oxlint/Oxfmt → TS → Win32 全量测试 → 构建
```

<details>
<summary><strong>展开更多开发、打包、服务端与 CI/CD 命令</strong></summary>

```sh
# 数据种子与离线感知回放
pnpm fetch-seed                           # 刷新国服种子、图标指纹与服务端装备目录
pnpm eval:replay                          # 离线回放脱敏选卡与 HUD 图像种子用例

# 独立国服统计服务端（零外部 npm 运行依赖）
pnpm --dir server/cn-stats test
node server/cn-stats/scripts/build.mjs
node scripts/sync-cn-stats-item-catalog.mjs --check

# Windows 完整原生编译、打包与安装验收
pnpm build:ocr-native                     # MSVC 编译零依赖 C++/WinRT OCR Helper
pnpm audit:deps                           # 全依赖（含 Electron 运行时）安全审计
pnpm build && pnpm test:native            # 生产构建与真实 Electron 冒烟
pnpm dist:win && pnpm test:package        # 打包 NSIS/Portable 并校验产物
pnpm manifest:release                     # 生成 release/latest.json 镜像校验清单
```

- **开发与发布规范**：[AGENTS.md](./AGENTS.md) · [CONTRIBUTING.md](./CONTRIBUTING.md)
- **Windows 自动化 QA 说明**：[docs/windows-qa.md](./docs/windows-qa.md)
- **独立官网与统计服务部署**：[site/README.md](./site/README.md) · [server/cn-stats/README.md](./server/cn-stats/README.md)
- **Windows-only CI**：[Verify Windows desktop](.github/workflows/verify-desktop.yml) · [Build Windows (.exe)](.github/workflows/build-windows.yml) · [Sync seed data](.github/workflows/sync-seed-data.yml)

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

- **源代码协议**：基于 [MIT License](./LICENSE) 开源；HexBuddy 永久保持免费开源，官方发行、功能与服务均不收费、不商业化。
- **统计数据署名**：国服海克斯大乱斗基础统计数据源自 [czgreat/aramhex-data](https://github.com/czgreat/aramhex-data)，遵循 [**CC BY-NC 4.0（署名-非商业性使用 4.0 国际）**](https://creativecommons.org/licenses/by-nc/4.0/deed.zh-hans) 协议，仅限非商业使用。
- **游戏资产版权**：英雄、装备、海克斯中文描述与图标源自腾讯官方公开图鉴接口与 CommunityDragon，版权归 Riot Games 所有；本项目与 Riot Games / 腾讯无任何隶属、授权或背书关系。

---

## 📈 Star History

<a href="https://www.star-history.com/#mik-myp/hex-aram-assistant&Date">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=mik-myp/hex-aram-assistant&type=Date&theme=dark" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=mik-myp/hex-aram-assistant&type=Date" />
   <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=mik-myp/hex-aram-assistant&type=Date" />
 </picture>
</a>
