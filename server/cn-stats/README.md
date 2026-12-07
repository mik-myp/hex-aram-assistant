# HexBuddy 国服匿名众包统计服务

此目录可以单独复制到服务器。运行、构建和测试只需要 Node.js 24.15+（Docker 固定 24.23.0）；Node 26 LTS 也兼容。服务没有外部 npm 运行依赖，不需要 Electron 或仓库根目录。SQLite 使用 Node 原生 `node:sqlite`，目前在 Node 24 官方文档中属于候选稳定 API；升级 Node 时需重跑本目录测试。

2026-12-02 已核对 Caddy 官方最新稳定发布为 2.11.9，Compose 固定该版本。服务端采用 Node 24 原生接口并同时验证 Node 26，后续升级运行时无需替换数据库驱动或引入本地编译扩展。

## 腾讯云南京部署

1. 准备已完成备案的大陆域名，并将 A 记录指向服务器；未备案时可在香港或境外部署同一服务。防火墙仅开放 22、80、443，不开放 8787。
2. 将本目录复制到 `/opt/hexbuddy-cn-stats`，安装 Docker Engine 与 Compose 插件。
3. 执行：

```sh
cd /opt/hexbuddy-cn-stats
cp Caddyfile.example Caddyfile
# 将 Caddyfile 中的 stats.example.com 改为实际域名
docker compose up -d --build
curl --fail https://实际域名/api/v1/health
```

Compose 不将 8787 发布到宿主机。API 只在私有 Docker 网络内监听 `0.0.0.0`，Caddy 负责 HTTPS 并覆盖 `X-Real-IP`，应用进行精确的每 IP 30 次/小时滑动窗口限流。Caddy 不开启访问日志，并丢弃默认运行日志，避免反代异常时将 IP 或安装标识写入错误日志。通过应用健康接口和容器状态监控服务，不要在应用外再启用会收集这些信息的访问日志。每日配额在 SQLite 中按 UTC 日期限制为 40 局/安装标识，重复对局不消耗该配额，但仍消耗 IP 请求额度。

SQLite、聚合 JSON 和证书分别存放在独立命名卷。重建镜像不丢失这些数据；不要执行 `docker compose down -v`。镜像以非 root 用户运行。生产环境应记录已验证镜像 digest，并在安全更新后重跑测试。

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

## 客户端配置与协议

当前仓库没有确认的生产域名。客户端的 `DEFAULT_CN_STATS_ENDPOINT` 使用 RFC 保留的 `.invalid` 地址，并在发请求前跳过，启动与推荐仍使用本地种子。部署健康检查成功后，将客户端偏好 `cnStatsEndpoint` 配置为真实 `https://实际域名`，或由维护者修改默认常量后重新构建。仅未打包开发环境允许 `http://127.0.0.1:8787`。端点禁止用户名、密码、路径、查询参数或片段。

`POST /api/v1/matches/ingest` 接收单条匿名 JSON，必须携带 UUIDv4 `X-HexBuddy-Client`。请求体上限 16384 字节；不接受压缩上传。所有未知字段都被拒绝，包含参与者内多余的账号字段。服务端重算 SHA-256，而非仅检查哈希长度。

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

裸机可安装 `sqlite3` CLI 并每天执行以下脚本；用系统定时器在凌晨运行，保留七天：

```sh
install -d -m 700 /var/backups/hexbuddy-cn-stats
sqlite3 /var/lib/hexbuddy-cn-stats/matches.db ".backup '/var/backups/hexbuddy-cn-stats/matches-$(date +%F).db'"
find /var/backups/hexbuddy-cn-stats -type f -name 'matches-*.db' -mtime +6 -delete
```

使用 SQLite 在线备份接口或 `.backup`，不要只复制运行中的 `.db` 而遗漏 WAL。SQLite WAL 数据必须使用同一主机本地磁盘，不能放在网络文件系统。容器也可通过 `node:sqlite` 的 `backup()` 从数据库卷备份到独立卷。配额表只保留最近七天，安装标识不写入对局表；IP 限流仅存于最多一小时的内存窗口中。客户端清理操作重置本地安装标识、去重队列、预览与计数，不声称能从无法反查个人的匿名统计池中撤回某个玩家。

统计 JSON 可以由负责人镜像到公开数据仓库；不要上传 SQLite、配额或任何请求日志。按规格原样保留十人 JSON 的 1000 局夹具数据库约 2.17MB，不能承诺百万局低于 500MB；现通过三个补丁保留策略控制历史数据规模，删除后的 SQLite 页可复用，不代表文件立即缩小。Linux arm64 / Node 24.23.0 下，生产参数的 1000 局分散样本在每秒聚合一次的压力条件下 RSS 峰值约 99.2MiB，50 次健康探测全部成功、最大耗时约 12.1ms。按 2026-12-02 修复任务书，该占用在 2C2G 主机上健康，本轮不再追求 60MB 目标，也不改变堆参数或进行额外内存压缩重构。更大规模部署应按实际容量重跑压测。

## 验证

```sh
pnpm test
node scripts/build.mjs
node dist/server.js
```

`tests/server.test.ts` 覆盖真实 HTTP、SQLite WAL、去重、投毒拒绝、16KB（含分块上传）、代理信任、限流、日配额、聚合、压缩和 ETag。仓库根目录的 `tests/cnStatsProtocol.regression.test.ts` 通过独立 Node 子进程完成“客户端脱敏 → HTTP 上报 → SQLite 聚合 → 客户端解析/融合”120 局端到端测试，双方生产源码互不导入。

官方依据：[Node 24 SQLite](https://nodejs.org/docs/latest-v24.x/api/sqlite.html)、[Node LTS 周期](https://nodejs.org/en/about/previous-releases)、[Node CLI 参数](https://nodejs.org/docs/latest-v24.x/api/cli.html)、[Caddy 2.11.9 发布](https://github.com/caddyserver/caddy/releases/tag/v2.11.9)、[Caddy 反代](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)、[Caddy 全局日志](https://caddyserver.com/docs/caddyfile/options#log)、[SQLite WAL](https://sqlite.org/wal.html)。
