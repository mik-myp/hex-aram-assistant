# 诊断反馈渠道：GitHub 官方资料核实

核实日期：2026-12-17。范围：GitHub.com 当前官方文档及官方公开 REST OpenAPI；仅记录资料，不实现功能、不确定技术选型。

## 一、已核实事实

### 1. Issue Form 的 `upload` 字段与公开性

- 官方已列出 `type: upload`，支持拖放或选择文件；Issue Forms 和表单 schema 整体仍标注 **public preview，可能变化**，不能视为已承诺长期不变的稳定契约。[表单语法][forms]、[schema][schema]
- `upload` 当前支持的类型和大小如下；可通过 `validations.accept` 限定扩展名，省略时接受全部受支持类型；`required` 校验注明仅适用于公开仓库。[upload 规范][upload]

| 类别 | 扩展名 | 单文件上限 |
| --- | --- | --- |
| 压缩包 | `.zip`、`.gz`、`.tar.gz` | 25 MB |
| 文档 | `.pdf`、`.docx`、`.xlsx`、`.pptx` | 25 MB |
| 图片 | `.png`、`.jpg`、`.jpeg`、`.gif`、`.svg`、`.webp` | 10 MB |
| 视频 | `.mp4`、`.mov`、`.webm` | 100 MB |
| 文本/数据/代码 | `.json`、`.py`、`.js`、`.ts`、`.log`、`.txt`、`.csv` | 25 MB |

- 不要混用上述字段表与通用附件文档：通用网页附件清单更广，同样支持诊断相关的 `.zip`、`.json`、`.log`、`.txt`，其他非图片/视频文件上限为 25 MB；通用视频限制则区分免费方案 10 MB、付费方案 100 MB，并附上传者条件。两页对视频等细节并非完全一致，不能无条件承诺所有入口均可上传 100 MB 视频。[通用附件][attachments]
- 表单回答会转成 Markdown 加入 Issue 正文。**公开仓库的上传文件无需认证即可访问**；私人及内部仓库的上传文件仅仓库有权访问者可查看。通用附件说明还指出，选定附件后会立即上传并生成链接，不是等提交 Issue 才上传。[表单语法][forms]、[附件可见性与上传行为][attachments]

### 2. Issue URL 预填不是本地文件上传

- 官方 URL 参数包括 `title`、`body`、`labels`、`milestone`、`assignees`、`projects`、`template`，也支持按 Issue Form 字段标识预填自定义文本字段；超长 URL 可能返回 `414 URI Too Long`。[URL 预填][issue-url]
- **按当前文档支持范围，URL 预填不能直接附上本地文件**：没有记录读取本地路径或传送文件内容的附件参数；官方网页附件流程是另行拖放或选择文件。因此预填一个 Windows 路径不等于上传，打开预填页面也不等于已提交 Issue。[URL 参数][issue-url]、[网页附件流程][attachments]、[提交步骤][create-issue]

### 3. REST 创建 Issue：认证与权限

- 创建端点为 `POST /repos/{owner}/{repo}/issues`，需认证调用，官方示例使用 `Authorization: Bearer <YOUR-TOKEN>`；公开仓库可匿名读取，不代表可匿名创建。认证 token 需具备相应权限。[创建 Issue][rest-create]、[REST 认证][auth]
- 此端点列出的细粒度 token 类型是 GitHub App user access token、GitHub App installation access token、fine-grained personal access token，要求仓库 **Issues: write**。这是 token 的 API 权限，不应误写成玩家必须获得仓库代码 push 权限；端点说明允许对仓库有 pull access 的用户创建 Issue。[认证类型与权限][rest-create]
- 创建请求的 `title` 必填，`body` 是字符串；创建评论的 `body` 也是字符串。两者文档没有本地文件路径或二进制附件上传参数，向正文放入已有链接不等于上传该文件。[Issue 请求参数][rest-create]、[评论请求参数][rest-comment]

### 4. 普通 Issue 附件 REST 端点：限定结论

**在本次检查的官方 Issues REST 目录、Issue/评论创建参数及公开 OpenAPI 中，未找到把本地 ZIP/JSON/日志文件上传为普通 Issue 正文或评论附件、并返回附件 URL 的通用 REST 端点。** 这是已查公开契约的检索结果，不是“GitHub 绝对没有上传接口”的断言，也不涵盖未文档化的网页内部接口或未来变动。[Issues 目录][rest-index]、[Issue][rest-create]、[评论][rest-comment]、[本次核对的 OpenAPI 固定版本][openapi]

需要排除的混淆：

- 官方已有 **Issue artifacts** REST：可创建 `generic`、`link`、`plan`、`embedded_html` 类型，参数为 `type`、`name`、字符串 `body`，要求更新 Issue 的权限；这不是文档所述的本地 ZIP 二进制附件上传契约。[Issue artifacts][artifacts]
- **Upload a release asset** 是 Release 发行资产上传，接收原始二进制，不是普通 Issue 附件端点。[Release assets][release-assets]
- 官方 **GitHub CLI `--attach`** 已支持本地图片和视频，需要仓库 push access；文档明确仅支持图片/媒体，不能据此承诺普通玩家可自动上传诊断 ZIP/JSON。[CLI 附件][cli-attach]

### 5. 凭据安全

- GitHub 要求把 token 当敏感凭据，不与他人共享 PAT、不在代码中硬编码 token/密钥，并采用最小权限。原生客户端不得随应用分发 GitHub App 私钥；官方建议这类客户端使用用户访问令牌，而不是在用户设备上生成 installation token。[API 凭据安全][credentials]、[GitHub App 原生客户端安全][app-security]

## 二、设计建议（不是已实现能力或 GitHub 保证）

- **公开反馈与私人诊断分流**：公开 Issue 只放用户确认可公开的最小摘要；即使称为“脱敏包”，仍应先预览内容、说明接收方与可见性并取得明确同意，且在选择上传前提示公开风险。私人诊断不默认发到公开 Issue 或其附件。[公开性与即时上传依据][attachments]
- **低运维入口**：客户端导出脱敏包，打开预填的 Issue 页面，由用户在 GitHub 上确认并手工附文件，可作为替代 QQ/微信传文件的公开反馈候选；不要称其为“客户端内自动发送附件”。保留本地导出作为失败退路。[URL 边界][issue-url]、[附件流程][attachments]
- **客户端内直接发送私人诊断**：若后续选择项目服务器接收，应作为独立的私密上传能力设计，补齐 HTTPS、访问控制、限流、大小/类型限制、保留与删除策略；返回不含下载凭证的回执编号，公开 Issue 不携带私人包或可直接下载的链接。此处不表示现有项目服务器已具备这些能力。
- **客户端绝不携带维护者 token**：不把维护者 PAT、项目 GitHub App 私钥或项目级 installation token 放进 Electron 安装包、主进程、Preload 或渲染层。若采用服务端代建 Issue，由服务端保管最小权限的项目凭据并限制目标仓库和请求内容；若以玩家身份创建，再单独评估用户授权，不能复用维护者身份。[凭据安全依据][credentials]、[原生客户端与 token 类型依据][app-security]
- 后续实现前复核 preview schema、真实上传入口与权限，并在 Windows 上验证；本笔记不替代 Windows CI、原生冒烟或隐私审查。

[forms]: https://docs.github.com/en/communities/using-templates-to-encourage-useful-issues-and-pull-requests/syntax-for-issue-forms
[schema]: https://docs.github.com/en/communities/using-templates-to-encourage-useful-issues-and-pull-requests/syntax-for-githubs-form-schema
[upload]: https://docs.github.com/en/communities/using-templates-to-encourage-useful-issues-and-pull-requests/syntax-for-githubs-form-schema#upload
[attachments]: https://docs.github.com/en/get-started/writing-on-github/working-with-advanced-formatting/attaching-files
[issue-url]: https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/creating-an-issue#creating-an-issue-from-a-url-query
[create-issue]: https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/creating-an-issue#creating-an-issue-from-a-repository
[rest-create]: https://docs.github.com/en/rest/issues/issues#create-an-issue
[rest-comment]: https://docs.github.com/en/rest/issues/comments#create-an-issue-comment
[rest-index]: https://docs.github.com/en/rest/issues
[openapi]: https://github.com/github/rest-api-description/blob/1d3f59d34ed2cad1663c06bdba50e207637f2191/descriptions/api.github.com/api.github.com.json
[artifacts]: https://docs.github.com/en/rest/issues/artifacts#create-an-issue-artifact
[release-assets]: https://docs.github.com/en/rest/releases/assets#upload-a-release-asset
[cli-attach]: https://docs.github.com/en/github-cli/github-cli/attaching-files-with-github-cli
[auth]: https://docs.github.com/en/rest/authentication/authenticating-to-the-rest-api
[credentials]: https://docs.github.com/en/rest/authentication/keeping-your-api-credentials-secure
[app-security]: https://docs.github.com/en/apps/creating-github-apps/about-creating-github-apps/best-practices-for-creating-a-github-app
