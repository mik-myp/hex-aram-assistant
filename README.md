# HexBuddy（海斗军师）

<p>
  <a href="https://github.com/mik-myp/hex-aram-assistant/releases/latest"><img src="./docs/badges/release.svg" alt="Version v0.9.4" /></a>
  <img src="./docs/badges/safety.svg" alt="100% Read-Only" />
  <img src="./docs/badges/platform.svg" alt="Windows 10/11" />
  <img src="./docs/badges/license.svg" alt="统计数据 CC BY-NC 4.0；源代码 MIT" />
</p>

**面向《英雄联盟》端游海克斯大乱斗（ARAM: Mayhem）的免费开源桌面军师。** 从选人 30 秒、选卡 3 秒、泉水 10 秒，到赛后复盘，结合英雄、海克斯、已有装备与敌我阵容，给出下一步参考。

原位透明 HUD 把建议放在游戏卡面旁，空白处鼠标穿透；主窗口提供英雄、海克斯、装备词典与本地战绩。推荐在本机运行，无需外部 AI 账号。

仓库当前版本为 **`0.9.4`**，正在完成 `v1.0.0` 准备期收口，尚不代表 `v1.0.0` 已发布。Windows 实机核销、签名和正式发布步骤见 [v1.0.0 验收清单](./docs/release-checklist-v1.0.0.md)。

## 下载与开始使用

前往 [官网与国内镜像入口](https://hex.000328.xyz/) 或 [GitHub Releases 最新页](https://github.com/mik-myp/hex-aram-assistant/releases/latest)，选择 **Windows 10 / 11 x64** 产物：

- **安装版** `HexBuddy-Setup-<ver>.exe`：支持自定义安装路径与桌面快捷方式。
- **便携版** `HexBuddy-Portable-<ver>.exe`：单文件，放在自己的文件夹中双击运行。

官网静态页随本仓库提供；镜像清单未部署或暂不可用时，下载按钮回退到 GitHub Releases。用 PowerShell 的 `Get-FileHash .\文件名.exe -Algorithm SHA256` 对照官网清单核验摘要；摘要不符请停止运行。签名申请完成前可能出现 SmartScreen 未知发布者提示，代码签名也不保证免除信誉提示。

游戏画面建议设为 **无边框或窗口化**，以便透明 HUD 叠加；独占全屏可能遮住桌面窗口。首次启动按环境自检完成定位与识别设置。每版变更见 [CHANGELOG.md](./CHANGELOG.md)，应用内「助手设置 → 版本更新与环境自检」也会显示更新说明。

## 对局中的四个时刻

| 时刻 | 军师提供的参考 |
| --- | --- |
| **选人 30 秒** | 10 槽替补席原位贴标，提示英雄强度、阵容缺口与本命偏好；左侧开局 3 行速览卡帮助确定定位、加点和装备方向。 |
| **选卡 3 秒** | 三 / 四选一原位皇冠、协同与冲突提醒、简短行动指令，以及 16 组黄金连招参考。识别不完整时提供 10 秒无打字兜底确认条；未知的已选卡不会凭悬停或候选消失擅自补全。 |
| **泉水 10 秒** | 五维按槽位动态出装，先看下一件与后续一件，完整路线可展开。按多重集拆解已持有小件，保留重复数量并计算实时余款；装备旁直接显示拼音首字母速搜码，在游戏商店手动键入即搜。 |
| **赛后回味** | 海斗复盘台保留最近 200 局纯本地记录，回看海克斯组合、心愿卡实战胜率与局势对策；一键生成海克斯暗金风「天胡战绩分享卡」，复制图片或保存 PNG。 |

动态出装分别考虑**英雄适配、海克斯协同、敌方对策、队友补位、当前装备槽位**。全量海克斯目录建立 **16 维机制索引**，覆盖装备急速、技能暴击、攻速特效、灼烧、法力/生命成长、治疗护盾、双抗、吸血、属性转换与 AP/AD 成长等方向；随机奖励等无明确装备方向的卡保持中立。已有装备会影响转型成本，玩家也可以锁定路线。

“推荐分”是规则排序，不是当前对局胜率或联合胜率。界面另列观测胜率、平滑估计和低样本提示；多卡联动与重随建议属于有边界的启发式参考，不承诺抽取概率或严格数学期望。

## 界面预览

现有截图用于展示原位 HUD 和攻略词典；最新四卡布局、复盘与战绩卡以当前代码及实机核销为准。

![局内三选一原位空间 HUD](./docs/screenshots/hud-3pick.png)
![选人替补席 10 槽原位贴标](./docs/screenshots/hud-bench.png)
![主窗口攻略图鉴](./docs/screenshots/main-guide.png)

## 攻略速查与个性化

主窗口提供英雄榜单、加点、鞋子、核心套装与分品阶海克斯反查，支持中文、外号、拼音与首字母搜索；海克斯百科可查看适配英雄并收藏心愿卡。

「助手设置」可调整 HUD 缩放、透明度、信息详略、阶段提示、字号、快捷键、统计口径与装备路线偏好，也可导入/导出配置、清理本地缓存和自检识别环境。数据包保留内置离线种子，按空闲时段同步；进入选人或实时对局后暂停后台版本检查和数据热更。

| 默认快捷键 | 作用 |
| --- | --- |
| `Alt + H` | 显示 / 隐藏原位 HUD |
| `Alt + S` | 手动识别当前海克斯卡片 |
| `Ctrl + K` | 主窗口内快速查找英雄、海克斯、装备与设置 |

快捷键均可修改、停用或重置。HUD 依据 Windows 游戏客户区和显示器 DPI 定位，提供多分辨率、21:9 与真实截图叠底演练；演练不能替代混合 DPI、切屏及真实游戏输入穿透验收。

## 只读边界与隐私

- **游戏通信只读**：LCU 仅 `GET` 查询和只读事件订阅；对局状态来自官方 Live Client Data API 的 `GET https://127.0.0.1:2999/liveclientdata/allgamedata`。不自动选人、换人、接受对局、改天赋或购买装备。
- **不介入游戏进程**：不读写进程内存、不注入 DLL、不修改游戏文件、不模拟键鼠。视觉识别在本机执行，不上传画面到外部 AI。
- **识别有准入和降级**：LCU 不是 Riot 正式支持的第三方接口；模式或字段无法可靠识别时暂停相关推荐。100% 纯只读是技术约束，不代表运营方授权或零风险承诺。
- **战绩本地保存**：最近 200 局本地归档和手动分享图片，不等于同意上传对局。

国服匿名众包统计 **默认关闭，需在设置中主动开启**。默认端点为 [`https://hex.000328.xyz`](https://hex.000328.xyz/)，仅接收脱敏的模式、英雄、技能、海克斯、装备与胜负等统计字段；不上传账号、昵称、聊天、原始游戏 ID 或画面。IP 只在服务端短时内存限流，示例部署关闭访问日志。此处对自有统计服务的可选上传与只读游戏接口是不同通信边界。

[官网聚合进度](https://hex.000328.xyz/#community) 只读展示当前补丁去重对局、覆盖英雄、海克斯×装备联动和双卡组合；[摘要接口](https://hex.000328.xyz/api/v1/stats/summary.json) 每 30 分钟聚合，缓存最多 5 分钟，页面打开或手动刷新时读取。数量代表统计覆盖，不代表用户数；没有合格快照时继续使用内置种子。

更新器先从 GitHub Releases API 获取权威版本及 SHA-256；API 失败才尝试自有镜像清单，再回退 GitHub HTML。取得可信摘要后，下载顺序为自有域名镜像 → GitHub → `ghfast.top` → `gh-proxy.com`，每条通道均校验文件名、精确大小与 SHA-256，安装前再次校验；没有摘要时停用自动安装。自定义 `cnStatsEndpoint` 同时改变更新镜像信任来源，请只配置自己信任的发布者。

## 开发与验证

本项目只交付 Windows x64 安装版与便携版。建议 Node.js 24 LTS，完整兼容范围见 `package.json.engines`，pnpm 版本见 `packageManager`；客户端使用 Electron、React 19、TypeScript、Tailwind CSS v4 与基于 Base UI 的 shadcn/ui 暗金主题。`site/` 为独立静态站，统计服务仅用 Node 原生接口，三者生产源码互不导入。

```sh
pnpm install                    # 安装锁定依赖并激活提交钩子
pnpm fetch-seed                 # 刷新种子、图标指纹与服务端装备目录
pnpm dev
pnpm check:win                  # 架构 → 双端类型 → 强制 Win32 全量测试 → 生产构建
pnpm --dir server/cn-stats test
node server/cn-stats/scripts/build.mjs
node scripts/sync-cn-stats-item-catalog.mjs --check
```

Windows 构建与原生验收：

```sh
pnpm audit:deps
pnpm build
pnpm test:native
pnpm dist:win
pnpm test:package
# pnpm test:install 仅在隔离 Windows GitHub runner 执行
pnpm manifest:release           # 对最终签名的两份 EXE 生成 release/latest.json
```

贡献前必读 [AGENTS.md](./AGENTS.md) 和 [CONTRIBUTING.md](./CONTRIBUTING.md)。架构门禁强制分层、行数预算和零显式 `any`；每次提交前必须通过 `pnpm check:win`，禁止跳过提交钩子。本地 Win32 模拟测试及构建不能替代真正的 Windows 打包、安装或实机游戏验收。

[Verify Windows desktop (no release)](.github/workflows/verify-desktop.yml) 在 PR/main 与手动触发时只使用 `windows-latest`，检查架构、类型、回归、依赖审计、构建、原生模块、安装包和升级流程。[Build Windows (.exe)](.github/workflows/build-windows.yml) 在匹配应用版本的 `v*` 标签触发后执行发布门禁，使用已提交种子及 `CHANGELOG.md` 对应说明。

**两步发版**：先将功能推入 `main` 并等待 Windows CI 全绿，再准备版本、徽章和更新说明；版本准备提交同样核对 `main` CI，最后才推对应标签。不得把未经 Windows CI 验证的新功能和发布标签一起推送。具体操作与待核销项见 [发版清单](./docs/release-checklist-v1.0.0.md)。

[sync-seed-data.yml](.github/workflows/sync-seed-data.yml) 每周二、周五 03:00 UTC（北京时间 11:00）巡检种子及独立服务端装备目录；有实质变化才运行门禁，并创建或更新固定审核分支的草稿 PR，人工检查合并，不自动发布。由 `GITHUB_TOKEN` 创建的 PR 不会自动触发其他工作流，合并前需手动运行 Windows 验证。

官网复制部署见 [site/README.md](./site/README.md)，同域名 HTTPS、下载镜像、无访问日志及独立统计服务部署见 [server/cn-stats/README.md](./server/cn-stats/README.md)。

## 数据与许可

- **源代码**：[MIT License](./LICENSE)。
- **上游统计**：来自 [czgreat/aramhex-data](https://github.com/czgreat/aramhex-data)，遵循 [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/deed.zh-hans)，须署名且非商业使用；源代码 MIT 不会改变这些数据的许可。
- **游戏图鉴与图标**：腾讯公开图鉴与 CommunityDragon；游戏资产版权归 Riot Games 所有。项目与 Riot Games / 腾讯无隶属、授权或背书关系。
- **审计记录**：阶段核验材料归档在 [docs/research/](./docs/research/)，当前发布准备范围以 [v1.0.0 规格](./docs/specs/v1.0.0-dev-spec.md) 和验收清单为准。
