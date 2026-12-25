# HexBuddy 国服匿名众包统计服务

此目录可以单独复制到服务器。运行、构建和测试只需要 Node.js 24.15+（Docker 固定 24.23.0）；Node 26 LTS 也兼容。服务没有外部 npm 运行依赖，不需要 Electron 或仓库根目录。SQLite 使用 Node 原生 `node:sqlite`，目前在 Node 24 官方文档中属于候选稳定 API；升级 Node 时需重跑本目录测试。

2026-12-02 已核对 Caddy 官方最新稳定发布为 2.11.9，Compose 固定该版本。服务端采用 Node 24 原生接口并同时验证 Node 26，后续升级运行时无需替换数据库驱动或引入本地编译扩展。

## Linux 服务器部署（Docker + Caddy，推荐）

1. 准备已解析到目标服务器的域名（如海外 Linux VPS 无需备案，将 A 记录指向服务器公网 IP 即可）。防火墙仅开放 `22`、`80`、`443`，不对外开放 `8787`。
2. 将本目录复制到 `/opt/hexbuddy-cn-stats`，安装 Docker Engine 与 Compose 插件。另将仓库 `site/` 中的三个运行文件及 `screenshots/` 目录（含三个实体 PNG）完整复制到 `/srv/hexbuddy/site`，创建 `/srv/hexbuddy/downloads` 存放发布产物。服务本身依旧独立运行，不需要客户端源码。
3. 首次启动前，先按下方「自动创建公开 GitHub Issues」一节创建权限受限的 secret 文件；暂不启用诊断也必须准备空文件，否则 Compose 无法挂载。然后执行：

```sh
cd /opt/hexbuddy-cn-stats
cp Caddyfile.example Caddyfile
# 示例使用 hex.vectio.cc；自行部署时替换为自己的域名
docker compose up -d --build
curl --fail https://实际域名/api/v1/health
```

Compose 不将 8787 发布到宿主机。API 只在私有 Docker 网络内监听 `0.0.0.0`，Caddy 负责 HTTPS 并覆盖 `X-Real-IP`，应用进行精确的每 IP 限流。Caddy 不开启访问日志，并丢弃默认运行日志，避免反代异常时将 IP 或安装标识写入错误日志。通过应用健康接口和容器状态监控服务，不要在应用外再启用会收集这些信息的访问日志。每日配额在 SQLite 中按 UTC 日期限制为 40 局/安装标识，重复对局不消耗该配额，但仍消耗 IP 请求额度。

### 严重故障诊断归档与自动创建 GitHub Issues（Option C 分级降噪）

诊断上报路由为 `POST /api/v1/diagnostics/issues`，与匿名对局贡献拥有独立的用途说明、限流及数据库表。请求体硬限 128 KiB，服务端二次脱敏并保留 `<app>/out/...` 应用内堆栈定位：
- **30 天全量脱敏归档**：所有样本（每组最多保留最新 25 条样本，每条最多 240 行脱敏日志，仅以隔离哈希统计去重设备数，绝不存原始安装 UUID、账号、截图或 OCR 原文）均写入服务端 SQLite 归档，供运维后台 `/admin/` 与只读 CLI `pnpm ops:query` 排查；
- **Option C 分级建单**：显式崩溃（`renderer-crash`、`uncaught-exception`、`unhandled-rejection`）与用户手动反馈立即按 20 KiB UTF-8 预算创建或归并至公开 GitHub Issue；可恢复的 `unclean-exit` 在携带 `X-HexBuddy-Diag-Archive: 1` 请求头的新客户端上先静默归档，直至同一故障分组影响 **≥ 3 台不同设备**（`UNCLEAN_EXIT_ISSUE_THRESHOLD`，默认 `3`）再自动升级创建公开 Issue；不带该头的旧版客户端保持完全向后兼容。
- **匿名产品埋点**：`POST /api/v1/telemetry/events` 接收零 PII、零局内开销的聚合功能使用计数，服务端按 UTC 日期轮换加盐哈希，滚动保留 90 天。
- **运维数据后台与只读 Token**：`/api/v1/admin/*` 提供管理员 Cookie 会话鉴权（首次启动自动在 `DB_PATH` 同目录以 `0600` 生成 24 位初始密码 `admin-initial-password.txt`，改密后自动销毁）与严格只读 Bearer Token（`admin-read-token.txt`，仅允许 `GET` 端点，拒绝所有写操作）。详细运维指南见 [`docs/admin-ops-guide.md`](../../docs/admin-ops-guide.md)。

不得在桌面程序或工作流中配置维护者令牌。Docker Compose 将凭据作为只授予统计容器的 secret 文件挂载到 `/run/secrets/diagnostics_github_token`，服务从私有文件读取，不进入进程环境、镜像或部署归档。Compose 的 file secret 是只读宿主机文件 bind mount；Docker Compose 对 file source 不实现 UID/GID/mode 重映射，这不是 Docker Swarm 加密 secret。容器进程以 `node` 用户（UID 1000）运行，并加入专用附加组 GID `10001`，不改变其主组 GID `1000`。常见 rootful Linux Docker 主机上，此 secret 目录设为 `root:10001`、`0710`，文件设为 `root:10001`、`0640`：仅 root 与专用容器组可穿越目录/读取文件，避免把令牌授予应用主组、`docker` 组或所有本机普通用户。只有该 Compose 容器获授权访问令牌；共享内核 file secret 仍不是 Docker Swarm 加密 secret。若使用 rootless Docker 或 user namespace，按容器 GID `10001` 映射到的宿主机 GID 设置属组。首次部署时，以 root 创建权限受限的文件和目录：

```sh
if getent group 10001 >/dev/null; then echo 'Choose an unused host GID and update Dockerfile plus group_add'; exit 1; fi
sudo install -d -o root -g 10001 -m 710 /opt/hexbuddy-cn-stats/secrets
sudo install -o root -g 10001 -m 640 /dev/null /opt/hexbuddy-cn-stats/secrets/diagnostics_github_token
sudoedit /opt/hexbuddy-cn-stats/secrets/diagnostics_github_token
cd /opt/hexbuddy-cn-stats
docker compose up -d --force-recreate cn-stats
```

GitHub fine-grained token 只授予目标仓库 mik-myp/hex-aram-assistant 的 Issues: write 权限；不授予 Contents: write。Token 不回显、不入库、不输出应用日志。轮换令牌时，不要重跑上述会清空文件的 `install` 命令；在宿主机安全地替换 secret 文件并保留属组与权限，再执行 `docker compose up -d --force-recreate cn-stats` 重建统计容器，更新只读挂载与进程启动时读取的凭据。Compose secret 文件必须在目标主机上手动维护，部署归档只更新应用白名单文件，不会覆盖凭据。若尚未启用诊断反馈，可准备一个空文件并跳过 `sudoedit`；静态统计服务不受影响。可选 Nginx 反代仅为该路由设置 client_max_body_size 128k，并使用专用限流区；Caddy 示例沿用同一 HTTPS API 反代和禁用访问日志。

systemd 推荐使用由 root 维护的 `LoadCredential=diagnostics_github_token:/etc/hexbuddy-cn-stats.token` 并设置 `Environment=DIAGNOSTICS_GITHUB_TOKEN_FILE=%d/diagnostics_github_token`，服务通过 systemd credential 目录读取，不会将令牌暴露为环境变量。兼容旧部署仍可通过 `/etc/hexbuddy-cn-stats.env` 配置 `DIAGNOSTICS_GITHUB_TOKEN=...`，权限设为 `0640`、拥有者 `root:hexbuddy-stats`，但令牌会存在服务进程环境中。更新权限或单位后执行 `sudo systemctl daemon-reload && sudo systemctl restart hexbuddy-cn-stats`。

SQLite、聚合 JSON 和证书分别存放在独立命名卷。重建镜像不丢失这些数据；不要执行 `docker compose down -v`。镜像以非 root 用户运行。生产环境应记录已验证镜像 digest，并在安全更新后重跑测试。

### 同域名官网、下载镜像与统计 API

两份配置示例都使用下面的路由，官网和下载文件不进入统计服务进程：

| 路径 | 来源 | 缓存与缺失行为 |
| --- | --- | --- |
| /ocr-data/<name>.traineddata.gz | 预先创建 /srv/hexbuddy/ocr-data 并只放入可信 OCR 语言文件 | 只读静态文件，长期不可变缓存；仅允许 gzip 语言文件，其他路径 404，不开放目录浏览 |
| `/`、`/styles.css`、`/app.js`、`/screenshots/*.png` | `/srv/hexbuddy/site` | `no-cache`，浏览器重新验证；未知路径不回退首页 |
| `/downloads/latest.json`、`/downloads/prerelease.json` | `/srv/hexbuddy/downloads` 对应清单 | 成功响应缓存 60 秒，缺失返回 404 |
| `/downloads/HexBuddy-Setup-<ver>.exe`、`Portable` 对应文件 | `/srv/hexbuddy/downloads` | 成功响应长期不可变缓存，缺失返回 404 |
| `/admin/`、`/admin/*` | `/srv/hexbuddy/site/admin`（独立 React SPA 构建产物） | HTML `no-store`、`/assets/*` 长期不可变缓存、`X-Frame-Options: DENY`、SPA 回退 `index.html` |
| `/api/v1/*` | Docker 的 `cn-stats:8787` 或裸机 `127.0.0.1:8787` | 保留完整 API 路径与服务端缓存头（含统计、埋点、诊断与 `/api/v1/admin/*`） |

Compose 已将宿主机 `/srv/hexbuddy/site` 和 `/srv/hexbuddy/downloads` 只读挂入 Caddy，启动前先准备目录与文件。Web 根目录只能包含公开文件，不得指向仓库根目录、SQLite 卷、配额数据或私钥目录；不要放符号链接，不启用目录列表。Nginx 示例只公开清单和匹配命名的 EXE；Caddy 下载根目录也只能存放准备公开的产物。

在可信发布机完成最终签名及 Windows 安装验证后，从仓库根目录运行：

```sh
pnpm manifest:release
# 可选：pnpm manifest:release --dir release --version 1.0.0 --published-at 2026-12-07T00:00:00.000Z
```

该命令读取当前包版本与对应更新说明，缺少任一 EXE 或版本不符时退出非零。先把清单中的两份 EXE 上传到下载目录，核对大小、SHA-256 与 GitHub Release 最终文件一致，再将清单上传为同目录临时文件并用 rename 原子替换 `latest.json` 或 `prerelease.json`。不要在生成清单后继续签名或重打包；不要覆盖带旧版本号的 EXE。两个镜像清单都与 electron-builder 的 `latest.yml` / `beta.yml` 不同协议，不能互相替代。发布门禁见 [开发与发布规范](../../CONTRIBUTING.md)。

部署后检查 `/`、两份静态资源、`/screenshots/` 下三张 PNG、两个下载清单、两份 EXE 的响应头与 `/api/v1/stats/summary.json`；确认不存在的 EXE 返回 404，且错误响应不带长期缓存。未产生聚合时摘要返回 404 属正常冷启动状态。Caddy 可先运行 `docker compose run --rm --no-deps caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile`；Nginx 用 `nginx -t` 验证后 reload。外层 CDN、负载均衡和系统日志采集也必须关闭请求访问记录；HTTPS 签发/更新仍需保持可用。

## 已有 Nginx 的裸机部署

```sh
cd /opt/hexbuddy-cn-stats
node --version                 # 24.15+，推荐 24.23.0
node scripts/build.mjs
# 由管理员创建 hexbuddy-stats 系统用户
sudo cp hexbuddy-cn-stats.service.example /etc/systemd/system/hexbuddy-cn-stats.service
sudo systemctl daemon-reload
sudo systemctl enable --now hexbuddy-cn-stats
```

根据实际 Node 安装位置调整 systemd 的 `ExecStart`。应用默认只监听 `127.0.0.1:8787`，将 `nginx.conf.example` 合并进现有 HTTPS 配置，替换域名及证书路径，然后执行 `nginx -t` 再 reload。只有入口无法被公网绕过且反代覆盖来源 IP 时才设置 `TRUST_PROXY=1`。Nginx 的每分钟粗限流用于抑制突发流量，应用保留精确的每小时限流。

| 环境变量 | 默认值 | 含义 |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | 裸机仅本机监听；容器使用私有网络 |
| `PORT` | `8787` | API 端口 |
| `DB_PATH` | `data/matches.db` | SQLite 路径 |
| `OUT_DIR` | `public/stats` | 静态统计输出目录 |
| `AGGREGATE_INTERVAL_MS` | `1800000` | 每 30 分钟聚合 |
| `TRUST_PROXY` | 关闭 | 仅 `1` 开启代理 IP 信任 |
| `DIAGNOSTICS_GITHUB_TOKEN_FILE` | 未配置 | 推荐；GitHub Token 私有文件路径；Compose 和 systemd credential 均使用此项 |
| `DIAGNOSTICS_GITHUB_TOKEN` | 未配置 | 旧 systemd 环境文件兼容项；不用于 Docker Compose |
| `ADMIN_USERNAME` | `admin` | 运维后台默认管理员账号名 |
| `ADMIN_READ_TOKEN_FILE` / `ADMIN_READ_TOKEN` | 自动生成 `admin-read-token.txt` | 可选覆盖只读 `GET /api/v1/admin/*` Bearer Token |
| `UNCLEAN_EXIT_ISSUE_THRESHOLD` | `3` | Option C 模式下 `unclean-exit` 升级建公开 Issue 所需的不同设备阈值 |

## 客户端配置与协议

客户端的 `DEFAULT_CN_STATS_ENDPOINT` 为 `https://hex.vectio.cc`。桌面端新安装与旧版配置升级均默认开启纯匿名众包贡献；升级后在设置中手动关闭会持续保留，支持预览脱敏 JSON、一键关闭与清理本地匿名标识。上传前彻底剥离账号、昵称、QQ、Riot ID、PUUID、Account ID、原始对局 ID、精确时间与聊天记录，局内自动暂停；关闭贡献仍可只读使用静态聚合，离线使用本地缓存与种子。部署健康检查成功后，可将客户端偏好 `cnStatsEndpoint` 配置为自己信任的 `https://实际域名`。仅未打包开发环境的统计服务允许 `http://127.0.0.1:8787`；更新器只接受 HTTPS、无端口的合格来源，跳过 `.invalid`。端点禁止用户名、密码、路径、查询参数或片段。

这个偏好也控制可执行更新镜像：客户端先查 GitHub Releases API；失败才读该域名的 `/downloads/prerelease.json`（预发布渠道）或 `/downloads/latest.json`（正式版渠道），随后才尝试 GitHub HTML。只有取得可信 SHA-256 才启用镜像下载，并对每个来源都校验精确大小与摘要。自定义域名持有者在 API 不可用时能够提供版本、摘要和 EXE，因此配置它等同于信任该发布者；SHA-256 不能防御清单和文件同时被篡改。默认镜像下载优先，失败后依次回退 GitHub、`ghfast.top` 与 `gh-proxy.com`。

`POST /api/v1/matches/ingest` 接收单条匿名 JSON，必须携带 UUIDv4 `X-HexBuddy-Client`。对局统计请求体上限 16384 字节；不接受压缩上传。所有未知字段都被拒绝，包含参与者内多余的账号字段。服务端重算 SHA-256，而非仅检查哈希长度。该较小门槛只适用于对局统计；诊断问题使用独立的 128 KiB 入口。

规格中的哈希含五分钟时间桶，原上传类型遗漏了它，服务端无法重算。实现双方增加 `gameCreationBucket = floor(gameCreation / 300000)`，不传精确时间、游戏 ID 或任何账号信息。指纹为：

```text
SHA256([
  `v1|${patch}|${gameDurationSec}|${gameCreationBucket}`,
  ...participants.map(p => [p.teamId, p.championId, Number(p.win),
    [...p.spells].sort().join('+'), [...p.items].sort().join(','),
    p.augments.join(',')].join('|')).sort()
].join('\n'))
```

每个字符串只包含已校验的数字/固定分隔符。上传 JSON 的技能按数值排序，指纹内部统一使用 JavaScript 默认字典序排序。队内英雄不得重复、5 人胜负一致、两队胜负相反，至少 8 人有海克斯。服务器可以验证结构、一致性、去重及频率；匿名协议无法证明对局实际发生，不把结构校验表述为完整反作弊。

统计接口均支持 `GET` / `HEAD`，只暴露聚合结果：

| 路径 | 内容 | Cache-Control |
| --- | --- | --- |
| `/api/v1/stats/latest.json` | 最新补丁完整叠加包 | `public, max-age=1800` |
| `/api/v1/stats/<patch>/cn-overlay.json` | 指定补丁完整叠加包 | `public, max-age=1800` |
| `/api/v1/stats/summary.json` | 最新补丁摘要 | `public, max-age=300` |
| `/api/v1/stats/<patch>/summary.json` | 指定补丁摘要 | `public, max-age=300` |

`<patch>` 形如 `16.23`。未聚合或不存在的补丁返回 404，摘要写请求返回 405。响应提供 `Content-Type: application/json; charset=utf-8`、`X-Content-Type-Options: nosniff`、`Vary: Accept-Encoding`，支持 gzip 与 ETag / `If-None-Match` / 304；压缩与未压缩表示具有各自的 ETag。`HEAD` 返回对应 `GET` 的响应头而不发送响应体。

摘要仅包含以下九个字段。覆盖数量均为去重的统计条目数，不是用户数；`playerSamples` 恒为 `matchesCount * 10`。

```json
{
  "schemaVersion": 1,
  "patch": "16.23",
  "generatedAt": "2026-12-07T00:00:00.000Z",
  "matchesCount": 30,
  "playerSamples": 300,
  "coveredHeroes": 10,
  "qualifiedAugmentStages": 40,
  "qualifiedAugmentCombos": 60,
  "qualifiedAugmentItems": 120
}
```

`coveredHeroes` 计有样本的英雄；`qualifiedAugmentStages` 计样本数 ≥ 30 的「英雄 × 阶段 × 海克斯」；`qualifiedAugmentCombos` 计样本数 ≥ 20 的「英雄 × 无序海克斯对」；`qualifiedAugmentItems` 计样本数 ≥ 5 的「英雄 × 海克斯 × 合法成装」。摘要不含 IP、安装标识、单局时间或任何个人字段。

按补丁数值排序保留最新三个版本的导出目录。每次聚合成功后，服务关闭只读快照，再通过独立写连接从 SQLite 删除三个最新补丁以外的对局；此时重新查询最新补丁，防止误删聚合期间新入库的数据。聚合使用独立只读 SQLite 事务保持一致快照，由 SQLite 在磁盘排序，按英雄保留中间计数并流式写出 JSON、gzip，每处理 1000 个玩家样本让出事件循环。摘要覆盖指标在同一英雄 chunk 中只用标量累加，不额外驻留跨英雄数据或重新加载完整叠加包。先准备全部临时文件，再逐文件原子替换版本快照和最新快照；取消在发布前保留旧快照并跳过数据库清理。文件间不构成事务，进程在多次替换之间崩溃时可能短暂出现相邻生成批次，读取方可比对 `patch` / `generatedAt`。两两海克斯和核心套装均过滤不足 5 个样本的噪声。生产限制 V8 老生代为 64MiB，为合法组合规模保留余量；该限制不等于进程 RSS 上限。

`data/item-catalog.json` 是随服务一起携带的装备快照，独立于 Electron 源码。仓库根目录的 `pnpm fetch-seed` 会自动运行 `pnpm sync:cn-catalog`，也可单独执行后者；`node scripts/sync-cn-stats-item-catalog.mjs --check` 仅校验一致性。同步工具只读取种子 JSON，保持服务端与 `src/` 生产源码零互导。鞋子与成品白名单防止散件、任务奖励或特殊槽进入出装统计。新补丁上线后继续使用已有白名单中的装备 ID；补丁不同时每个服务进程仅警告一次，提示审核更新快照。未列入白名单的新装备需更新后才计入装备维度。三件套是最终装备中所有无鞋的成品三元子集，属于无序共现，不声称购买先后。

客户端融合仅用于普通模式：同补丁至少 10 局时，全分段使用权重 2；高分段保持自身基础胜率，仅用权重 1 融合装备联动、阶段及海克斯组合。对应原始行门槛分别为 5 / 30 / 20 个样本。同大版本的前一个小补丁至少 100 局时，只对旧快照已观测且当前目录仍合法的共有高维条目启用权重 0.5、行样本 ≥ 40 的过渡先验；不改写英雄和海克斯总胜率，来源明确标记跨补丁过渡。其他补丁或混沌模式不融合。新补丁不足 10 局时，客户端保留已有的合格相邻补丁缓存；新聚合达到 10 局后切回同补丁策略。冷启动没有旧缓存时等待合格快照，不额外请求历史版本。所有融合始终从未融合的基础包重新计算。

## 备份与数据处理

仓库提供了加固版在线热备脚本 [`scripts/backup.sh`](./scripts/backup.sh)（生产环境部署至 `/opt/hexbuddy-cn-stats/backup.sh` 并由 `/etc/cron.d/hexbuddy-cn-stats-backup` 每日 `04:15` 执行）：
- 使用 `sqlite3 -cmd ".timeout 15000" ... .backup` 进行 WAL 安全在线热备；
- 备份后自动运行 `PRAGMA quick_check;` 校验完整性，通过后以 `gzip -6` 压缩并生成 `.sha256` 校验文件（权限 `0600`）；
- 滚动保留 **14 天**（存于 `/var/backups/hexbuddy-cn-stats/`），写入 `systemd journal` 并输出 `/var/lib/hexbuddy-cn-stats/backup-status.json` 供运维后台总览实时展示；
- 维护者可随时在本机执行根目录的 `pnpm ops:backup`（或 `pnpm ops:backup --fresh`）拉取最新压缩快照到 `~/.hexbuddy-backups/` 并自动做 SHA-256 核验，完整恢复步骤见 [`docs/admin-ops-guide.md`](../../docs/admin-ops-guide.md)。

不要只复制运行中的 `.db` 而遗漏 WAL。SQLite WAL 数据必须使用同一主机本地磁盘，不能放在网络文件系统。配额表只保留最近七天，安装标识不写入对局表；IP 限流仅存于最多一小时的内存窗口中。客户端清理操作重置本地安装标识、去重队列、预览与计数，不声称能从无法反查个人的匿名统计池中撤回某个玩家。

统计 JSON 可以由负责人镜像到公开数据仓库；不要上传 SQLite、配额或任何请求日志。按规格原样保留十人 JSON 的 1000 局夹具数据库约 2.17MB，不能承诺百万局低于 500MB；现通过三个补丁保留策略控制历史数据规模，删除后的 SQLite 页可复用，不代表文件立即缩小。Linux arm64 / Node 24.23.0 下，生产参数的 1000 局分散样本在每秒聚合一次的压力条件下 RSS 峰值约 99.2MiB，50 次健康探测全部成功、最大耗时约 12.1ms。按 2026-12-02 修复任务书，该占用在 2C2G 主机上健康，本轮不再追求 60MB 目标，也不改变堆参数或进行额外内存压缩重构。更大规模部署应按实际容量重跑压测。

## 验证

```sh
pnpm test
node scripts/build.mjs
node dist/server.js
```

`tests/server.test.ts` 覆盖真实 HTTP、SQLite WAL、去重、投毒拒绝、16KB（含分块上传）、代理信任、限流、日配额、聚合、压缩和 ETag。仓库根目录的 `tests/cnStatsProtocol.regression.test.ts` 通过独立 Node 子进程完成“客户端脱敏 → HTTP 上报 → SQLite 聚合 → 客户端解析/融合”120 局端到端测试，双方生产源码互不导入。

官方依据：[Node 24 SQLite](https://nodejs.org/docs/latest-v24.x/api/sqlite.html)、[Node LTS 周期](https://nodejs.org/en/about/previous-releases)、[Node CLI 参数](https://nodejs.org/docs/latest-v24.x/api/cli.html)、[Caddy 2.11.9 发布](https://github.com/caddyserver/caddy/releases/tag/v2.11.9)、[Caddy 反代](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)、[Caddy 全局日志](https://caddyserver.com/docs/caddyfile/options#log)、[SQLite WAL](https://sqlite.org/wal.html)。
