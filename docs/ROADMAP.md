# HexBuddy（海斗军师）后续发展路线图（v0.9.5 → v1.2.0）

> 制定日期：2026-12-07  
> 当前基线：`v0.9.4`（纯只读闭环 + Win32 原位穿透 HUD + 五维动态出装引擎 + 国服众包服务端已上线）  
> 协作模式：架构设计与规范文档由架构师制定，按里程碑拆解交付给执行开发，完成后按验收清单逐项复核，严格遵守 [AGENTS.md](../AGENTS.md) 与 [CONTRIBUTING.md](../CONTRIBUTING.md) 的 Windows 强制门禁与两步发版纪律。

---

## 一、核心原则（不可动摇的产品与工程底线）

1. **100% 纯只读安全红线**：仅读取本地 LCU 只读接口、官方 Live Client Data API（`2999`）与本地视觉识别，绝不模拟输入、绝不写内存、绝不做自动抢选/换人/改符文。
2. **垂直做透海克斯大乱斗**：聚焦“选人 30 秒 / 选卡 3 秒 / 泉水 10 秒 / 赛后 2 分钟”，不做大而全的峡谷排位助手，不引入拖慢 3 秒决策的在线大模型依赖。
3. **每版独立可交付**：每一阶段严格通过 `pnpm check:win`（`check:arch` + `typecheck` + `win32` 模拟全量测试 + `build`）与 `windows-latest` CI 验证后才推进下一阶段或打正式 Tag。

---

## 二、五阶段演进总览

| 阶段 | 目标版本 | 主题 | 核心交付 | 状态 |
| :--- | :--- | :--- | :--- | :---: |
| **Phase 1** | **`v0.9.5`** | 运维自动化与推演底座增强 | 补丁自动巡检 PR 工作流、海克斯机制索引精准补齐、高分段/过渡期众包融合增强、服务端 `summary.json` 摘要接口 | ✅ 已审核通过（[`v0.9.5-dev-spec.md`](./specs/v0.9.5-dev-spec.md)） |
| **Phase 2** | **`v0.9.6`** | 赛后复盘与社交裂变 | `MatchHistoryView` 升级为单局复盘台、一键生成暗金风「海斗天胡战绩分享卡」PNG、透明可视化众包贡献反馈 | ✅ 已审核通过（[`v0.9.6-dev-spec.md`](./specs/v0.9.6-dev-spec.md)） |
| **Phase 3** | **`v1.0.0`** | 正式版交付与国内分发闭环 | 刷新 `README.md`、自有域名静态官网与优先镜像更新源、生成发布校验清单、Windows 实机验收清单与 SignPath 签名方案 | ✅ 已审核通过（[`v1.0.0-dev-spec.md`](./specs/v1.0.0-dev-spec.md)） |
| **Phase 4** | **`v1.1.0`** | 底层原生 WinRT OCR 重构 | 以零依赖 C++/WinRT 原生 Helper（`hexbuddy-ocr.exe`）替代 PowerShell 守护进程（内存直传 BGRA、冷启动 `<100ms`、零临时文件、消除杀软告警） | ✅ 已审核通过（待 Windows CI 首跑编验，[`v1.1.0-dev-spec.md`](./specs/v1.1.0-dev-spec.md)） |
| **Phase 5** | **`v1.2.0`** | 垂直深水区护城河 | 属性铁砧智能专项排序与满装自动露出、选人开黑一句话团队换人指令、Live 面板差分长尾感知增强与本地诊断统计 | ✅ 已审核通过（[`v1.2.0-dev-spec.md`](./specs/v1.2.0-dev-spec.md)） |

---

## 三、各阶段详细目标

### Phase 1：`v0.9.5` — 运维自动化与推演底座增强
- 详见开发规格书：[docs/specs/v0.9.5-dev-spec.md](./specs/v0.9.5-dev-spec.md)。
- 目标：消除每补丁人工同步成本、补齐真实有装备联动的未索引海克斯（拒绝虚假硬凑）、提升国服众包在高分段及新补丁过渡期的利用率，并为 Phase 2 的 UI 展示准备好服务端聚合统计摘要接口。

### Phase 2：`v0.9.6` — 赛后复盘与「天胡战绩卡」裂变
- 升级本地战绩本 `matchHistoryStore` 与 `MatchHistoryView`：
  - 记录更多纯只读复盘上下文（己方/敌方阵容威胁摘要、连招达成情况、个人流派标签、补丁号）；
  - 赛后单局展开展示 2~3 条精准复盘结论与心愿卡实战命中率；
  - 纯本地 Canvas 渲染海克斯暗金风「海斗天胡战绩分享卡」（PNG 复制到剪贴板 / 保存本地），供玩家发群/NGA/贴吧自然传播；
  - 在设置页与赛后界面无打扰展示服务端 `summary.json` 提供的当前补丁国服样本汇聚进度；匿名贡献默认开启纯匿名统计，提供透明告知、脱敏预览与随时一键关闭清理。

### Phase 3：`v1.0.0` — 正式版里程碑与国内分发体验
- 全面刷新 [README.md](../README.md) 与 `docs/screenshots/`（对齐 `v1.0.0` 真实功能与界面）。
- 依托 `hex.000328.xyz` 提供静态官网/国内高速直链下载页与实时国服聚合状态展示；在 `updateService.ts` 中优先接入自有镜像源并严格保留 GitHub SHA-256 核验。
- 推进开源代码签名（如 SignPath Foundation），缓解 Windows SmartScreen 拦截。
- 完成并归档 `v1.0.0` Windows 实机验收报告（多屏混缩、21:9、主题四卡、WeGame 提权、安装/便携升级）。

### Phase 4：`v1.1.0` — 原生 WinRT OCR 重构（彻底去 PowerShell）
- 用轻量原生 WinRT OCR Helper（Rust `windows-rs` 或 C++ WinRT）替代 `winrtOcrAdapter.ts` 中的 PowerShell + CLR 子进程与临时文件落盘。
- 通过 stdin/管道直接传输 BGRA 像素缓冲，实现 `<100ms` 冷启动与零 PowerShell 杀软误报，保留 `ocrEngineRouter.ts` 路由契约与 Tesseract 兜底。

### Phase 5：`v1.2.0` — 垂直护城河深化
- 属性铁砧（Stat Anvil）智能收益排序与海斗特殊活动回合专项策略。
- 选人阶段一键可读的团队开黑换人建议（结合替补席与己方阵容缺口）。
- 结合 `v1.0+` 实机反馈持续优化纯功能型海克斯的点击落点与确认体验。
