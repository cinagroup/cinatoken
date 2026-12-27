# CinaSeek 算力接入与上线检查

CinaSeek 提供算力中心（Compute）、模型广场（Model catalog）、算力账户（Compute account）和用量账单（Usage & charges）。CinaToken 继续管理用户身份、工作区、密钥、钱包、路由、预算和结算。两个站点可以分开升级或回滚。本文描述可选接入的代码与验证步骤，线上是否启用取决于部署配置。

## 用户路径

1. 访客可以在 `/token/models` 按供应商和能力筛选模型，查看价格和模型详情。目录为空表示没有公布可选项，目录价格不代表个人成交价。
2. 已登录且完成新手设置的用户从 `/token/account` 发起关联。客户端通过系统浏览器进行关联时，需在浏览器使用与客户端相同的 CinaSeek 账户。完成后回到客户端，账户页会自动更新。若没有更新，可手动刷新。
3. 在 CinaToken 账户概览（Account overview）核对登录账户、请求站点和工作区。默认仅授权读取账户余额、预算以及该用户在这个工作区的近期使用记录。记录包括其他客户端产生的消费。
4. 需要付费对话时，另行勾选权限并选择本工作区内本人拥有的有效密钥。可先在 API 密钥（API keys）中单独创建一把带限额的密钥。CinaSeek 看不到密钥原文。工具后续调用和上下文压缩可能再次请求模型，每次请求单独结算。
5. 返回原标签页完成关联。五分钟内未完成、切换浏览器、丢失发起记录或会话变化时，请解除未完成的请求后重试。有效授权最长 30 天。两端均可解除，变更计费工作区或权限需重新关联。
6. 在对话的模型选择器中手动选取标有付费（Paid）的 CinaToken 模型。仅列出授权范围内支持 OpenAI 文本对话且有明确上下文及输出上限的模型。查看费用（View charge）按该条回复的请求编号查询。在结算记录写入前，金额显示为暂不可查。完整记录请打开 CinaToken 使用记录（Usage）。

## 部署顺序

在 PostgreSQL 或 MySQL 环境中，关联前先从门户重新读取密钥设置，核对消费限额、重置周期和自带密钥用量是否计入限额。旧版在创建密钥并写入审计记录时可能漏存这些设置。升级后新建的密钥会保存指定值，包括零限额。历史密钥不会自动补值，无法确认限额时请先停用该密钥的对话授权。

使用固定测试身份和零价上游进行跨服务演练时，参见[隔离预发布验收](cinaseek-staging.md)。

| 步骤 | 位置 | 配置与验收 |
| --- | --- | --- |
| 1 | 测试数据库 | 用本仓库迁移工具按顺序应用至 `0095_application_grants.sql`。管理后台（Admin）和代理服务（Proxy）必须连接同一区域的同一库。检查 `application_grants` 的读写权限和 `application_requests` 的插入、查询权限。 |
| 2 | CinaSeek | 仅设置 `CINASEEK_TOKEN_DOMAIN` 为目标实例完整主机名，重新构建。验证非目标实例无入口，匿名请求只发往公开目录。 |
| 3 | CinaToken 管理后台和网站 | 在管理后台设置 `CINASEEK_ORIGIN` 为精确的 HTTPS 来源，例如 `https://cinaseek.ai`，无尾斜杠。配置独立的 `CINASEEK_SERVICE_SECRET`。启用当前账户网页，保证网站将 `/api/user/cinaseek` 和 `/api/integrations/cinaseek/v1` 交给管理后台。 |
| 4 | CinaSeek 后端 | 启用 Cloudflare Access。预先将同一 `CINASEEK_SERVICE_SECRET` 设为后端 Worker 的机密。部署脚本使用 `CINASEEK_TOKEN_ADMIN_SERVICE=cinatoken-admin`，或为 Docker 部署设置 `CINASEEK_TOKEN_ADMIN_HTTPS=https://token.cinaseek.si`。两种方式选一。先验证只读关联和撤销。 |
| 5 | 两端推理服务 | 给代理服务设置相同的 `CINASEEK_ORIGIN`。在代理服务和 CinaSeek 后端分别配置相同的 `CINASEEK_INFERENCE_SECRET`，与账户机密独立。在管理后台和代理服务同时设置 `CINASEEK_CHAT_ENABLED=true`。CinaSeek 部署脚本使用 `CINASEEK_TOKEN_PROXY_SERVICE=cinatoken-proxy` 或 `CINASEEK_TOKEN_PROXY_HTTPS=https://api.token.cinaseek.si`。 |
| 6 | 受控验证 | 仅使用隔离账户、有限预算和获准的上游。先测不计费的模型发现，再按授权范围验证流式对话、工具续轮、停止、限额和账单。监测拒绝率、首字延迟、结算延迟和同一请求的重复扣费数。 |

两个机密各自使用独立随机值，至少 32 个可打印的非空格 ASCII 字符。通过机密管理服务注入。禁止放入前端变量、仓库、构建产物、查询参数和诊断日志。每个环境分别设置。服务绑定要求同一 Cloudflare 账户。常规配置的浏览器授权进入 `https://token.cinaseek.si/account`。使用 HTTPS 时固定目标主机，禁止自动跟随重定向。

隔离预发布环境使用独立测试身份和门户。CinaSeek 部署脚本通过 `CINASEEK_TOKEN_STAGING_PROXY` 指定目录的预发布代理服务。账户接口只绑定同环境的管理服务，测试对话需要另外指定相同的预发布代理服务。这些接口都禁止回退到生产 HTTPS 地址。浏览器只允许在指定实例来源打开算力中心，授权进入该实例的 `token` 子域名。配置步骤见 CinaSeek 仓库的 `docs/cinatoken.md`。

## 接口与身份

| 入口 | 约束 |
| --- | --- |
| `GET /token-catalog/v1/models` | CinaSeek 路由服务在常规配置下读取 `https://api.token.cinaseek.si/catalog/models`，在隔离预发布环境中通过 `CINATOKEN_CATALOG` 服务绑定读取目录。均不携带用户 Cookie、访问断言或查询参数。 |
| `GET /api/token/v1/status` | 仅返回当前授权的必要字段与会话防伪值。所有私有响应都禁止缓存。 |
| `POST /api/token/v1/{start,complete,disconnect,usage,receipt}` | 请求必须来自同源，携带 `X-CinaToken-CSRF` 和受限的 JSON 字段。后端验证 Access 签发者、受众和用户身份，以站点、签发者、受众、主体和规范化邮箱派生账户标识。 |
| `GET/POST /api/user/cinaseek` | 使用 CinaToken 自己的登录态。写入同时校验 `X-CinaToken-Expected-User-Id` 和 `X-CinaToken-Workspace`。只保存一次性确认码的摘要。返回时浏览器立即清除片段并核对标签页记录。 |
| `POST /api/integrations/cinaseek/v1` | 仅允许持有账户机密的服务端调用。拒绝浏览器来源与 Cookie。该地址的 `GET` 只跳转到配置好的算力账户入口。 |
| `GET /v1/models`、`POST /v1/chat/completions` | 使用独立的短时服务签名，绑定方法、路径、站点、主体、授权、请求编号和时间。网关验证 30 秒时窗，重新检查用户、工作区和密钥。原有 `oat_` 令牌仍限于 MCP。 |

授权从 `pending` 经 `approved` 转为 `active`，到期立即失效。撤销将状态置为 `revoked`，释放唯一活动槽位。切换门户工作区不会自动改变既有授权的计费对象。CinaSeek 的模型标识带授权版本，重新关联后旧标签页不能沿用之前选择的模型。

每次模型请求在转发前写入唯一的 `application_requests.id`，对应网关的 `gen-<id>`。网关继续执行限流、预算预留、防护规则和结算。网络中断时不自动重放付费请求。手动重试会产生新请求。账单读取 `charge_basis=settled` 的最近 30 天、至多 50 条记录。单次费用同时校验授权、用户、工作区和密钥归属。不能用公开价、流中估算或其他用户的请求编号推算余额。

## 在本地验证两个仓库

两个仓库安装各自的依赖后，在 CinaToken 根目录依次执行下列命令。默认读取同级的 `cinaseek` 目录，其他布局可将 `CINASEEK_CHECKOUT` 设为可信的 CinaSeek 仓库绝对路径。共享工作区内按本地规则串行运行。

```sh
npm run build:node-index -w @octafuse/core
cd packages/admin
../../node_modules/.bin/tsx --test ../../scripts/ci/cinaseek-account.test.mjs
../../node_modules/.bin/tsx --test ../../scripts/ci/cinaseek-local-smoke.mjs
```

跨仓测试默认使用隔离的 SQLite 数据库模拟 D1。要验证 Node 与 Postgres 部署路径，在 `packages/admin` 用非特权用户执行下面的命令。将示例目录改为本机 PostgreSQL 16 中包含 `initdb`、`pg_ctl` 和 `postgres` 的绝对路径。

```sh
CINASEEK_SMOKE_PG_BIN=/usr/lib/postgresql/16/bin \
  ../../node_modules/.bin/tsx --test ../../scripts/ci/cinaseek-local-smoke.mjs
```

该模式在 Linux 临时目录里创建独立实例，只监听本机回环地址，使用随机端口和密码，按顺序运行正式迁移。测试从新实例生成连接参数，不接受现有数据库作为测试目标。测试结束后会停止实例并清理数据。它覆盖 Node 运行时和数据库，不覆盖容器网络、真实登录和上游服务。

两种模式均创建测试身份、授权、密钥、模型、路由池、OpenAI 对话入口及已验证端点。测试使用临时签名密钥，在本机模拟身份签发方和模型上游。CinaSeek 使用正式的 Cloudflare Access 断言校验函数，检查签名、签发者、受众、过期时间和用户类型。CinaToken 经过实际的登录和回调接口，核对授权码、PKCE 校验值和用户信息，创建门户会话并通过 Cookie 访问工作区。分别用两个门户账户和两个 CinaSeek 身份验证隔离。另一门户账户无法选择原用户的密钥、列出或撤销原用户的授权。另一 CinaSeek 身份无法读取原用户的账单、按编号查询费用或解除关联。来源、用户、工作区不一致时也应拒绝操作。退出门户后，继续提交原会话 Cookie 应返回 `401`。

目录经过 CinaSeek 路由和前端解析器，账户关联经过两个后端。测试用 `chatContext` 选出已授权的模型，在本地 `workerd` 中运行 CinaSeek 的 `getModel` 和 Pi 客户端。模拟上游先发送 `Hel`，等客户端产生第一段文本事件后才发送 `lo` 和用量。这样可以发现代理或客户端缓存整条回复的问题。客户端只能通过本地绑定调用代理服务，任何额外的网络请求都会导致测试失败。

代理服务并发收到两份相同请求，只允许一次转发。测试用客户端收到的请求编号查询费用，对照流中的 10 个输入、2 个输出词元，核对唯一成功账单、余额和已用额度。模拟费用 `0.000014` 美元只在本地临时库中计算。

选定模型后，测试沿用原会话，依次用尽账户余额和密钥额度。两次请求应各返回 `402`，不再调用上游。每条失败记录的词元数和费用均为零。恢复额度后，余额应与成功请求结算后相同。重放、禁用密钥和撤销授权后均应返回 `401`。客户端遇到拒绝时应报告错误，不产生文本或沿用上一次回复的请求编号，也不自动重试。

### 使用 CinaAuth 的签发和授权代码

默认检查使用本地签发方，适合单独检出 CinaToken 和 CinaSeek 的环境。若同级目录还有已构建依赖的 CinaAuth 仓库，可以把 `CINASEEK_SMOKE_CINAAUTH=true` 加到上述命令或下面的浏览器检查中。也可直接在 `packages/admin` 运行以下命令。

```sh
CINASEEK_SMOKE_CINAAUTH=true \
  ../../node_modules/.bin/tsx --test ../../scripts/ci/cinaseek-local-smoke.mjs
```

该模式加载 CinaAuth 的令牌签发和 OAuth 服务插件，使用其迁移工具建立独立的内存 SQLite 库，并通过 `ensureCinatokenOidcClient` 登记机密 Web 客户端。首次登记和更新都使用 `applicationType` 字段。部署前应检查身份服务的客户端注册代码与其 OAuth 数据库版本一致。旧版注册语句中的 `public` 和 `type` 字段在当前新建库中不存在。

两个测试账户通过 CinaAuth 注册并使用密码登录。程序在测试库标记邮箱已确认，用各自的会话向服务提交授权同意。浏览器测试从已登录的身份会话开始。授权码、PKCE、ES256 身份令牌、签名验证与用户信息均经过两端的实际代码。测试不会向外部邮箱发信，不使用线上账户，也不涉及真实的 Cloudflare Access 签发服务。

### 可选的双站浏览器检查

准备好两个站点的前端构建。CinaSeek 构建时设置 `VITE_CF_ACCESS_MODE=true`、`VITE_CINATOKEN_ENABLED=true`、`VITE_CINATOKEN_ACCOUNT_ENABLED=true` 和 `VITE_CINATOKEN_STAGING_ORIGIN=https://seek.example`。检查需要本机的 OpenSSL、Playwright 和对应的浏览器，默认使用 Chromium。若 Playwright 单独安装在工具目录，用 `NODE_PATH` 指向对应的 `node_modules`。在 `packages/admin` 中运行以下命令，路径按实际环境填写。

```sh
CINASEEK_SMOKE_BROWSER=true \
CINASEEK_SMOKE_WEB=/path/to/cinaseek/packages/workshop-frontend/dist \
CINATOKEN_SMOKE_WEB=/path/to/cinatoken/packages/web/dist \
CINASEEK_SMOKE_CHROMIUM=/path/to/chromium \
CINASEEK_SMOKE_PG_BIN=/usr/lib/postgresql/16/bin \
  ../../node_modules/.bin/tsx --test ../../scripts/ci/cinaseek-local-smoke.mjs
```

安装与 Playwright 版本匹配的 WebKit 和运行库后，将上例的 `CINASEEK_SMOKE_CHROMIUM=/path/to/chromium` 换成 `CINASEEK_SMOKE_BROWSER_ENGINE=webkit`。WebKit 单独运行，不设置 Electron 和 XDG 选项。两个浏览器都可加上 `CINASEEK_SMOKE_CINAAUTH=true`，使用本地 CinaAuth 测试账户。日志会标明实际启动的浏览器与版本。

不设置 `CINASEEK_SMOKE_PG_BIN` 时使用 SQLite 模拟 D1。检查在本机启动临时 HTTPS 与 WebSocket 服务。`seek.example`、`token.seek.example` 和 `identity.example.invalid` 都由本机回环服务处理。检查会打开模型目录、核对门户链接，并在浏览器访问生产门户或生产目录时失败。门户登录和账户请求经本机 HTTPS 服务读取浏览器实际发送的会话 Cookie，测试脚本不为浏览器补写凭据。默认使用本地身份签发程序，无关的工作台操作和模型上游始终由测试提供。

| 场景 | 核对内容 |
| --- | --- |
| 简体中文桌面、繁体中文窄屏深色 | 弹窗登录后保留关联编号。默认只读，启用付费对话前必须选择本人密钥。 |
| 英文窄屏 | 禁用弹窗，经过整页登录后仍返回原关联请求。保持只读时不会启用对话。 |
| 首页模型选择器 | 每次完整加载主页只查询一次模型列表。只读和撤销后，模型菜单保留普通选项，隐藏授权模型。对话授权后检查付费标识，手动选中模型并重新加载，验证不会自动沿用付费选择。打开菜单和切换模型均不发起推理。 |
| 保持打开的移动端模型菜单 | 在旧的 WebSocket 仍返回原用户模型时，仅切换 HTTP 会话身份。回到前台应清除付费选择并隐藏旧模型。切回后手动重选，普通模型的选择在刷新时保持不变。另一窗口解除授权后，原页面无需重新加载即可在返回时移除旧模型。 |
| 独立浏览器返回客户端 | 以桌面端和移动端的用户代理分别开启独立会话。通过固定的 `303` 跳转在另一浏览器会话中登录、授权，验证客户端未取得门户 Cookie。返回后通过窗口焦点或页面可见性变化刷新账户，解除关联后不再显示旧余额。 |

各场景都检查授权返回片段已清除、会话 Cookie 标志正确、余额与账单一致且页面没有横向溢出。宽度为 320、375 和 390 像素的场景启用移动视口，使用触摸操作关联、登录、确认和撤销。Linux 上的 WebKit 检查只能验证网页行为。外部身份服务配置、系统浏览器交接和应用返回前台仍须在隔离环境中的原生客户端上验收。

### 可选的 Linux 桌面客户端验收

先在 CinaSeek 根目录运行 `pnpm --dir packages/app-electron run build`。在上面的浏览器检查中增加 `CINASEEK_SMOKE_ELECTRON=/绝对路径/electron`。使用客户端依赖中指定版本的 Electron、支持 `connectOverCDP` 的 `noDefaults` 选项的 Playwright 和独立的 X11 显示环境。无桌面环境时，可将原有命令作为 `xvfb-run -a` 的参数运行。测试使用独立临时目录、专用回环代理和测试证书，运行结束后关闭进程并清理客户端临时数据。

测试只在编译产物的临时副本中将站点来源替换成 `https://seek.example`。客户端主进程、预加载脚本和导航策略实际运行。默认检查截获 `shell.openExternal`，仅接受没有查询参数和片段的固定授权入口，交给另一个浏览器会话继续登录。

要验证 Linux 系统实际打开链接的过程，额外设置 `CINASEEK_SMOKE_XDG=true`。需要 `xdg-open`、`xdg-mime` 和 Chrome。下例在 `packages/admin` 运行，路径按本机安装位置修改。

```sh
CINASEEK_SMOKE_CINAAUTH=true \
CINASEEK_SMOKE_BROWSER=true \
CINASEEK_SMOKE_XDG=true \
CINASEEK_SMOKE_ELECTRON=/path/to/electron \
CINASEEK_SMOKE_CHROMIUM=/usr/bin/google-chrome \
CINASEEK_SMOKE_WEB=/path/to/cinaseek/packages/workshop-frontend/dist \
CINATOKEN_SMOKE_WEB=/path/to/cinatoken/packages/web/dist \
  xvfb-run -a ../../node_modules/.bin/tsx --test ../../scripts/ci/cinaseek-local-smoke.mjs
```

此模式保留原有的 `shell.openExternal` 调用，只在独立的临时用户目录内注册 HTTPS 默认处理程序。Chrome 使用独立配置，网络只通往本地测试服务。处理程序只接受精确的测试入口。检查会核对服务器仅收到一次匿名请求、没有携带 Cookie、访问断言或来源地址，且 `303` 响应将浏览器带到 `https://seek.example/token/account`。

窗口真实隐藏、恢复后，账户页应自动读取余额。浏览器保持授权时切换客户端身份，旧余额应消失，另一个账号不可用原账号的模型。切回原身份应恢复余额，撤销后再次恢复窗口时应清除余额。此项不覆盖已打包客户端、其他操作系统和移动端真机。

## 定位空目录

公开目录为空时，先确认模型有活动路由、已验证且未过期的端点、匹配的路由绑定及路由组。付费选择器还要求 `GET /v1/models` 返回的 `model_info.inbound` 包含 `openai` 协议的 `chat` 操作，输入输出均支持 `text`，`context_window` 至少为 8192，`max_tokens` 为正整数。公开目录与授权模型列表应分别核对。

有目标库只读权限的运维人员可以通过机密管理工具注入专用的 `CINASEEK_CATALOG_READONLY_URL`，在 CinaToken 根目录执行下列命令。脚本会检查 Postgres 事务只读状态。它不会读取应用的 `DATABASE_URL` 作为后备地址，不会发送模型请求。

```sh
node_modules/.bin/tsx scripts/diagnostics/cinaseek-catalog.mjs
```

输出只含计数和首个结果为空的阶段 `first_empty_stage`。退出码 `0` 表示存在候选模型，`2` 表示其中一个阶段为空，`1` 表示无法执行检查。候选数量不代表具体用户有调用权限或足够额度。

| 首个空阶段 | 建议核对 |
| --- | --- |
| `active_route_models` | 目标库、模型与活动路由 |
| `public_models` | 端点有效期、路由绑定、主体指纹、供应商可用性 |
| `default_group_models` | 未指定路由组时的默认可见范围 |
| `text_models` | 模型种类和输入输出模态 |
| `openai_chat_models` | 路由池中是否启用 OpenAI 文本对话入口 |
| `candidate_models` | 模型编号格式、上下文长度和输出上限 |

## 上线门槛与回滚

- 放量前验证两个不同账户、个人和组织工作区、已禁用密钥、已撤销成员、过期确认码、服务关闭、余额不足、同一请求重放、移动端和桌面端返回路径。确认数据库备份、服务机密、真实可用模型、预算和监控负责人均已就绪。
- 先关闭代理服务和管理后台的 `CINASEEK_CHAT_ENABLED`，移除 CinaSeek 推理绑定或 HTTPS 配置，保留只读账单。继续处理已经受理的请求和结算，不能依据页面关闭推断没有费用。
- 需要完全关闭时，先让用户撤销现有授权，再撤下账户配置、后台机密与 `CINASEEK_TOKEN_DOMAIN`。紧急停用可直接撤下机密。重新启用前核对旧授权的到期和撤销情况。保留账单、授权和去重记录，不回删迁移。
- 本阶段为交互文本对话。图片、音频和嵌入提供目录与计价信息。自动任务、外部消息、模型绑定、团队代扣、共享密钥交易和支付需要独立授权与结算设计，上线前保持隔离。
