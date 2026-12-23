# HexBuddy 独立静态官网

`index.html`、`styles.css`、`app.js`、`favicon.png` 与 `screenshots/` 中的五个实体 PNG 是完整运行文件；本说明只供维护者阅读。零构建步骤、零 npm 依赖、零第三方脚本/字体/图片，不导入客户端或统计服务源码。将三个运行文件与 `screenshots/` 目录完整复制到 HTTPS 站点根目录即可；不要以 `file://` 打开，资源与接口均为根路径。

页面遵循深曜石与海克斯暗金风格，使用操作系统已有字体。窄屏自动折叠排版，提供跳转主内容、可见键盘焦点、三大黄金时刻实拍切换、原图灯箱预览与原生 FAQ/隐私折叠；不使用自动动画。首屏、三大黄金时刻与桌面图鉴均使用仓库内的真实截图；所有链接、图片与接口均保持同源。

## 同源接口与失败回退

- `GET /downloads/latest.json` 与 `/downloads/prerelease.json`：`schemaVersion: 1`，包含版本、匹配版本的 Setup/Portable 文件名、精确字节数和 SHA-256。8 秒超时，解码流上限 64KiB，拒绝重定向。只有两份完整且合法的产物才启用镜像直链；链接从合法文件名生成，不使用接口提供的 URL。官网默认只展示正式版清单，预发布清单由客户端更新渠道使用。接口缺失/非法时两个按钮回到本页版本状态，明确提示暂不可用与刷新重试，绝不跳往外站。禁用 JavaScript 时提示启用脚本读取同源清单，避免提供未经验证的下载路径。
- `GET /api/v1/stats/summary.json`：8 秒超时、16KiB 上限，校验补丁、生成时间、安全整数与 `playerSamples === matchesCount * 10`。读取一次后可点击刷新；API 快照本身每 30 分钟聚合，缓存上限 5 分钟，因此页面不是逐局实时计数器。无数据时显示连接提示与 `—`，不伪造零样本。
- 两个请求彼此独立，均为同源 GET，`credentials: 'omit'`、`redirect: 'error'`，不使用 Cookie、本地存储、Service Worker 或追踪。动态文字只经 `textContent` 写入；页面 CSP 仅允许同源脚本、样式与连接。

清单由仓库根目录 `pnpm manifest:release` 在**最终签名后的产物**上生成。不要用本地测试夹具或未核对的 EXE 发布清单。SHA-256 证明文件与清单一致，不能替代可信站点、签名或发布者身份认证。

## GitHub Release 自动部署官网

版本标签构建工作流会在 Windows 安装包通过验证并发布 GitHub Release 后，分别同步下载镜像和静态官网。静态站点部署由 scripts/sync-release-site.mjs 执行，与 scripts/sync-release-mirror.mjs 的下载资产同步相互独立。

配置完成后，可在 GitHub Actions 手动运行 Deploy static website，并选择 main 分支单独发布官网，无需等待下一次应用版本标签。标签发布则会在稳定版 Release 成功后自动部署。

先将主分支的官网部署工作流提交至 GitHub，再在仓库 Settings → Secrets and variables → Actions 配置以下 repository secrets：

| Secret | 用途 | 示例值 |
| --- | --- | --- |
| SITE_SSH_HOST | SSH 主机 | 服务器公网 IP 或主机名 |
| SITE_SSH_USER | SSH 用户 | 仅可写官网目录的受限部署账号 |
| SITE_SSH_KEY | SSH 私钥文本 | 专用私钥的完整内容，不是本机文件路径 |
| SITE_SSH_KNOWN_HOSTS | 固定主机公钥 | 经独立核验后保存的 known_hosts 行 |
| SITE_DEPLOY_PATH | 官网站点目录 | /srv/hexbuddy/site |
| MIRROR_DEPLOY_PATH | 已有下载目录，用于阻止官网误覆盖下载资产 | /srv/hexbuddy/downloads |

生产 SSH 私钥只需配置在 GitHub Secret，不上传至仓库。请使用专用部署账号，为它授予 SITE_DEPLOY_PATH 与其 screenshots/ 的必要写入权限，以及 /tmp 的暂存与部署锁文件写入权限；Caddy 仍须可读这些静态文件。不要直接提供 root SSH 凭据。官网使用独立于下载镜像的 SITE_SSH_* 身份，部署流程使用 StrictHostKeyChecking=yes 并固定 known_hosts。缺少任意站点 Secret 时部署步骤会在 Actions Summary 中明确跳过。下载目录 MIRROR_DEPLOY_PATH 与官网目录 SITE_DEPLOY_PATH 必须分别配置为 /srv/hexbuddy/downloads 和 /srv/hexbuddy/site，程序会拒绝两路径重合或互相嵌套。站点部署只更新 index.html、styles.css、app.js 和 screenshots/，拒绝源站及目标目录符号链接，先原子替换脚本、样式和图片，再以 index.html 原子切换入口；不会修改 Caddy 配置、统计服务、数据库或下载目录。两个部署入口共用 /tmp/.hexbuddy-site-deploy.lock，避免官网手动部署与版本发版同步相互覆盖。部署结束后会对比官网线上文件与本次文件的 SHA-256；查看标签工作流的 Actions Summary，可区分部署成功、校验失败与凭据缺失导致的跳过。

## 部署目录与发布顺序

```text
/srv/hexbuddy/
  site/          index.html / styles.css / app.js / favicon.png
    screenshots/ hud-3pick.png / hud-bench.png / hud-fountain.png / main-guide.png / qq-group-qr.png
  downloads/     latest.json / HexBuddy-Setup-<ver>.exe / HexBuddy-Portable-<ver>.exe
```

同域名 `/api/v1/*` 反代至统计服务，`/downloads/*` 指向独立产物目录，其余路径指向 `site/`。可直接采用 [Caddy 示例](../server/cn-stats/Caddyfile.example) 或 [Nginx 示例](../server/cn-stats/nginx.conf.example)，Docker 还须配置对应只读目录挂载，详见[服务部署说明](../server/cn-stats/README.md)。不要将仓库根目录或 SQLite 数据目录设为公开 Web 根目录，不启用目录列表，不在静态目录中放置符号链接。

先上传两份 EXE 并逐一核对大小与 SHA-256，再在同一文件系统中用 rename 原子替换对应的 `latest.json`（正式版）或 `prerelease.json`（预发布版）。EXE 文件名含版本，长期不可变缓存；两个清单均缓存 60 秒；HTML 缓存 `max-age=60, s-maxage=300, stale-while-revalidate=600`，CSS/JS/PNG 静态资源缓存 `max-age=3600, s-maxage=86400, stale-while-revalidate=86400`（配合 Cloudflare Cache Rule 启用边缘缓存，减少跨国回源；发版更新官网后可按需清理 CDN 缓存）。不要覆盖已发布版本的 EXE。配置保持关闭访问日志，外层 CDN/负载均衡也应核对日志设置。发布门禁见 [开发与发布规范](../CONTRIBUTING.md)。

本地可用任意静态 HTTP 服务器只托管 `site/`。若未同时提供两个接口，下载按钮应停留在本页并提示清单暂不可用，看板显示连接提示。仓库测试 `tests/siteStatic.v100.test.ts` 覆盖静态安全与有/无接口数据的 DOM 渲染，真实浏览器视觉验收还应检查桌面、窄屏与键盘导航。
