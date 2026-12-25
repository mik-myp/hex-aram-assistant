# HexBuddy 运维数据后台与 AI 排查指南

本文档面向维护者与后续 AI 协作会话，说明如何访问 Web 运维数据后台（`https://hex.vectio.cc/admin/`）以及如何在新对话中通过只读 CLI 快速拉取线上异常日志、匿名使用埋点与国服众包数据。

## 1. Web 数据后台（人机交互）

- **线上地址**：`https://hex.vectio.cc/admin/`（由 Caddy 静态托管 `admin/dist/`，`/api/v1/*` 反代至 `127.0.0.1:8787`）
- **本地联调**：
  ```bash
  # 终端 1：启动服务端（隔离目录）
  cd server/cn-stats
  DB_PATH=/tmp/hexbuddy-local/matches.db OUT_DIR=/tmp/hexbuddy-local/stats pnpm start

  # 终端 2：启动 React 后台（支持深/浅色主题与 HMR）
  pnpm dev:admin
  ```
- **初始凭证**：首次启动会在 `DB_PATH` 同目录以 `0600` 权限生成 `admin-initial-password.txt`（默认账号 `admin`，24 位随机密码）；在 Web 后台修改密码后自动删除该明文文件并吊销旧会话。
- **GitHub Issue 双向自动同步**：
  - **GitHub → 后台**：服务端启动后 5 秒及之后每 10 分钟（`ISSUE_SYNC_INTERVAL_MS` 可配）自动轮询已关联 `issue_url` 的 GitHub Issue 状态，将 `closed (completed)` 标为 `resolved`、`closed (not_planned)` 标为 `ignored`、`open` 同步为 `open`；也可在后台诊断中心点击「同步 GitHub 状态」（`POST /api/v1/admin/diagnostics/sync-issues`）立即触发。
  - **后台 → GitHub**：在 Web 后台更新带有关联 Issue 的诊断分组状态时，服务端会同步 `PATCH` 对应 GitHub Issue（`resolved` → `closed/completed`、`ignored` → `closed/not_planned`、`open` → `open/reopened`）；该操作为尽力同步（best-effort），GitHub 临时不可达不影响本地状态落库。

## 2. AI / CLI 只读排查通道（跨新对话免密码直接查阅）

服务端启动时会在 `DB_PATH` 同目录以 `0600` 权限生成 **严格只读** Token 文件 `admin-read-token.txt`（前缀 `hb_ro_`）：
- 仅允许访问 `GET /api/v1/admin/*` 只读统计与脱敏日志端点；
- 严禁调用任何写操作（修改密码、变更异常状态均返回 `401`/`403`）；
- 日志与埋点均已完成客户端+服务端双重脱敏，不含账号、明文路径、IP 或 OCR 原文。

### 常用排查命令

```bash
# 1. 查看系统运行总览（近 14 天趋势、版本稳定性对比、未解决异常数、内存与 DB 体积）
pnpm ops:query overview --days 14

# 2. 查看当前待处理的异常分组列表（可按版本、类别、关键字过滤）
pnpm ops:query diagnostics --status open --limit 30
pnpm ops:query diagnostics --status open --version 1.1.5

# 3. 拉取指定异常分组的完整归档样本与最多 240 行脱敏日志（含 <app>/out/... 堆栈）
pnpm ops:query detail "<groupKey>"

# 4. 查看匿名产品埋点（海克斯首推采纳率、OCR 路径占比、HUD 交互与配置画像）
pnpm ops:query telemetry --days 14

# 5. 查看国服众包数据与指定英雄的实测海克斯 / 分流派装备明细
pnpm ops:query cn-stats
pnpm ops:query cn-hero 222
```

### 凭证查找顺序

1. 命令行 `--token` 或 `--token-file`（例如本地调试 `--base http://127.0.0.1:8787 --token-file /tmp/hexbuddy-local/admin-read-token.txt`）；
2. 环境变量 `HEXBUDDY_ADMIN_READ_TOKEN`；
3. 本机缓存文件 `~/.hexbuddy-admin-read-token`（`0600`）；
4. 若本机已配置部署 SSH 密钥（`~/.ssh/mik-myp-GitHub`），自动从服务器拉取只读 Token 并缓存到 `~/.hexbuddy-admin-read-token`，后续查询直接走 HTTPS 毫秒返回。

## 3. SQLite 定时热备与一键异地冷备

- **服务端每日热备**：`/etc/cron.d/hexbuddy-cn-stats-backup` 每天 `04:15` 调用 `/opt/hexbuddy-cn-stats/backup.sh`（源码沉淀在 `server/cn-stats/scripts/backup.sh`）：
  1. 使用 `sqlite3 -cmd ".timeout 15000" ... .backup` 在线热备，安全兼容 WAL；
  2. 执行 `PRAGMA quick_check;` 校验备份完整性；
  3. `gzip -6` 压缩并写入 `.sha256` 校验文件，权限 `0600`，滚动保留 **14 天**（存放在 `/var/backups/hexbuddy-cn-stats/`）；
  4. 写入 `systemd journal`（`journalctl -t hexbuddy-backup`）并更新 `/var/lib/hexbuddy-cn-stats/backup-status.json`，在 Web 后台总览页与 `pnpm ops:query overview` 中可见最近备份时间与保留份数。
- **本机一键异地冷备**（建议每次发大版本前或按需执行）：
  ```bash
  # 拉取最新压缩备份到 ~/.hexbuddy-backups/ 并自动核验 SHA-256
  pnpm ops:backup

  # 先触发服务器立刻热备一份再拉回本机
  pnpm ops:backup --fresh
  ```
- **极端故障恢复步骤**（在服务器操作）：
  ```bash
  systemctl stop hexbuddy-cn-stats
  gzip -dc /var/backups/hexbuddy-cn-stats/matches-YYYY-MM-DD.db.gz > /var/lib/hexbuddy-cn-stats/matches.db
  rm -f /var/lib/hexbuddy-cn-stats/matches.db-wal /var/lib/hexbuddy-cn-stats/matches.db-shm
  chown hexbuddy-stats:hexbuddy-stats /var/lib/hexbuddy-cn-stats/matches.db
  chmod 600 /var/lib/hexbuddy-cn-stats/matches.db
  systemctl start hexbuddy-cn-stats
  ```

## 4. 线上服务器部署拓扑速查（仅路径与结构，不含任何凭据）

- **域名与反代**：`https://hex.vectio.cc`（Cloudflare 代理 + 服务器 `/etc/caddy/Caddyfile`）：
  - `/api/v1/*` → 反代 `127.0.0.1:8787`（`hexbuddy-cn-stats.service`，用户 `hexbuddy-stats`，`--max-old-space-size=64`）；
  - `/admin/` 与 `/admin/*` → Caddy 直接静态托管 `/srv/hexbuddy/site/admin/`（SPA `try_files {path} /index.html`，`X-Frame-Options: DENY`，HTML `no-store`，`/assets/*` `immutable`）；
  - `/` → 官网静态目录 `/srv/hexbuddy/site/`。
- **关键路径**：
  - 服务端代码：`/opt/hexbuddy-cn-stats/`（`src/`、`dist/`、`data/`、`scripts/`、`backup.sh`）
  - 数据目录：`/var/lib/hexbuddy-cn-stats/`（`matches.db`、`public/stats/`、`admin-initial-password.txt`、`admin-read-token.txt`、`backup-status.json`）
  - 备份目录：`/var/backups/hexbuddy-cn-stats/`（每日 `04:15` 由 `/etc/cron.d/hexbuddy-cn-stats-backup` 执行，保留 14 天 `.db.gz` + `.sha256`）
  - CI 部署白名单分发脚本：`/usr/local/sbin/hexbuddy-cn-stats-deploy-dispatch`（仓库源码 `scripts/hexbuddy-cn-stats-deploy-dispatch.sh`）
- **变更部署结构的先同步铁律**：若后续在 `.github/workflows/deploy-cn-stats.yml` 中增加新的归档目录或文件后缀，必须先更新服务器上的 `/usr/local/sbin/hexbuddy-cn-stats-deploy-dispatch`（以及如需新路由则更新 `/etc/caddy/Caddyfile` 并 `caddy validate && systemctl reload caddy`），再推送 `main`。
