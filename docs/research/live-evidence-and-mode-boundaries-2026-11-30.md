# 实战自动证据、模式边界与数据血缘核验

核验日期：2026-11-30，Asia/Shanghai。按[第四阶段任务顺序](zero-extra-actions-and-audit-2026-11-30.md)开展，**本文记录调查结论及实施条件，不代表以下功能已开发完成**。

## 已选海克斯：未证实可靠来源

已实际读取 Riot 官方 Live Client Data API 文档及官方 `liveclientdata_sample.json`：

- 官方示例顶层为 `activePlayer`、`allPlayers`、`events`、`gameData`。示例是 `CLASSIC`／Map11，**不是 Mayhem 当前版本实战样本**。
- 文档中的 `activeplayerrunes`／`fullRunes` 描述符文，不承诺它们代表海克斯已选列表。不能因为某个 ID 看起来相似就建立对应关系。
- 本次核验未找到文档明确保证的 Mayhem 已选海克斯字段。公开文档或旧示例没写，不足以证明当前游戏运行时绝对不存在相关字段。
- 官方提供运行中本地只读 OpenAPI 地址 `GET https://127.0.0.1:2999/swagger/v3/openapi.json`。需要在真实目标版本核对 schema 和正常对局响应，再决定适配；当前 macOS 环境没有完成这一采样。
- LCU 被 Riot 明确说明并非面向第三方的正式受支持接口，不能把社区字段名当作稳定官方契约。

实施门槛：必须有可以对应到本地玩家、实际持有槽位、当前对局、版本及完整／部分状态的可靠证据。候选、消失、悬停、推荐首位、装备反推、属性变化和单个符文 ID 都不足以自行写入已选列表。

若最终只能视觉读取，限于正常游玩已经展示的持有信息，不触发游戏按键、不要求玩家额外开面板或确认；不完整时保留未知，也不声称恢复完整选择历史。下一步先取得脱敏样本和可重复 fixture，再建立先失败后通过的解析／状态切换测试。

## 模式：官方常量可以排除混淆，不能代替当前对局证据

从 Riot 官方 `queues.json` 实际核对：

| queueId | 官方描述 | 接入含义 |
| --- | --- | --- |
| 450 | 5v5 ARAM games | 常规大乱斗，不等于 Mayhem |
| 720 | ARAM Clash games | 大乱斗冠军杯，不等于 Mayhem |
| 1700／1710 | Arena | 不是本项目目标模式 |
| **2400** | **ARAM: Mayhem** | 官方队列常量中的目标模式；仍需当前对局可靠来源返回它 |

官方 `gamestats` 文档列出 `gameMode`、`gameTime`、`mapName`、`mapNumber`、`mapTerrain`，未在该示例中提供 queueId。`gameMode = ARAM`、嚎哭深渊地图或检测到 League 游戏窗口，都不能单独证明是 Mayhem。

现有 `liveWatcher.ts` 只解析 `gameData.gameTime`，`visionLoop.ts` 按 `inGame` 进入实战；目前不能宣称已经依据 queue 2400 筛选。也不能仅凭 queue 2400 判断 `normal` 与 `first-prismatic` 等活动规则、自动混用统计表。

待实施的边界：

1. 采集常规 ARAM、Mayhem 常规、Mayhem 活动、峡谷／训练／回放的当前版本只读快照；只保留白名单字段，去掉 Riot ID、昵称、令牌及账户信息。
2. 核实可用的队列来源和关联同一对局的方式，明确 LCU 缺失、响应滞后、重连、选人→实战切换时的时效规则。未知不能沿用上局确认。
3. 将连接状态与模式支持状态分开建模；不支持或未知时停止不适用的自动 OCR／推荐并给出简短边界，不诱导补录，也不把一般连通状态等同于目标模式。
4. 活动规则必须有独立可验证依据；无法确认时保留规则未知，不自动切换到某份看似最新的统计。

这里列的是有依据的待修接入风险，尚未用真实游戏快照完成复现和修复，因此不冒充新增已关闭 bug。

## 逐表数据血缘：已核对到跨版本复用

实际读取 `czgreat/aramhex-data` 的 README、AGENTS、`latest.json`，再核对固定标签 `data-v22` 下 `patches/16.23/normal/meta.json`。这是**同一统计源的版本／口径核验**，不是增加了第二个独立统计源。

- 当日 latest 为 seq 22、16.23 常规；快照截至 **2026-11-26 09:00（北京时间）**。以后执行不能把本文的当日查询结果当作永久 latest。
- `components.core.reused_from` 声明三件套总体沿用 **16.22／seq 19**；`hero_overrides[517]` 声明塞拉斯使用16.23本期全体样本。仅在文件目录或 UI 顶部标“16.23”，不足以表示每位英雄的三件套都来自16.23。
- `equipment.minimum_duration_s = 300`，装备持有和排干扰推荐有独立分母；不能直接把 `heroes.json` 的总出场数用于计算这些装备的选择率。
- `components.destiny` 声明本期 `hero_augment_items.json` 是 `destiny_style_v1` 首件参考，且 `baseline` 为不显示比较差值。不同流派下的一件参考不能拼成购买顺序或组合胜率。
- 海克斯持有统计按结算六槽去重定义，是观测相关关系；不能解释为候选出现后的因果收益。
- 许可继续为 **CC BY-NC 4.0**。镜像、raw 地址与同仓不同文件不构成多个独立数据来源。

现有 `DatasetMetadata` 只记录整包 patch／mode／band／时间，尚不能表达上述逐表、逐英雄复用。后续应先补这层血缘，再评估第二统计源；记录来源、固定版本、表级样本定义、规则、分段、时间、沿用与缺失状态，优先展示不一致和降级，不直接平均不同口径胜率。

静态官方／社区图鉴、社区对局统计与本地机制规则继续分层：新增一份机制目录并不意味着有了第二份独立胜率证据。本文没有接入新统计服务或修改现有种子数据。

## 核验资料

- Riot League Client API 支持边界：<https://developer.riotgames.com/docs/lol#league-client-api>
- Riot Live Client Data API 及本地 OpenAPI：<https://developer.riotgames.com/docs/lol#game-client-api>
- Riot 官方响应示例：<https://static.developer.riotgames.com/docs/lol/liveclientdata_sample.json>
- Riot 官方队列：<https://static.developer.riotgames.com/docs/lol/queues.json>
- Riot 官方 gameMode 常量：<https://static.developer.riotgames.com/docs/lol/gameModes.json>
- 上游统计说明：<https://github.com/czgreat/aramhex-data/blob/main/README.md>
- 上游机器读取说明：<https://github.com/czgreat/aramhex-data/blob/main/AGENTS.md>
- 上游固定元数据：<https://github.com/czgreat/aramhex-data/blob/data-v22/patches/16.23/normal/meta.json>
