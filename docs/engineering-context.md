# HexBuddy 工程上下文与已拍板决策（跨会话交接文档）

本文档沉淀项目演进中已确认的产品决定、架构边界与高频回归防踩坑清单，确保新会话开发者与 AI 无需重复询问或踩雷。

> **当前基线里程碑（2026-12-25）**：`v1.1.5` 正式版已发布（`tag: v1.1.5`），GitHub Issue `#9` 与 `#10` 已修复关闭，React 运维数据后台（`https://hex.vectio.cc/admin/`）、AI 只读排查通道（`pnpm ops:query`）与双层 SQLite 备份（`pnpm ops:backup`）均已上线验通。下一阶段优先观察 1~2 周真实玩家数据再做精准调优。

---

## 1. 已拍板且不再重复讨论的产品与架构决策

1. **永久免费开源**：项目发行、功能与服务端永久不收费、不商业化。
2. **匿名产品埋点**：永久默认开启，**不提供用户关闭开关**；严格零 PII、零账号信息、零局内 I/O（仅在对局结束或应用退出时上报）、服务端按天轮换加盐哈希，保留 90 天。
3. **服务端数据库选型**：继续使用 **SQLite WAL**（搭配零依赖 Node 24 进程与 64MB 堆内存上限），无需升级 PostgreSQL。
4. **诊断上报与降噪策略（Option C）**：
   - 客户端默认开启严重故障自动脱敏诊断上报（合并恢复日志上限 240 行，保留 `<app>/out/...` 堆栈定位，折叠重复 `not-foreground` 刷屏行）；
   - 服务端 30 天全量归档脱敏样本；显式崩溃（`renderer-crash` / `uncaught-exception` / `unhandled-rejection`）立即建 GitHub Issue，`unclean-exit` 静默归档直至影响 **≥ 3 台不同设备** 才自动升级建单；
   - 仅当请求带 `X-HexBuddy-Diag-Archive: 1` 头时返回仅归档回执，100% 向后兼容旧版客户端。
5. **海克斯与装备推荐业务共识**：
   - 英雄页「流派参考」、写入游戏的「商店装备套」与局内上方 HUD 推荐共用同一套实测+机制流派模型，严格分流派隔离防跨流派装备污染；
   - 局内中后期保留多路线且支持玩家按预想路线坚持赌局（如大招 CD 流、地形流等），1–3 件尴尬期可平滑转阵；
   - 海克斯打分与冲突护栏必须以 `aramhex-data` + 国服众包 `.v3` + 实测数据协同校验，避免规则一刀切误杀合理玩法（如【回归基本功】增强副技能 CD/治疗/护盾、【亮出你的剑】高数值远程收益、【纯粹主义者-术师】法系攻速减 CD 等）；
   - `ocrEngineMode` 已固化为最优 `'auto'`（GDI + 图标指纹 + WinRT 常驻管道 + 自动 Tesseract 兜底），不再作为用户可调设置暴露。
6. **UI 组件库与交互规范**：
   - 桌面端渲染层（`src/renderer/`）与运维后台（`admin/`）统一使用 **Tailwind CSS v4 + 官方 `shadcn/ui`（`base-nova` / `@base-ui/react`）**，通过官方 `shadcn` CLI 维护组件，避免重复手写原生控件；
   - `SelectContent` 保持 `alignItemWithTrigger={false}`，下拉展开不遮挡触发控件；`Toggle`/`ToggleGroup` 保持高对比古铜金选中态；
   - 桌面端新手引导采用单一无遮挡吸顶式「设置引导」，不使用全屏模糊遮罩；
   - 运维后台 `admin/` 保持与桌面端一致的 Hextech 视觉体系，同时支持深/浅双主题、固定视口单层局部滚动与官方 `Sidebar` 布局。
7. **协作与提交约束**：
   - 严禁未经用户明确确认执行 `git commit`、`git push`、`git tag`；
   - 推送代码后不轮询 GitHub Actions，等待用户反馈 CI 结果。

---

## 2. 核心架构边界与测试防踩坑清单

修改代码或新增测试前，请务必注意以下隐含契约：

- **独立服务端零依赖与语法约束（`server/cn-stats/`）**：
  - 生产环境通过 Node 24 `stripTypeScriptTypes` 编译，**严禁**使用不可擦除 TypeScript 语法（如 `enum`、`constructor(private x: number)` 参数属性）；
  - 保持零运行时依赖与 `--max-old-space-size=64` 内存预算；
  - 既有协议测试严格校验 `health.ingestFeatures = ['skillOrder', 'decisionPath']`、`diagnostic_receipts` 绝不存日志或原始 `installationId`、以及老客户端响应结构精确一致（`deepStrictEqual`）。
- **独立管理后台隔离（`admin/`）**：
  - `admin/` 为独立 pnpm workspace 包（见 `pnpm-workspace.yaml`），不放进 `src/`，**绝不打进桌面客户端 `.exe`**；
  - 构建产物 `admin/dist/` 由 CI 编译并随部署包交由 Caddy 在 `/admin/` 静态托管，不占 Node 服务端内存；
  - 通过 `admin/vite.config.ts` 的虚拟模块 `virtual:hexbuddy-catalog` 自动从 `resources/seed-data/seed-bundle.json` 读取英雄/装备/海克斯中文名。
- **桌面端模块测试隔离**：
  - 埋点采集门面放在独立模块 `src/main/telemetry/usageTelemetry.ts`（与 `perfTelemetry` 同模式），不要从 `runtimeStore` 导出给业务调用方，避免破坏 25+ 个 mock `runtimeStore` 的单元测试；
  - `diagLogger.ts` 保持 `MAX_MEM_LINES = 120`、`MAX_RETAINED_PERF_LOG_LINES = 2`（由 `tests/diagnosticLogSelection.test.ts` 与 `tests/diagnosticReportService.test.ts` 守卫）；
  - 推荐引擎热路径中的 `buildAugmentMechanicsIndex` 与 `itemConstraints` 依赖 `WeakMap` 记忆化缓存，改动相关计算时注意不要破坏缓存命中率（否则 Windows CI 单测会超时）。
- **数据同步与国服回退**：
  - `scripts/fetch-seed-data.mjs` 在海外 CI 不可达腾讯接口时，必须保留既有 `seed-bundle.json` 中的 `skillOrder` 兜底数据；
  - `src/main/data/remoteDataset.ts` 的国内跨版本兜底仅对缺失的新海克斯合成 `augmentEffects`，不得复活已下线条目。
- **服务器白名单先同步后推送铁律**：
  - 若改动涉及新增部署目录或文件类型（如 `admin/dist/` 或新的 `site/` 资源），**必须先更新服务器上的 `/usr/local/sbin/hexbuddy-cn-stats-deploy-dispatch` 与 `/etc/caddy/Caddyfile`，再推送 `main`**，否则 `deploy-cn-stats.yml` 会被远端旧白名单拦截。

---

## 3. 下一阶段观察清单（v1.1.5 正式版发布后）

待 `v1.1.5` 线上运行 1~2 周后，通过 `https://hex.vectio.cc/admin/` 或 `pnpm ops:query` 重点复盘：
1. 海克斯首推（`#1`）采纳率与异常偏低项；
2. 不同分辨率下 OCR 图标直通率与 Tesseract 兜底占比；
3. 玩家默认设置开关开启率（校准开箱默认值）；
4. 静默归档的 `unclean-exit` 与新版本隐性异常；
5. 按需评估是否补充：服务器健康告警 Webhook、自动更新下载链路指标（GitHub Issue 与后台诊断状态双向自动同步已于 `server/cn-stats/src/issueStatusSync.ts` 与管理后台上线）。
