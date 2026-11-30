# 海克斯选择确认与多流派：首阶段实现

> 后续更新：按用户最新要求，实战确认／补录流程已移除；以下记录描述当时阶段，现行行为见[第四阶段记录](zero-extra-actions-and-audit-2026-11-30.md)。
日期：2026-11-30（Asia/Shanghai）。承接[补充数据来源研究](supplementary-data-sources-2026-11-30.md)中的多流派与先选海克斯再购装要求；此前[六处 bug](bug-audit-2026-11-30.md)的记录及修复继续保留。本阶段现已随 `fdc74bd` 提交并推送至 `origin/main`，没有创建新版本标签。

本文保留首阶段交付时的行为描述；其后按用户要求移除了外部 AI 锦囊，并修复 HUD 展开与选卡避让，详见[第三阶段记录](hud-and-ai-removal-2026-11-30.md)。本地多流派、装备、组合与重随推荐继续保留。

## 已实现

### 先确认选择，再安排购装

- 明确区分 `unobserved`（本轮尚未识别／确认）、`offered`（当前候选）、`pending-confirmation`（卡片消失待确认）、`confirmed`（实际选择已确认）。术语见根目录 [GLOSSARY.md](../../GLOSSARY.md)。
- OCR 只发布候选；卡片消失不再根据悬停卡槽、首张卡、推荐第一名或停留时长猜选。原候选保留在待确认状态，可点击确认或搜索补录。
- 新增实际选择确认 IPC；确认携带候选轮次标识。刷新之后的旧确认被拒绝，失败不半更新状态。候选清空／替换不代表完成选择。
- 只有实际确认才更新已选与已解决的等级节点。进入下一节点重新等待本轮选择；新对局重置；刷新、跨局或确认前仍在执行的 OCR 不得覆盖新状态。
- 主进程在选择未完成时返回 `shopping.status=blocked`，`immediateNextItem=null`，并清除所有“现在买得起”的行动标记。HUD 显示确认入口，隐藏购物行动；AI 锦囊只返回本地条件预览，不发起外部模型的购装请求。
- 已确认但存活时属于 `planning`，可手动展开下次购物规划；只有已确认且阵亡时标为 `ready`。现有只读状态不能可靠判断开局商店可用性，未擅自假设一个固定出生购物时间窗。该门禁约束本助手的建议，不控制游戏商店。

相关模块：`src/shared/augmentSelection.ts`、`src/main/game/augmentSelection.ts`、`gameplayActions.ts`、`visionLoop.ts`、`HudAugmentConfirmation.tsx`。

### 玩法与装备方向分开表达

- 在原 AP／暴击 AD／特效 AD／坦克／辅助之外，增加技能 AD；单独表达普攻、技能循环、大招控制等玩法节奏。
- 机制规则可在首件装备前触发新路线。例如寒冰的大法师／急速类卡支持技能消耗，终极循环往复支持大招控制；不能因“大法师”的名字就认定加法强。物理转魔法、尤里卡等法强相关条件可在适合的英雄上支持 AP 路线。
- 牛头、石头人、阿木木、大虫子、大树、泰坦列为首批显式 AP 备选机制画像；此外利用英雄的 mage、marksman、damageType 等现有能力标签和少量混合输出画像扩展。不是仅给寒冰、牛头写两个专用推荐分支，也不是全英雄／全部组合均已验证。
- 已有成装约束自动转型；便宜散件不单独锁定。玩家手动锁定可覆盖自动判断，但与现有投入不符时保留成本提示。
- `analyzeMatchContext` 持有统一路线，装备、鞋子、铁砧及候选适配读取它。候选只在独立副本中推演“若选”；不改真实已选。
- 手动锁定路线会影响已有单卡统计的规则适配，而不是只有缺统计时才生效。封禁 R 的回归基本功不会被解释成大招控制路线；冲突候选不预览确定装备。
- 顶部不再把默认加点当成转型后的玩法指示；寒冰技能路线显示 W 消耗／R 控制／E 侦查，牛头 AP 路线显示技能连招与进场生存的取舍。
- 渲染端推荐包含选择阶段、连接模式和死亡状态的变化，丢弃过期的推荐响应和不同上下文的 AI 锦囊。

相关模块：`buildProfiles.ts`、`playstyleEngine.ts`、`matchContext.ts`、`tacticalEngine.ts`、`augmentScoring.ts`、`useHudSession.ts`。

### 保留已有的分流派首件语义

- 在线同步、数据切换、种子构建和英雄攻略保留 `style`、`style_holders`、`low_sample`。本地四元组兼容读取，可选第五项承载新增证据。
- SHA-256 核验上游当前发布表后，为内置包 **183 条**逐项匹配装备 ID／局数／胜场，补入标签；未改变任何原统计计数或数据版本。
- 历史缓存只有与内置包版本、模式、分段、发布序号、快照时间一致，且单行计数一致，才恢复缺失标签。不同分段或不匹配记录不借用标签。
- 按当前 AP／AD／坦克路线择一首件；旧包无标签时依据装备属性保守筛选，不能盲取首条。通用流派模板也只取一个相容的替代首件，不把 AP 与 AD 的胜出首件拼成购买序列。
- 装备属性依据 `types` 加兼容类别判断。真实种子包的 `category` 大多是 `complete_equipment`，不能仅比较 `category === 'mage'/'tank'`。
- 攻略展示各分组的替代项与低样本标识；规则生成的整套路线明确标为机制参考，不声称是这些海克斯组合的实测套装。

## 一手资料核验

1. [aramhex-data 发布指针](https://raw.githubusercontent.com/czgreat/aramhex-data/main/latest.json)：本轮读取为 `16.23`、seq `22`、`patches/16.23/normal`。
2. [该版本首件表](https://raw.githubusercontent.com/czgreat/aramhex-data/main/patches/16.23/normal/hero_augment_items.json)：本轮下载 SHA-256 为 `1346136ea56095ef848b72f8ea8d6c41a7b00cf132f1a9b46351ef6065e040ce`，与发布清单一致；标签全集为 AP、AD、坦克、不拆。仍只有命运之武器的特殊首件统计，不扩称为通用多海克斯条件表。
3. Riot Data Dragon `16.23.1` 英雄 JSON：[Ashe](https://ddragon.leagueoflegends.com/cdn/16.23.1/data/en_US/champion/Ashe.json)、[Alistar](https://ddragon.leagueoflegends.com/cdn/16.23.1/data/en_US/champion/Alistar.json)、[Malphite](https://ddragon.leagueoflegends.com/cdn/16.23.1/data/en_US/champion/Malphite.json)、[Amumu](https://ddragon.leagueoflegends.com/cdn/16.23.1/data/en_US/champion/Amumu.json)、[Chogath](https://ddragon.leagueoflegends.com/cdn/16.23.1/data/en_US/champion/Chogath.json)、[Maokai](https://ddragon.leagueoflegends.com/cdn/16.23.1/data/en_US/champion/Maokai.json)、[Nautilus](https://ddragon.leagueoflegends.com/cdn/16.23.1/data/en_US/champion/Nautilus.json)。另读取 Varus、Ezreal、Kaisa、Kayle。用途是核验基础技能功能，例如 Ashe 的 E 为侦查、R 有伤害与眩晕；不用于证明 Mayhem 胜率、当前全部数值系数或某套出装最优。

海克斯描述沿用当前包的元数据；大法师为技能冷却交互，不将其硬塞入“高法强转换组合”。装备与海克斯的模式改动、数值及长期强度仍需逐版本实测。上述规则未经过独立实战样本校准，不能作为已证实的组合增益。

## 验证与边界

- 本阶段新增 22 项回归，连同原 36 项共 **58 项，全部通过**。`pnpm check` 的架构门禁、主进程／渲染端类型检查、`pnpm build` 生产构建及 `git diff --check` 均通过。另将种子包与 Git 基线逐项比对，除 183 条记录新增的流派元数据外，原始数据与计数完全一致。
- 真实入口测试覆盖 OCR→消失待确认、实际确认动作→路线重算、刷新后拒绝旧确认、确认期间在途 OCR、新等级节点、非法输入无半更新、手动路线一致性及已购装备约束。
- 使用生产构建的 HUD 做浏览器检查：1440×900 下待确认入口、候选缺失后的搜索确认、牛头 AP／坦克切换；1280×720 下寒冰技能路线与布局。页面桥接 Electron IPC 的部分使用测试适配，路线计算和确认使用实际领域函数；为使布局检查稳定，阻断远程图片。该检查不验证图标下载、Electron 鼠标穿透或 Windows 游戏窗口。
- 待 Windows 实测：实际对局的 OCR 消失／刷新、漏卡补录、进入下一节点、真实出生商店与死亡购物、窗口失焦和并发识别。没有宣称已完成游戏内验证。

## 尚未完成的后续工作

1. **规则评分与胜率拆开**：首阶段结束时仍有混合评分和百分比表述；随后已在[第二阶段](score-evidence-implementation-2026-11-30.md)完成数值模型、HUD／重随及相关文案整改，累计 79 项测试通过。规则权重依然未获实战校准，不是预测胜率或严格重随 EV。
2. **组件级来源与时效追溯**：为每类统计保存实际版本、模式、分段、样本时间、复用／降级状态；本次元数据修复只涉及已有首件表，不等于完整血缘系统。
3. **更多英雄画像和路线质量验证**：当前通用机制规则只提供可解释候选路线，转型成本也是启发式约束，未计算出售亏损、组件合成成本或所有特殊组合。
4. **外部统计源接入**：OP.GG／Blitz 仍为对照及联系授权候选，未取得可复用的独立 Mayhem API／完整许可与口径证明，没有擅自接入或平均它们的胜率。原研究中的政策核查事项继续保留。
5. **真实组合评估**：需要额外的候选曝光、实际选择、刷新、路线与结果记录，才能评估组合推荐效果；已有单卡边际统计不能补出联合样本。
