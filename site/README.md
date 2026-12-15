# HexBuddy 独立静态官网

`index.html`、`styles.css`、`app.js` 与 `screenshots/` 中的三个实体 PNG 是完整运行文件；本说明只供维护者阅读。零构建步骤、零 npm 依赖、零第三方脚本/字体/图片，不导入客户端或统计服务源码。将三个运行文件与 `screenshots/` 目录完整复制到 HTTPS 站点根目录即可；不要以 `file://` 打开，资源与接口均为根路径。

页面遵循海克斯暗金风格，使用操作系统已有字体。窄屏自动折叠排版，提供跳转主内容、可见键盘焦点和原生 FAQ/摘要折叠；不使用自动动画。首屏和三场景画廊使用仓库内的真实 HUD 截图，围绕选人、选卡与泉水三大黄金时刻展示能力；所有链接、图片与接口均保持同源。

## 同源接口与失败回退

- `GET /downloads/latest.json`：`schemaVersion: 1`，包含版本、匹配版本的 Setup/Portable 文件名、精确字节数和 SHA-256。8 秒超时，解码流上限 64KiB，拒绝重定向。只有两份完整且合法的产物才启用镜像直链；链接从合法文件名生成，不使用接口提供的 URL。接口缺失/非法时两个按钮回到本页版本状态，明确提示暂不可用与刷新重试，绝不跳往外站。禁用 JavaScript 时提示启用脚本读取同源清单，避免提供未经验证的下载路径。
- `GET /api/v1/stats/summary.json`：8 秒超时、16KiB 上限，校验补丁、生成时间、安全整数与 `playerSamples === matchesCount * 10`。读取一次后可点击刷新；API 快照本身每 30 分钟聚合，缓存上限 5 分钟，因此页面不是逐局实时计数器。无数据时显示连接提示与 `—`，不伪造零样本。
- 两个请求彼此独立，均为同源 GET，`credentials: 'omit'`、`redirect: 'error'`，不使用 Cookie、本地存储、Service Worker 或追踪。动态文字只经 `textContent` 写入；页面 CSP 仅允许同源脚本、样式与连接。

清单由仓库根目录 `pnpm manifest:release` 在**最终签名后的产物**上生成。不要用本地测试夹具或未核对的 EXE 发布清单。SHA-256 证明文件与清单一致，不能替代可信站点、签名或发布者身份认证。

## 部署目录与发布顺序

```text
/srv/hexbuddy/
  site/          index.html / styles.css / app.js
    screenshots/ hud-3pick.png / hud-bench.png / hud-fountain.png
  downloads/     latest.json / HexBuddy-Setup-<ver>.exe / HexBuddy-Portable-<ver>.exe
```

同域名 `/api/v1/*` 反代至统计服务，`/downloads/*` 指向独立产物目录，其余路径指向 `site/`。可直接采用 [Caddy 示例](../server/cn-stats/Caddyfile.example) 或 [Nginx 示例](../server/cn-stats/nginx.conf.example)，Docker 还须配置对应只读目录挂载，详见[服务部署说明](../server/cn-stats/README.md)。不要将仓库根目录或 SQLite 数据目录设为公开 Web 根目录，不启用目录列表，不在静态目录中放置符号链接。

先上传两份 EXE 并逐一核对大小与 SHA-256，再在同一文件系统中用 rename 原子替换 `latest.json`。EXE 文件名含版本，长期不可变缓存；`latest.json` 缓存 60 秒；HTML/JS/CSS/PNG 需重新验证。不要覆盖已发布版本的 EXE。配置保持关闭访问日志，外层 CDN/负载均衡也应核对日志设置。发布门禁见 [开发与发布规范](../CONTRIBUTING.md)。

本地可用任意静态 HTTP 服务器只托管 `site/`。若未同时提供两个接口，下载按钮应停留在本页并提示清单暂不可用，看板显示连接提示。仓库测试 `tests/siteStatic.v100.test.ts` 覆盖静态安全与有/无接口数据的 DOM 渲染，真实浏览器视觉验收还应检查桌面、窄屏与键盘导航。
