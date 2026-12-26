# 用户接口

需要用户 API Key 认证的 OpenAI / Anthropic / Gemini 兼容 API。以下路径均部署在 **Proxy Worker**（`GATEWAY_URL`），与 Admin 的 `/api/admin/*` 无关。

## 认证

默认使用 `Authorization: Bearer <USER_API_KEY>`。

```bash
Authorization: Bearer sk-xxx...
```

针对不同协议兼容入口，也支持以下认证位置：

- `POST /v1/messages`：支持 `x-api-key: <USER_API_KEY>`（Anthropic SDK 常用）
- `POST /v1beta/models/...`：支持 `?key=<USER_API_KEY>` 或 `x-goog-api-key: <USER_API_KEY>`（Gemini SDK 常用）

---

## Workspace 上下文（Phase 2）

登录用户可通过控制面读取服务端确认有权访问的 Workspace，以及当前请求采用的 Workspace 上下文：

```http
GET /api/user/workspaces
```

响应的 `data` 包含 `workspaces`、`currentWorkspace` 与 `preferredWorkspaceAvailable`。可访问集合包括个人 Default Workspace、用户仍为有效成员的组织 Default Workspace，以及显式分配给该用户的自定义组织 Workspace。

用户可切换当前偏好：

```http
PUT /api/user/workspaces/current
Content-Type: application/json

{"workspace_id":"organization:org-id"}
```

服务端只接受同一请求中已复验为可访问的 Workspace，并将选择保存为 `HttpOnly; SameSite=Lax` 的浏览器偏好 Cookie；Cookie 不是授权凭据。每个普通用户 API 请求的中间件都会重新校验本地 `user_id` 与 CinaAuth `subject` 的精确绑定，并重新解析服务端 Workspace 权限。组织成员关系被撤销后，旧偏好立即失效并安全回退到个人 Default Workspace。读取和切换响应均为 `Cache-Control: private, no-store`，退出登录会清除此偏好。

用户中心的桌面侧栏与移动端顶部已经提供同一套切换器。Gateway Key、Activity、Preset、Guardrail、私有 BYOK 与共享预算已具备 Workspace 边界；Routing 个性化仍未完成。Workspace 创建、归档、成员管理与完整 CinaAuth 组织角色映射也尚未开放。

### 浏览器请求的预期 Workspace

Cookie 偏好由同一浏览器的标签页共享。调用 `/api/user/*` 时，可使用 `X-CinaToken-Workspace` 携带 `encodeURIComponent(workspaceId)`，声明本次操作预期的 Workspace，例如 `X-CinaToken-Workspace: personal%3Auser-1`。服务端在认证和 Workspace 授权解析之后、资源操作之前比较该值；此头既不切换 Workspace，也不证明成员身份。

非法编码、空值、控制字符、重复值或超长 ID 返回 HTTP 400，`code: "invalid_workspace_precondition"`；与当前服务端 Workspace 不一致返回 HTTP 409，`code: "workspace_mismatch"`，且不执行资源读写。客户端应先重新读取会话与 Workspace，再让用户重试，不能自动重放创建或其他写操作。未携带此头的旧客户端保持兼容；退出接口不依赖 Workspace 前置条件。此机制拒绝请求中的 Cookie 与界面预期错位，不是服务端保存偏好的全局原子 CAS。

### 浏览器请求的预期用户

同一组织 Workspace 可以由不同用户共同访问，只有 Workspace 前置条件不足以识别跨标签页登录切换。已确定账户身份的 Web 请求对 /api/user/* 携带 X-CinaToken-Expected-User-Id，其值为 encodeURIComponent(userId)；需要 Workspace 前置条件的请求同时携带原 Workspace 头。服务端先认证取得可信 principal，再比较预期用户，随后才解析 Workspace 权限和执行领域操作。这个头不选择身份，也不证明成员资格。

预期用户值必须使用规范 URI 编码，解码后非空、不含首尾空白、C0/C1/DEL 控制字符，且不超过 600 个 UTF-16 code units。畸形编码、非规范编码、原始逗号、重复值或超长值返回 HTTP 400，code 为 invalid_user_precondition；与已认证用户不一致返回 HTTP 409，code 为 user_mismatch。错误响应均为 private, no-store，不回显两个用户 ID；未认证请求先返回 401。

客户端收到 user_mismatch 时清除旧用户上下文及敏感表单，重新读取会话和权限，让用户自行重试；不能自动重放写操作。启动与刷新先取得 /api/user/me 确认的用户，再用该用户的前置条件读取 /api/user/workspaces，避免拼接两个用户的会话与权限。

未携带此头的旧客户端保持既有授权行为。直接调用 /api/user/auth/logout 时仍核对预期用户，但不依赖 Workspace；统一 /api/auth/logout 保持撤销浏览器实际携带会话的既有语义，不通过此头选择退出对象。

发布顺序要求先升级所有承接用户 API 的 Admin 实例，再开放新版 Web 入口，防止旧实例忽略该前置条件。本次本地实现与受控验证不代表生产开放；入口开关、真实身份联调及原生数据库等验收仍按迁移 checklist 的门槛执行。
### Workspace Gateway Key（Phase 3 首个切片）

`/account/keys` 可在当前 Workspace 内创建、列出和撤销当前登录成员本人创建的 Gateway Key：

```http
GET /api/user/gateway-keys
POST /api/user/gateway-keys
DELETE /api/user/gateway-keys/{id}
```

完整 `sk-` 密钥只在创建成功响应中返回一次，页面只保存在内存中；列表仅返回掩码。所有查询和撤销同时约束当前服务端 Workspace 与创建者，不能通过 Key ID 跨 Workspace 操作。旧 Key 在迁移时确定性归入创建者的个人 Default Workspace；新用户与个人 Default Workspace 在同一数据库事务中创建。Workspace 归档，或所属组织进入 suspended/deleted 状态后，该 Workspace 下的 Key 在数据面鉴权时立即 fail closed。

列表保持 `data` 数组，并增加顶层 `workspaceId` 和 `billingCurrency`。`workspaceId` 标识本次查询实际采用的服务端工作区，空列表也可核验作用域；`billingCurrency` 来自系统记账币种，预算金额按该币种解释，不能固定显示美元。

```json
{"success":true,"workspaceId":"personal:user-1","billingCurrency":"CNY","data":[]}
```

创建接受可选 `name`、非负金额 `limit`、`limit_reset`（`null` 为 lifetime，或 `daily` / `weekly` / `monthly`）及未来的规范 UTC `expires_at`。创建成功的 `data` 返回 `key`、`key_id`、`workspace_id`。Web 的列表、创建和撤销均携带预期 Workspace；创建密钥全文不进入查询或 mutation 缓存，也不进入浏览器持久存储。

组织管理员跨成员管理 Key 尚未开放：CinaAuth 组织角色目前仍作为不透明值处理，在正式定义 role/permission 映射前不会猜测角色字符串。管理员全局 Key 管理也尚未提供 Workspace 选择器。

### 私有 BYOK 凭据门户

`/account/byok` 使用当前 CinaAuth 会话和服务端解析的 Workspace 管理 Provider 私有凭据，无需向浏览器暴露 Management API Key。控制面接口为：

```http
GET    /api/user/byok?provider=deepseek&offset=0&limit=50
POST   /api/user/byok
POST   /api/user/byok/reorder
GET    /api/user/byok/{id}
PATCH  /api/user/byok/{id}
DELETE /api/user/byok/{id}
```

个人 Workspace 只允许所有者操作；组织 Workspace 只允许由 `CINAAUTH_ORGANIZATION_ADMIN_ROLES` 明确映射、且仍拥有有效本地 Workspace 访问权的 CinaAuth 管理角色操作。普通组织成员返回 403。每次请求都把会话用户固定到当前服务端 Workspace；浏览器提交其他 `workspace_id`、跨 Workspace ID 或跨账户 Gateway Key hash 不会扩大权限。所有响应都设置 `Cache-Control: private, no-store`。

创建和更新字段与 [Management API 的私有 BYOK](management.md#私有-byok) 相同：支持 Provider、名称、启停、主/兜底、互斥的 `always_use_for_matching_models` / `always_use_for_provider`，以及模型、用户和 Gateway Key SHA-256 allowlist。完整 Provider Secret 是 write-only；创建、读取、更新、列表和删除响应都只返回安全末四位标签，轮换时空 Secret 表示保持原值。原始请求体在流式读取阶段限制为 192 KiB，单个 Secret 仍受 64 KiB 规范化上限保护。

页面按 Provider 分组展示凭据，可切换主/兜底、启停、排序、轮换、删除及三档共享容量策略。reorder 必须提交当前 Workspace/Provider 的完整 active 集合；集合过期或不完整时返回 409 且不部分写入。将任一共享容量禁止策略为 `true` 的凭据移入兜底前，必须先 PATCH 清除两个策略。`always_use_for_matching_models` 只在模型、当前用户和 Gateway Key hash 过滤都命中时禁止同 Provider 共享容量；更强的 `always_use_for_provider` 在身份过滤命中时覆盖同一 Provider 的所有模型，包括 `allowed_models` 未命中的模型。两者都不禁止其它 Provider。门户和 Management API 共用同一加密仓储、原子排序和运行时调度合同；门户审计主体记录为当前用户，不伪装成 Management Key。

### Management API Key 与 Gateway Key 自动化

`/account/keys` 同时提供账户级 Management API Key。它使用独立的 `sk-cina-mgmt-` 凭据命名空间和独立数据库表，可调用 Proxy Worker 的只读 `GET /api/v1/key`、Gateway Key 管理 `/api/v1/keys`、Workspace 预算 `/api/v1/workspaces/{id_or_slug}/budgets` 与结构化 Generation Feedback `POST /api/v1/generation/feedback`，不能调用 Chat、Responses、Images 等推理入口；普通 `sk-` Gateway Key 只能读取自身的 `/api/v1/key` 元数据，不能反向调用 Management API。

Management Key 完整明文只在门户创建响应中返回一次，数据库只保存 SHA-256 hash 与安全预览。可设置未来的 UTC 过期时间，也可随时吊销；每次认证都会复验状态、过期时间和所属个人/组织生命周期。创建和吊销与 `user_audit_logs` 审计记录在同一数据库事务中，审计载荷不包含明文凭据。

个人账户只有所有者可以签发；组织账户要求 `CINAAUTH_ORGANIZATION_ADMIN_ROLES` 映射出的权威 CinaAuth 管理角色及有效 Workspace 访问权，仅本地 Workspace `admin` 角色不足以授权。部署映射由服务端检查，浏览器不能猜测角色字符串。Management API 对 Gateway Key 的列表、单条读取、改名、启停和删除都在服务端按账户与 Workspace 约束；存在用量历史或 `reserved` / `dispatched` 请求时拒绝硬删除，调用方应禁用 Key，以保留 Workspace 历史消费归属。

浏览器门户通过 `GET /api/user/management-keys?include_revoked=true`、`POST /api/user/management-keys` 和 `DELETE /api/user/management-keys/{id}` 管理凭据。列表只返回安全标签与账户归属；创建响应为 `{success:true,data:<安全记录>,key:<一次性全文>}`（HTTP 201）。这些凭据属于个人账户或组织，而非单个 Workspace；Web 使用预期 Workspace 前置条件避免跨标签选择错位，并按返回账户归属再次核对。

当前返回真实的总计、日、周、月 `charged_cost` 用量，并将 `is_byok=true` 请求的 Endpoint 目录标准价单独聚合到 `byok_usage*`；后者是分析估算，不是 CinaToken 扣费。Gateway Key 可在门户或 Management API 创建时设置严格的未来 UTC `expires_at`，三库持久化且每次数据面鉴权复验；过期 Key 保留在列表供审计，但不能继续推理。门户和 Management API 也可配置非负 `limit` 及 lifetime/daily/weekly/monthly `limit_reset`；统一账本在推理准入时原子预留、在完成时按实际费用结算、失败时释放，三库事务都会复验 Key 配置版本，避免并发超支或旧配置穿透。`limit_remaining` 从该权威账本计算，不会用当前开关倒算历史请求。私有 BYOK 当前采用过渡期零网关费策略，保留目录价分析且默认不计入任何预算；当 `include_byok_in_limit=true` 时，仅当前 Gateway Key 限额按 verified Endpoint 目录标准价进行 route-selective 预留与结算，Workspace、普通用户和普通 Guardrail 预算仍排除成功的私有 BYOK。开关变更仅影响之后准入的请求；用量未知时 Key 保守保留预留上界；BYOK 失败并回退共享或平台容量前，系统会原子补齐普通收费预算。完整接口见 [Management API](management.md)。

---

### 共享上游密钥（Shared Keys）

这些 Cookie 门户接口要求 `shared_keys.manage`，资源归属为当前会话的 `principal.userId`。组织工作区不会改变卖家归属；`X-CinaToken-Workspace` 只检测共享 Cookie 的上下文错位，不授予卖家权限。所有响应均为 `private, no-store`。

| 方法与路径 | 契约 |
| --- | --- |
| `GET /api/user/shared-keys` | `{ success, data, sellerUserId, earningsCurrency }`。空列表仍包含卖家身份；列表仅提供 `apiKeyMasked` 和尾号指纹，历史失败原因中的当前凭据被脱敏。 |
| `GET /api/user/shared-keys/channels` | `data` 包含允许渠道、价格上限、佣金率及规范化的 `billingCurrency`。 |
| `POST /api/user/shared-keys` | 上架并验证；保留现有创建响应的一次性输入密钥回显。Web 验证其与输入一致后移除全文，不放入列表或变更缓存。 |
| `PATCH /api/user/shared-keys/:id` | 更新标签、价格、权重或暂停/恢复；不通过此接口替换已有凭据或渠道。 |
| `POST /api/user/shared-keys/:id/revalidate` | 重新验证；失败与网络不可用保持不同状态，网络错误不会记录原始凭据。 |
| `DELETE /api/user/shared-keys/:id` | 有计入收益的历史时返回 `409 / shared_key_earning_history_immutable`；其他 409 不等于该历史约束。 |

报价采用渠道响应的 `billingCurrency`；累计收益采用 `earningsCurrency`（当前写入账本为 USD）。不能将配置币种重贴到历史收益上，也不能在浏览器中自行换汇；非 USD 报价的实际结算一致性仍需单独验收。

### 卖家收益账本（Earnings）

`GET /api/user/earnings/summary` 与 `GET /api/user/earnings?page=1&pageSize=20` 要求 `earnings.read`。管理员或组织角色不能替代该能力；后端按当前用户读取账本，所有响应为 `private, no-store`。

两个响应均携带 `sellerUserId`、`workspaceId`、`earningsCurrency: "USD"`、`amountUnit: "major"`，保留已有 `data`。主单位已经由存储微单位转换，前端不能再次除以一百万。流水每行的原始 `currency` 独立保留。

- 汇总额外提供 `availability`；`data: null` 为 `unavailable`，不应显示为零余额。
- 流水额外提供 `total`、`page`、`pageSize`，记录含请求/共享密钥关联、输入/输出/缓存 tokens、总额、费用和净额。当前记录没有逐请求 pending/failed 支付状态。
- `workspaceId` 表示请求会话上下文，不表示收益归属改为组织或工作区。

### 贡献徽章（NFT）

`GET /api/user/nft/tiers`、`GET /api/user/nft/mints`、`POST /api/user/nft/mint` 要求 `nft.read`；响应携带 `sellerUserId`、`workspaceId`、`contributionCurrency: "USD"`、`amountUnit: "major"`、`availability`，并使用 `private, no-store`。

- 等级响应保留贡献额、最高等级、阈值、进度、资格和已有铸造记录，并明确 `chainConfigured`、`walletBound`。账本不可用与链未配置是不同状态。
- 申请只提交数值 `badgeTokenId`。用户、钱包和资格由服务器解析，不接受浏览器传入的归属选择器。
- 申请成功不等于链上确认；需读取 `pending / processing / submitted / confirmed / failed` 状态。相同用户与等级已有记录（包括 failed）时遵循现有唯一性约束，不能盲目重复申请。
- 写请求失败后重新读取记录，特别是队列提交失败但已产生 pending 行的情况；不得自动重放铸造操作。

### 钱包签名与提现（Wallet / Withdrawals）

钱包的 `GET /api/user/wallet`、`POST /api/user/wallet/challenge` 和 `POST /api/user/wallet/verify` 要求 `wallet.manage`。响应携带 `userId` 与 `workspaceId`，使用 `private, no-store`；`availability` 表示当前签名配置是否可用，不等于是否已有绑定。工作区仅是会话前置条件，钱包属于当前用户。

- challenge 提交 `{ "walletAddress": "0x…" }`，返回精确的 EIP-4361 消息、密封挑战、公开 origin、链 ID 和五分钟有效期。浏览器先校验用户、origin、地址、链与消息，再请求 EOA 钱包 `personal_sign`。
- verify 提交 `{ "challengeToken": "…", "signature": "0x…" }`；服务端重新验证会话、origin、链、期限和签名，并原子消费挑战，重放返回 409。直接提交钱包地址的旧绑定方式不再可用。
- 钱包账户或链发生变化、用户取消或切换会话时，浏览器终止流程，不提交迟到的签名。挑战和签名不进入持久存储、查询/变更缓存或错误消息。
- 已绑定但 `verifiedAt: null` 的旧钱包保留当前提现资格；界面说明缺少验证记录并提供验证入口。

提现的 `GET /api/user/withdrawals?page=1&pageSize=20`、`POST /api/user/withdrawals/quote` 与 `POST /api/user/withdrawals` 要求 `withdrawals.manage`，同样为本人数据和 `private, no-store`。

- 响应包含 `userId`、`workspaceId`、`withdrawalCurrency: "USD"`、`amountUnit: "major"`、`tokenSymbol: "CINA-C"`、`tokenAmountUnit: "major"`，以及实际 policy、余额、锁定、钱包、队列、链、每日剩余次数和当前在途订单。列表额外包含 `total/page/pageSize`；历史订单保留其记录币种。
- quote 提交 `{ "amount": 12.345678 }`，只计算，不创建订单、不锁款、不派发任务。返回费用、净额、按净额转换的 Token 数量及 64 位十六进制报价 fingerprint。
- 现代客户端审核报价后提交 `{ "amount": 12.345678, "expectedQuote": "…" }`。服务端重新计算上下文，报价变化时在锁款前返回 409 / `withdrawal_quote_changed`；客户端重新读取并要求审核，不自动重放。旧客户端仅提交 amount 仍兼容。
- 创建成功只证明订单已创建和派发已确认，不证明链上到账。订单状态为 `requested / processing / submitted / confirmed / failed`；没有额外的用户取消或重试接口。
- 锁款后队列派发未确认返回 503 / `withdrawal_dispatch_unconfirmed`，已创建订单保留。客户端读取历史和当前订单确认状态，不自动重发创建请求。

## 用户中心 Activity 与预算总览

普通用户通过 CinaAuth 会话访问 Admin Worker 上的 `/account/activity`。该页面展示当前 Workspace 的请求数、成功率、Token、实际扣费、平均延迟和请求明细，并提供可切换请求数、Token、消费和平均延迟的时序图：7 天范围按小时聚合，30/90 天范围按日聚合。页面还按实际扣费列出当前筛选条件下最多 10 个模型、Gateway Key 与 Provider 分组；点击分组可继续精确筛选。Provider 维度仅使用请求时保存并经过长度/控制字符校验的公开展示名，不返回内部 Provider ID。带 `gen-*` 标识的新请求可直接打开 Generation 详情抽屉，查看公开模型、Provider、时延、原生 Token、费用、请求上下文及有界 Provider 尝试快照。摘要、时序、三类分组和明细使用相同的时间、状态、Key、模型与 Provider 筛选语义。CSV 同步导出公开 Provider 名称以及图片/音频用量计数。页面还展示 daily/weekly/monthly/lifetime 四档 Workspace 共享预算。每档预算显示当前 UTC 周期、已消费 `spent`、在途 `reserved` 和可用于新准入的 `remaining = max(0, limit - spent - reserved)`；成员只读，Workspace owner/admin 可配置或删除，服务端严格校验层级顺序。页面原有的账户预算剩余、已结算消费和进行中预留仍是账户级视图，与 Workspace 共享预算分别展示，不能相互替代。

控制面接口：

```http
GET /api/user/activity?range=7d&page=1&page_size=20&status=success&api_key_id=...&model_id=...&provider_name=...
GET /api/user/activity/export.csv?range=30d&status=error&api_key_id=...&model_id=...&provider_name=...
GET /api/user/activity/gen-...
GET /api/user/workspace-budgets
PUT /api/user/workspace-budgets/:interval
DELETE /api/user/workspace-budgets/:interval
```

| 参数 | 约束 | 说明 |
| --- | --- | --- |
| `range` | `7d` / `30d` / `90d`，默认 `7d` | 统计和明细时间窗 |
| `page` | 1–100000，默认 1 | 明细页码 |
| `page_size` | 1–100，默认 20 | 每页明细数 |
| `status` | `success` / `error` / `incomplete` / `cancelled` | 可选状态筛选 |
| `api_key_id` | 最长 128 字符 | 可选 Gateway Key 精确筛选 |
| `model_id` | 最长 256 字符 | 可选模型 ID 精确筛选 |
| `provider_name` | 最长 200 字符且不含控制字符 | 可选公开 Provider 展示名精确筛选 |
| `include_charge_allocation` | 仅精确 `true` 开启 | 独立扩展列表收费分配或版本化CSV；省略时保留旧形状 |
| `charge_basis` | 精确 `settled` 开启 | 明细、汇总、分组、趋势和导出使用最终结算视图 |

服务端始终从 CinaAuth 会话主体和逐请求复验的当前 Workspace 同时写入 `user_id` 与 Workspace 查询条件；Workspace 通过不可变请求日志快照和所关联 Gateway Key 的服务端归属解析。客户端传入其他用户或其他 Workspace 的 Key ID 只会得到空结果。模型、Key、Provider 分组及时序分别由一条有界聚合查询完成，不加载明细或形成 N+1；Key 名称只从当前用户在当前 Workspace 可见的 Key 集合映射，Provider 分组只使用请求时公开名称快照。时序 bucket 由服务端规范化为 UTC ISO 时间，非法日期和非有限数值不会直接进入门户响应。列表响应采用字段白名单，不返回 Provider/Route 内部标识、上游地址或请求正文、错误详情、密钥指纹、上游请求 ID、pricing audit 等运维信息。

`charge_basis=settled` 为只读的最终结算视图。服务端优先读取同一请求、用户和调用密钥对应的终态 `user_budget_reservations.settled_micros`，包含用量不明时的保守结算，以及迟到实际用量完成对账后的金额；进行中的预留不会算作最终收费。没有终态预留时使用已记账的 `budget_charged_micros`，缺少该字段的历史记录沿用原 `charged_cost`。列表、总计、三类分组、趋势和 CSV 使用相同来源。响应通过顶层 `chargeBasis: "settled"` 或 CSV 头 `X-CinaToken-Charge-Basis: settled` 确认读取模式。当前页面要求该确认后才展示或下载费用；省略参数的接口继续提供原计价快照。详情中的 USD 用量计价快照与当前计费币种的最终结算金额分别展示。

部署时先更新管理后台，再更新前端；回滚顺序相反。管理后台的数据库运行角色需具备对 `user_budget_reservations` 的只读查询权限。页面会说明旧记录沿用原费用，避免将历史计价记录表述为经过新账本验证的金额。

`GET /api/user/activity` 可带 `include_wallet=true`，在 `budget` 内追加 `walletGranted`、`walletSpent`、`walletRemaining`、`totalRemaining`（均为当前计费币种的主单位）。总可用额按两池原始余额合并后扣除全部在途预留，历史周期超支不会被清零；无限额度的 `totalRemaining` 为 `null`，不可验证的余额标记为 `unavailable`。永久池余额不会随周期重置，也不重复扣除预留。该扩展仅显式开启时返回，保留旧客户端的严格响应形状；当前页面允许缺失永久额度字段，并明确提示未知，不按零余额展示。该余额扩展不改变 CSV 与 Generation 详情形状；收费分配另按下方独立开关协商。

`GET /api/user/activity` 和 `/export.csv` 可独立带 `include_charge_allocation=true`。只有精确的字符串 `true` 开启此扩展，与 `include_wallet` 的账户余额扩展相互独立。JSON明细在有已存字段时追加可选 `chargedWalletCost: number | null`，从数据库decimal严格规范为计费主单位有限非负number；缺失不补零，空白/布尔/非法值保留未知。原有运维字段白名单和服务端用户、Workspace、Key组合条件保持。当前页面主动请求该扩展，仍允许缺少收费分配字段；列表桌面表格、手机卡片及Generation抽屉显示周期分量（总收费减永久池分量）和永久池分量。分配来自已核验列表快照，Generation接口本身仍沿用最小安全投影。两项金额必须可用安全微单位表示、非负且永久池不超总额，且相减后转回主单位须保留原微单位，否则不计算分量。真实零和0.000001保留，极小正数不伪装为零；此信息表示请求记录的收费分配，不是账户余额或预算扣款证明。列表刷新失败时隐藏旧收费结果，权限或作用域改变仍关闭详情与下载。

扩展CSV保持原20列顺序，并在最后追加 `charged_period_cost_<currency>` 和 `charged_wallet_cost_<currency>`，其中币种后缀与已核验计费币种一致。服务端仅在开启扩展时返回 `X-CinaToken-Charge-Allocation: v1`；缺失或不一致分配的两格都为空，已知0写0。新Web按版本确认列数/列名并核对分配与总收费一致，未知版本、无确认额外列、部分空分量、非法金额或不一致结果拒绝下载；无版本头的旧20列CSV仍兼容。未开启扩展的JSON/CSV形状不变，既有1000行限制、逐页相同作用域、BOM/引号转义及表格公式防护继续适用。

`GET /api/user/activity/:generation_id` 使用门户会话而非 Gateway Key，但复用 `/api/v1/generation` 的同一最小权限数据库投影和 core 安全净化规则。查询在 SQL 层同时绑定精确 Generation ID、会话用户和当前 Workspace，并在服务层再次核对不可变 Workspace 快照；非法 ID、跨租户记录和缺少 identity/origin/region/BYOK 证据的旧记录统一返回 404。非美元部署无法真实生成 OpenRouter 的 USD `total_cost` 时，门户仍返回详情并将该字段保留为 `null`，页面费用则使用 Activity 已核验的当前计费币种数值。响应为 `Cache-Control: private, no-store`，仍不包含请求/响应正文、内部路由、凭据或错误诊断。

CSV 导出同样强制当前用户作用域，最多导出 1,000 行，并通过响应头返回实际行数、总数、是否截断和计费币种：

```text
X-CinaToken-Export-Count
X-CinaToken-Export-Total
X-CinaToken-Export-Truncated
X-CinaToken-Billing-Currency
```

导出列中的金额标题带币种后缀（例如 `charged_cost_usd`）；所有单元格均进行 CSV 转义，并中和 `=`, `+`, `-`, `@` 开头的公式输入。页面和接口均返回 `Cache-Control: private, no-store`。

账户预算剩余值按 `max(0, budget_max - budget_spent - budget_reserved_micros / 1,000,000)` 展示。`budget_max = null` 表示无限制；预留只代表尚未结算的并发请求，不是第二份消费账本。Workspace 预算接口返回 `periodStart`、`periodEnd`、`spentUsd`、`reservedUsd` 和 `remainingUsd`，从同一 Guardrail 账本读取；刚创建且尚未物化窗口时，按相同 `budget_charged_micros` 口径从当前周期请求日志读取。成功的零网关费私有 BYOK 不计入 Workspace 预算，这与 Workspace shared spend budget 只约束平台计费支出的语义一致。

---

## Generation 元数据

每个已接收的推理请求都会返回公开 `X-Generation-Id: gen-*`。持有产生该请求的 Gateway Key、且该 Key 仍属于同一用户和 Workspace 时，可查询最小化的 OpenRouter-compatible 元数据：

```http
GET /api/v1/generation?id=gen-...
Authorization: Bearer <USER_API_KEY>
```

`/v1/generation` 兼容 alias 同样可用。已登录的门户用户也可在 `/account/activity` 点击对应请求，页面通过 `GET /api/user/activity/:generation_id` 读取相同的安全投影，无需把 Gateway Key 明文带入浏览器会话。服务端在单条数据库查询中同时约束 Generation ID、用户和当前 Workspace；非法、缺失、跨用户、跨 Workspace，或缺少不可变费用/origin 快照的旧记录统一返回 404。公开 `/api/v1/generation` 仍严格要求可证明的 USD 费用；门户在非美元部署中允许 `total_cost=null`，并使用 Activity 的计费币种金额展示。响应不会加载或返回请求正文、响应正文、Route trace、Provider URL/密钥、内部错误或计价审计。

`latency` 是 Gateway 观测的请求总耗时；`generation_time` 只有在最终选中上游的首个 headers 延迟与正文/流持续时间均可证明时才返回两者之和，否则为 `null`。`native_tokens_*` 只来自对应 Provider 协议的权威 usage 字段，并与 Gateway 归一化的 `tokens_prompt` / `tokens_completion` 分开存储；没有证据时返回 `null`，不会用 0 或归一化值猜测。`provider_responses` 最多保存 32 次上游尝试，只包含公开状态、Route Endpoint ID、公开模型/Provider 名、延迟、服务等级、该次尝试的真实 `is_byok` 事实，以及最终选中响应的公共上游 ID；不会包含 Provider 内部 ID、私有模型名、URL、凭据、指纹或原始错误。超过数量/大小限制或解析失败时整体返回 `null`。

部署当前迁移链前必须应用 D1 `0068_batch_jobs.sql`、PostgreSQL `0067_batch_jobs.sql` 或 MySQL `0064_batch_jobs.sql`。Generation 的旧行不会事后推断新增字段；Batch 数据层存在不代表 Batch API 已开放。

---

## 模型 ID 与路由组（route group）

网关按 `models` 表中的 **模型 ID** 解析路由；客户端通过请求里的 **`model` 字符串**（或 Gemini 路径中的模型段）选择 **计费/供应商通道**（`model_routes.route_group`，如 `default`、`free`）。

### 1. `baseId` 或 `baseId:group`

与 OpenAI 一样传入 `model` 字段（或 Gemini 路径中的模型段），解析规则由 `resolveModelRouting` 实现：

1. **整串命中** `models.id`：视为基础模型 ID；**无显式路由组**，选路时使用 **`default`** 路由组（等价于未写后缀时请求 `baseId:default`）。
2. **整串未命中**：按 **最后一个 `:`** 拆成 `prefix` + `suffix`。若 `prefix` 命中 `models.id`，则 **基础模型** = `prefix`，**显式路由组** = `suffix`（trim 后非空）。

示例：

| 传入 `model` | 基础模型 ID | 显式路由组 / 有效组 |
|--------------|-------------|---------------------|
| `deepseek-v3.2` | `deepseek-v3.2` | 无后缀 → 有效组 **`default`** |
| `deepseek-v3.2:free` | `deepseek-v3.2` | `free` |
| `deepseek-v3.2:default` | `deepseek-v3.2` | `default` |

**注意**：若数据库里存在 **本身含 `:`** 的 `models.id` 且与整串完全一致，会优先按 **整条** 当作模型 ID 匹配，不再拆分。生产环境应避免模型 ID 与 `base:group` 语法冲突。

### 2. 有效路由组与选路

请求使用的 **有效路由组** 为：

- 客户端传入 **`baseId:group`** 且 `group` 非空 → 有效组 = 该 `group`（trim，比较时 **忽略大小写**）。
- 仅传入 **`baseId`**（整串命中 `models.id`）→ 有效组 = **`default`**。

Gateway 会根据 `model_id + route_group + request_protocol + request_operation` 解析 Request Surface：先查精确 operation，再回退迁移生成的 `*` Surface。Surface 指向一个 Route Pool，Proxy 仅在该 Pool 内选择 active Target，并跳过 **disabled / 无 api_key** 的 Provider。Pool 内按 **priority（DESC）分层** + **有效策略 + weight** 做 failover；Pool 策略优先于模型与全局策略。每个 Target 还必须通过显式 adapter 拓扑校验：`passthrough` 仅允许协议与 operation 一致，跨协议的 Images / Audio 请求则必须命中注册表中的转换 adapter。

没有匹配请求入口、活跃上游目标，或没有当前协议可用上游时，返回 **404** `No available route`（`gateway.no_route`，没有可用路由）。选路查询抛错仍为 **502**。完整拓扑、operation 列表与迁移兼容路径见 [route-topology.md](../architecture/route-topology.md)。

模型 **`tags` 不参与**选组或计费。需要限定某一组时，请使用 **`baseId:your_group`**。

**免费 / 零扣费**：路由侧用户计费（Charged cost）= 官方当刻价（目录档 × 模型官方时段倍率）× 路由有效倍率。路由有效倍率 = 有效期内的 `provider_factor`（供应商倍率，缺省及有效期外为 `1`）× 用户侧倍率。无 `schedule.mode` 时用户侧倍率 = `charged_factor` × 命中窗 `factor`（未命中为 1）；`mode: "override"` 时命中窗用窗口 `factor`，未命中用 `charged_factor`。若 `users.charged_cost_factors` 命中该目录模型与本次 route group（具体分组，其次 `"*"`，数字覆盖全部分组），再按 `system_config.USER_CHARGED_COST_FACTOR_MODE` 合成最终用户费用（默认 `multiply` 再乘用户倍率；`min` 取路由有效倍率与用户倍率的较小值；六位四舍五入）；该分组未命中不改金额。若要用户侧不扣费，将路由 **Charged factor**、对应窗口 `factor`、有效期内的 **Provider factor**，或该用户该模型（或该分组）的用户计费倍率设为 `0`。智能体工具不应用用户计费倍率、供应商倍率或模型官方时段。

### 3. 预算校验

除 `GET /v1/me`、`GET /v1/models` 等只读入口外，需要消耗资源的模型与工具请求都会校验 **周期额度 + 永久额度** 的总剩余；Images / Audio / Tools 还会按各自计费模式执行请求前预估。`budget_max` 为 `null` 表示周期不限额；否则总剩余 = `(budget_max − budget_spent) + (wallet_granted − wallet_spent)`。总剩余 ≤ 0 时返回 **403** `Budget exceeded`。因此 **周期上限为 0 但永久额度仍有余额** 的用户可以继续请求（例如 0027 把注册赠额迁入 wallet 后 `budget_max=0`、`wallet_granted=0.5`）。旧规则 `budget_spent >= budget_max` 会把 `0 >= 0` 误判为超额，已废弃。

路由组（`default`、`free` 等）仅影响 **选路与计费快照**（见下文用量日志），**不再**单独绕过预算或走按日免费次数表。订阅或周期型额度使用 User 上的 `budget_max` / `budget_base` / `budget_period`；购买额度、注册赠额等永久加额使用 Admin `POST /api/admin/users/:id/wallet/credit`。`budget_period = 'none'` 只表示周期池不自动重置，不应代替 Wallet 累加购买额度。API Key 仅用于鉴权与归集。

### 4. 请求限流（Key / 用户 RPM）

鉴权后对 **Key 窗口**与 **用户合计窗口**双重执行（先 Key 后 User；Key 已超限则不消耗用户窗口）。两层 JSON 形状相同，当前仅 `rpm`（从当前时刻回溯 60 秒的滚动窗口请求上限，**不是** UTC 自然分钟）：`NULL` / 空对象该层不限，`rpm: 0` 拒绝该层计次请求。两层独立计数，不把用户配置复制到新建 Key。超限返回 **429** `gateway.rate_limited`（含 `Retry-After`，等到该层窗口内有空位），**不区分**是哪一层。计数在代理服务进程 / isolate 内存中，属软上限。

`GET /v1/me` 与 `GET /v1/models` **两层都不计入**。其它 `/v1/*` 会计入（若对应层配置了 `rpm`）。配置入口为管理后台用户详情的用户合计 RPM，以及密钥（Keys）页的单 Key RPM；API 见 [admin.md](./admin.md) 的 `PATCH /admin/users/:id` 与 `PATCH /admin/keys/:id`。

### 5. 用量日志 `api_key_request_logs`

写入的 **`model_id` 为库内基础模型 ID**（不带 `:group` 后缀）；实际选用的 **`route_group`**、`request_protocol` / `request_operation`、`model_surface_id`、`route_pool_id`、`route_target_id`、`upstream_protocol` / `upstream_operation`、`adapter` 与 `route_trace` 会随请求落库。`provider_key_id` / `provider_key_label` / `provider_key_fingerprint` 为历史兼容列名，现对应 **`providers.id` / `providers.name` / fingerprint(`providers.api_key`)**。相对目录标准价的倍率请见 Target 的 **`price_override`**：有效期内的 **`provider_factor`**（供应商倍率，标准价不乘）再乘 **`charged_factor`** / **`metered_factor`**。

### 6. 输出长度（`max_tokens` / `maxOutputTokens`）

- Gateway **不会**根据 D1 **`models.max_tokens`** 改写或截断用户请求；该字段在 `GET /v1/models` 等处仅作**目录/展示参考**，也不能证明任一具体 Provider endpoint 的容量。
- 实际上游请求体由 **`model_routes.custom_params`** 与客户端 JSON **深度合并**得到（实现见 `buildRouteRequestBody`）：**客户端显式提供的字段优先**于路由默认值。
- 客户端显式传入 OpenAI Chat `max_tokens` / `max_completion_tokens`、Responses `max_output_tokens` 或 Anthropic Messages `max_tokens` 时，Gateway 会在 fallback 与全局 endpoint 调度前仅保留当前 verified Endpoint snapshot 的 `max_completion_tokens` 足以覆盖该值的 Route Target；证据过期、subject 漂移、容量未知或不足的 endpoint 不会被调用，所有候选均无法证明时返回 **400**。两个 Chat 字段同时存在时按较大值校验。
- 若客户端不传上述显式输出上限，或使用尚未接入该能力合同的 Gemini `generationConfig.maxOutputTokens`，则保持原行为，由路由 JSON 中的默认值或**上游服务商的 API 默认**决定。
- 运维若希望为某条路由提供默认最大输出，可在该路由的 **`custom_params`** 中配置，例如 OpenAI/Anthropic 顶层 `"max_tokens": 4096`，Gemini 使用嵌套 `"generationConfig": { "maxOutputTokens": 8192 }`。
- **注意**：`custom_params` 和旧 Route `routing_metadata` 都不能单独作为容量证据；具体 endpoint 的可核验上限必须写入已发布且 subject 匹配的 **Endpoint evidence `max_completion_tokens`**。旧 metadata 仅参与漂移检查。Gateway 执行请求前 endpoint 资格过滤，不会替客户端重写或截断输出上限。
- Gateway **不会**根据 D1 **`models.max_tokens`** 改写或截断用户请求；该字段在 `GET /v1/models` 等处仅作**目录/展示参考**。
- 实际上游请求体由 **`model_routes.custom_params`** 与客户端 JSON **深度合并**得到（实现见 `buildRouteRequestBody`）。默认 **客户端显式提供的字段优先**；若该路由信封里 **`force_override.body`** 为 true（管理后台自定义参数请求体旁的「强制覆盖（Force override）」），则 **路由字段优先**。HTTP 头在 **`headers`** 中，由 **`force_override.headers`** 单独控制，见 [Route 默认参数合并](#route-默认参数合并)。Route 未配置的字段还可能继承自 **`providers.custom_params`** 这一层更低优先级的默认值，见 [Provider 级默认参数](#provider-级默认参数)。
- 若客户端不传 `max_tokens`（OpenAI Chat、Anthropic Messages）或不传 `generationConfig.maxOutputTokens`（Gemini），则由路由 JSON 中的默认值或**上游服务商的 API 默认**决定。
- 运维若希望为某条路由提供默认最大输出，可在该路由的 **`custom_params`** 中配置，例如 OpenAI/Anthropic 顶层 `"max_tokens": 4096`，Gemini 使用嵌套 `"generationConfig": { "maxOutputTokens": 8192 }`。
- 若需要在客户端已显式传入时仍强制使用路由值（例如硬封顶 `max_tokens`），在该路由开启强制覆盖。未开启时合并规则仍为客户端优先。

---

## 聊天补全

OpenAI 兼容的聊天补全接口，支持流式输出。

### 请求

```
POST /v1/chat/completions
```

### 请求体

```json
{
  "model": "glm-4",
  "messages": [
    {
      "role": "system",
      "content": "You are a helpful assistant."
    },
    {
      "role": "user",
      "content": "Hello!"
    }
  ],
  "stream": true,
  "temperature": 0.7,
  "max_tokens": 2048
}
```

`model` 可使用 **`baseId`** 或 **`baseId:route_group`**（见上文）。网关会将上游请求的 `model` 替换为路由上的 `provider_model_name`。

Chat Completions、Messages 与 Responses 支持 OpenRouter 兼容的请求级 Provider 选择：

```json
{
  "provider": {
    "order": ["OpenAI", "Azure OpenAI"],
    "only": ["OpenAI", "Azure OpenAI", "Together"],
    "ignore": ["maintenance-provider"],
    "allow_fallbacks": true,
    "require_parameters": true,
    "data_collection": "deny",
    "zdr": true,
    "enforce_distillable_text": true,
    "quantizations": ["fp8", "bf16"],
    "sort": {
      "by": "latency",
      "partition": "model"
    },
    "max_price": {
      "prompt": 2.5,
      "completion": 10
    }
  }
}
```

- 选择器可匹配 Admin 中的 Provider `id`、显示名称或当前 verified Endpoint 的公开 `endpoint_slug`，大小写不敏感。完整 slug（如 `acme/turbo`）只匹配该变体；基础 slug（`acme`）只匹配管理员显式标记 `endpoint_class="standard"` 的 slash 变体。普通请求不会进入 `endpoint_class="service_tier"` 或未分类的历史 slash 变体；完整 slug 可在 `provider.order` / `provider.only` 中显式选择。只有管理员明确分类的 `/flex`、`/fast` 或 `/priority` endpoint 才会参加自动服务等级路由，未知后缀仍保持 exact-only。旧 Route `routing_metadata` 只参与漂移检查，`region` 不充当 endpoint 变体。
- `only` 先建立允许集合，`ignore` 再排除；`order` 覆盖本次请求的 Provider 顺序。
- `allow_fallbacks=false` 且提供 `order` 时，只保留 `order` 明确列出的 Provider/endpoint，并仍可在该有序集合内故障转移；未提供 `order` 时才收敛到首个 Provider。请求级偏好存在时不会被 Provider sticky 绑定改写。
- `provider` 是网关控制字段，转发上游前会被删除。单个列表最多 32 项，单项最长 120 字符。
- `require_parameters=true` 会依据 Route Target 当前 verified Endpoint snapshot 的 `supported_parameters` 硬过滤；证据无效或未声明能力按不支持处理。未显式要求时，`tools`、`response_format` 与 `verbosity` 能力作为软偏好，不会消灭全部 fallback。
- 显式输出 token 上限会依据 Route Target 当前 verified Endpoint snapshot 的 `max_completion_tokens` 硬过滤；目录级 `models.max_tokens`、旧 Route `routing_metadata`、路由默认 `custom_params` 和未知容量都不会被单独当作 endpoint 能力证明。
- `quantizations` 会依据 Route Target 当前 verified Endpoint snapshot 的 `quantization` 硬过滤。支持 `int4`、`int8`、`fp4`、`mxfp4`、`nvfp4`、`fp6`、`fp8`、`mxfp8`、`fp16`、`bf16`、`fp32`、`unknown`。
- `data_collection="deny"` 只接受经过有效证据核验、零保留且禁止训练的 Route Target；`zdr=true` 还要求明确支持 ZDR。未知、过期或证据缺失均 fail closed。
- `enforce_distillable_text=true` 只保留模型 `metadata.distillable_text=true` 的候选；未声明时 fail closed。
- `sort` 接受 `price`、`latency`、`throughput`，也接受带 `by`、`partition="model" | "none"` 和百分位/阈值的对象形式。性能排序使用最近 5 分钟成功请求的有界路由样本；阈值是软偏好，所有路由均未达标时仍保留 fallback。`partition="none"` 会把最多 8 个 fallback model 的 endpoint 放入同一个全局排序与一次 failover 调度链，避免分模型重启调度器改变顺序或重放状态。
- 对 Chat、Responses、Messages、Embeddings 与 Rerank，未显式设置 `provider.sort` 或非空 `provider.order` 时启用默认 Provider 负载均衡：先把当前 Worker 实例最近 30 秒观察到上游可用性失败的 Provider 移到健康候选之后，再以当前 verified Endpoint 的 prompt+completion 用户价为可比价格，对正价格候选按价格平方倒数进行无放回选择，并保留完整 fallback 顺序。免费候选先于付费候选，价格不可证明的候选留在同一健康层末尾；全部价格均为零或均不可证明时保留管理员 Route 策略。显式 `sort`/`order` 会关闭该默认均衡，`only`/`ignore` 等过滤仍先执行。30 秒健康信号是实例内的软排序证据，不冒充全局 uptime 指标；已打开熔断的候选仍由硬门禁跳过。参照 [OpenRouter Provider Routing](https://openrouter.ai/docs/guides/routing/provider-selection)。
- Chat、Responses 与 Messages 支持顶层 `service_tier: null | "auto" | "default" | "fast" | "flex" | "priority"` 以及 `speed: null | "fast" | "standard"`；`service_tier="fast"` 规范化为 `priority`，`auto` 规范化为显式默认层，未实现的 `scale`、非法 speed 和未知值返回 **400**。没有显式 `service_tier` 时，`speed="fast"` 派生 priority 路由；两者都显式提供时各自按原值执行，例如 `speed="standard"` 不会覆盖 `service_tier="priority"`。`priority` 在已核验的 default+priority 池中先尝试 priority，再回落 default，各层按近期吞吐排序；`flex` 有专属 endpoint 时只按价格使用 flex 池，没有 flex endpoint 时恢复标准池及调用方原有排序。模型后缀 `:nitro` 在 default+priority 整体池按吞吐排序，`:floor` 在 default+flex 整体池按价格排序；显式 `service_tier` 覆盖后缀，显式 `provider.order` 取代排序并关闭隐式 variant admission。这些控制字段会在路由前剥离；网关只向 chosen Route 注入权威等级，并且只有当前 verified Endpoint 明确声明 `supported_parameters` 包含 `speed` 时才注入原生 speed，未声明能力的 fallback 不会收到该字段。Chat/Responses 在响应根对象、Messages 在 `usage.service_tier` 返回上游实际等级；三种协议的 `usage.speed` 会规范化为 `fast | standard | null`，缺失时不伪造。若实际等级无法关联到同 Provider、同模型、同 operation 的当前 verified 计价 Endpoint，结算保持 cost-unknown 并使用保守预算上界，而不会猜测等级价格。该能力目前只开放于上述三种文本 operation，参照 [OpenRouter Service Tiers](https://openrouter.ai/docs/guides/features/service-tiers)。
- Chat、Responses 与 Messages 支持 OpenRouter 会话粘性路由。显式 `session_id` 可放在 JSON body 或 `x-session-id` 请求头，body 字段存在时优先；值必须是有效 Unicode 字符串且最多 256 字符，空字符串等同未启用。未提供有效 `session_id` 时依次使用非空 `prompt_cache_key`、首个 `system`/`developer` 消息与首个非系统消息的规范化摘要作为会话键。显式会话在完整成功响应后绑定；隐式会话只有在上游报告 `cache_read_tokens > 0` 且当前 verified Endpoint 的 cache-read 单价低于 prompt 单价时才绑定。绑定采用 10 分钟 inactivity TTL，完整成功访问续期；取消、流错误、目标失效或可重试失败不会错误续期，并按正常候选安全回退。显式 `provider.order` 始终优先并关闭 OpenRouter 会话粘性，其他 Provider 过滤只缩小合格候选。`session_id` 是网关控制字段，会在 Preset、Guardrail 与上游转发之前剥离；Route `custom_params` 也不能重新注入。Embeddings、Rerank、Images generation/edit 与 Audio transcription/speech 仅接受 `x-session-id`（同样最多 256 字符），只用于跨模态 Generation 分组，不创建 Provider sticky；这些接口的 JSON 或 multipart body 出现 `session_id` 会返回 **400**。会话亲和存储只接收租户/模型作用域的 SHA-256 摘要，不保存 `prompt_cache_key` 或消息正文；显式会话原值按用户和 Workspace 权限写入并返回 Generation 快照，且不依赖 USD 定价证据。部署前必须应用三库对应的 `0056`（D1）、`0052`（MySQL）或 `0055`（PostgreSQL）迁移。参照 [OpenRouter Prompt Caching / Session ID](https://openrouter.ai/docs/guides/best-practices/prompt-caching)。
- Chat、Responses、Messages、Gemini text、Embeddings 与 Rerank 的 `max_price` 安全支持 `prompt`、`completion` 与 `request`，比较值来自所选 verified Endpoint 的权威价格、Route charged factor 及同一请求开始时点；阶梯价按最贵配置档执行上限，因此可能保守拒绝，但不会低估。Image 的 verified 按张安全子集支持 `max_price.image`（单张输出价）、`max_price.request`（当前请求的固定 request fee）和 `sort="price"`（按本次完整请求价）；比较与最终计费复用同一 Endpoint、Route charged factor、请求事实及冻结时点，未知价路由不会参与价格排序。Image 的 `prompt`/`completion` 价格维度，以及 Audio/DashScope 的任何 `max_price` 或 `sort=price`，仍会在 dispatch 前返回 **400**。
- `region` 是管理员声明的供应端点位置标签；只开放于 `GET /v1/models?region=eu|us` 的目录发现过滤，不约束实际推理路径，也不构成端到端数据驻留保证。推理请求中的未知 Provider 字段返回 400，不会静默忽略或透传上游。
- Provider 路由决策以脱敏摘要写入请求日志 `route_trace.provider_routing`；默认均衡另外记录 `default_load_balance` 和所选候选的 `provider_recently_degraded`，不包含提示词、价格明细、上游地址或凭据。

Chat Completions 与 Responses 同时支持 OpenRouter 兼容的跨模型 fallback：

```json
{
  "model": "primary/model",
  "models": ["fallback/model-a", "fallback/model-b"],
  "messages": [{ "role": "user", "content": "Hello" }]
}
```

- 只传 `models` 时，数组第一项是主模型；同时传 `model` 与 `models` 时，`model` 先尝试，数组按顺序作为后备。
- 去重后最多 8 个模型。所有模型身份、Request Surface、Route、Provider 偏好和路由策略会在第一次上游调用前完成预检；未知模型始终直接失败。`partition="model"` 下任一候选没有可用路由即失败；`partition="none"` 下可跳过无符合 endpoint 的候选，但所有候选均为空时失败。
- `partition="model"` 时每个模型先完成其 Route Pool 内的 Provider failover，再进入下一个模型；`partition="none"` 时所有符合条件的 endpoint 按请求级全局顺序由同一调度器执行。用户+模型熔断中的候选会被跳过；未知上游结果或禁止重放的失败会终止整条链。
- `models` 与 `provider` 都是网关控制字段，不会发送给上游。成功响应中的 `model`（包括 SSE 事件）会改写为最终使用的 cinatoken 公共模型 ID，不泄露 `provider_model_name`。
- 路由推理的计费只使用最终选中 Route 所绑定的 verified Endpoint 价目与该 Route 的价格倍率；`models.pricing_profile` 仅保留作目录/离线兼容事实，不能替代 Endpoint 运行时证据。`route_trace.model_fallback` 记录原始模型、最终模型、每次候选状态与规范化错误码；不记录上游错误正文、提示词、上游地址或密钥。

### 响应

**非流式响应：**

```json
{
  "id": "chatcmpl-xxx",
  "object": "chat.completion",
  "created": 1705800000,
  "model": "glm-4",
  "choices": [
    {
      "index": 0,
      "message": {
        "role": "assistant",
        "content": "Hello! How can I help you today?"
      },
      "finish_reason": "stop"
    }
  ],
  "usage": {
    "prompt_tokens": 20,
    "completion_tokens": 10,
    "total_tokens": 30
  }
}
```

**流式响应（SSE）：**

```
data: {"id":"chatcmpl-xxx","object":"chat.completion.chunk","created":1705800000,"model":"glm-4","choices":[{"index":0,"delta":{"role":"assistant"},"finish_reason":null}]}

data: {"id":"chatcmpl-xxx","object":"chat.completion.chunk","created":1705800000,"model":"glm-4","choices":[{"index":0,"delta":{"content":"Hello"},"finish_reason":null}]}

data: {"id":"chatcmpl-xxx","object":"chat.completion.chunk","created":1705800000,"model":"glm-4","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}

data: [DONE]
```

### 公开 Web Chat 边界

`https://token.cinaseek.si/chat` 经同源 `POST /api/public/chat` 调用该接口，并强制使用 SSE。BFF 不记录或持久化用户 API Key，直接透传上游响应流并设置 `Cache-Control: no-store, no-transform`。

- 公开 Chat 只展示目录中已发布、支持 OpenAI 协议且输出包含 `text` 的模型；只有 `input_modalities` 包含 `image` 的模型可添加图片。
- 图片会转换为 OpenAI `image_url` Data URL 内容块；只接受 PNG/JPEG/WebP/GIF，单张最多 4 MiB、整段会话最多 4 张且合计最多 8 MiB。BFF 不接受远程图片 URL。
- 助手输出以安全 GFM Markdown 增量渲染，不启用原始 HTML，也不加载模型输出中的远程图片。
- “在本地保存本次对话”默认关闭；启用后 Local Storage 只保存文字记录与模型 ID。API Key 和图片数据始终不持久化。

### 错误响应

分类权威是响应头 `X-OctaFuse-Error-Code`，完整清单见 [代理服务错误码](./error-codes.md)。

| 场景 | HTTP | 示例 `error` |
|------|------|----------------|
| 请求体非法 JSON | 400 | `Invalid JSON body` |
| 缺少 `model` | 400 | `Missing model` |
| Provider 偏好格式非法、字段不支持或无匹配路由 | 400 | `Unsupported provider preference: ...` / `No configured route matches ...` |
| `/v1/images/edits` Content-Type 非 `multipart/form-data` | 400 | `Unsupported Content-Type for /v1/images/edits: expected multipart/form-data, got "…"` |
| `/v1/images/edits` multipart 解析失败 | 400 | `Invalid multipart body` |
| 预算超限 | 403 | `Budget exceeded` |
| 模型不存在 | 404 | `Model not found` |
| 没有可用路由（模型存在，但当前入口无匹配请求入口 / 活跃上游目标 / 协议可用上游） | 404 | `No available route`（`gateway.no_route`） |
| 路由解析失败等 | 502 | 具体错误信息 |

Images 入参校验失败会打结构化 `console.warn('[Gateway Images] request rejected', …)`（含 `contentType` / `bodyKeys` / `hasModel` 等，**不含** prompt / 图片字节）。Proxy 另有通用 4xx 短错误体日志 `[Gateway] client error response`。

### 示例

**非流式请求：**

```bash
curl http://localhost:8787/v1/chat/completions \
  -H "Authorization: Bearer sk-xxx..." \
  -H "Content-Type: application/json" \
  -d '{
    "model": "glm-4",
    "messages": [
      {"role": "user", "content": "Say hello in 3 languages"}
    ]
  }'
```

**指定 free 路由组：**

```bash
curl http://localhost:8787/v1/chat/completions \
  -H "Authorization: Bearer sk-xxx..." \
  -H "Content-Type: application/json" \
  -d '{"model":"deepseek-v3.2:free","messages":[{"role":"user","content":"hi"}]}'
```

---

## Responses

OpenAI Responses 兼容入口，支持非流式 JSON 与 `stream=true` 的 typed SSE。上游必须配置 `openai.responses` 请求入口，并使用同协议 `passthrough`。流式 `data:` 事件若缺少顶层 `sequence_number`，网关会按本次连接注入递增整数（从 0 起）；上游已带该字段的事件原样转发。

### 请求

```
POST /v1/responses
```

### 请求体

```json
{
  "model": "gpt-4.1",
  "input": [
    { "role": "user", "content": "Hello" }
  ],
  "stream": true,
  "store": false
}
```

`model` 可使用 **`baseId`** 或 **`baseId:route_group`**（见上文）。网关会将上游请求的 `model` 替换为路由上的 `provider_model_name`，其余字段默认原样透传。

`previous_response_id` 仅在单一模型、单一上游目标（或不会切换目标的路由池）下透传。多模型 fallback 或多目标无法保证回到同一上游时返回 **409** `responses.state_route_unavailable`。当前不提供 Conversations、background retrieve/cancel 或 Chat ↔ Responses 转换。

### 示例

```bash
curl http://localhost:8787/v1/responses \
  -H "Authorization: Bearer sk-xxx..." \
  -H "Content-Type: application/json" \
  -d '{
    "model": "gpt-4.1",
    "input": [{"role": "user", "content": "Hello"}],
    "store": false
  }'
```

---

## Anthropic Messages 兼容接口

Anthropic 兼容入口，支持 `messages` 与流式。正式路径只有 `POST /v1/messages`。

另外两条路径是给 SoloEnt Agent 历史版本用的临时别名，不是公开接口，后续要删：

| 路径 | 只服务 |
|------|--------|
| `POST /messages` | SoloEnt Agent 0.18.0–0.18.5，且登录态里的 Anthropic 地址不带 `/v1` |
| `POST /v1/v1/messages` | SoloEnt Agent 0.17.x，且 2026-09-17 之后签发的登录态把 Anthropic 地址写成了 `{root}/v1` |

0.18.6 起 SoloEnt Agent 用网关根地址自己拼 `/v1`，只请求 `POST /v1/messages`。等 0.17.x 与 0.18.0–0.18.5 退出、这些版本的插件 JWT（30 天）过期后，删除上述两条路径，以及 `isAnthropicMessagesPath` 里对应的别名判断。

### 请求

```
POST /v1/messages
```

### 请求体示例

```json
{
  "model": "claude-3-7-sonnet",
  "max_tokens": 1024,
  "messages": [
    { "role": "user", "content": "Write a haiku about coding." }
  ],
  "stream": true
}
```

`model` 同样支持 `baseId:route_group`；仅 **Anthropic**（`upstream_protocol = anthropic`）路由会参与转发。

Messages 支持 Anthropic/OpenRouter 的 `fallbacks` 形式：

```json
{
  "model": "primary/model",
  "fallbacks": [
    { "model": "fallback/model-a" },
    { "model": "fallback/model-b" }
  ],
  "max_tokens": 1024,
  "messages": [{ "role": "user", "content": "Hello" }]
}
```

`fallbacks` 最多 3 项，每项只能包含 `model`；带 `max_tokens`、`thinking` 等逐次覆盖会返回 400。Messages 也接受共享的 `models` 数组形式，但 `fallbacks` 与 `models` 不得同时出现。Provider 选择、预检、最终模型响应改写、计费与 `route_trace.model_fallback` 语义与 Chat Completions 相同。

### 认证示例

```bash
curl http://localhost:8787/v1/messages \
  -H "x-api-key: sk-xxx..." \
  -H "anthropic-version: 2023-06-01" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "claude-3-7-sonnet",
    "max_tokens": 512,
    "messages": [{"role":"user","content":"hello"}]
  }'
```

> 网关会按 `request_protocol = anthropic` 记录用量与计费。

---

## Gemini 兼容接口

Gemini 兼容入口，支持 `generateContent` 与 `streamGenerateContent`。

### 请求

```
POST /v1beta/models/:modelAction
```

其中 `:modelAction` 格式为 **`{modelSegment}:{generateContent|streamGenerateContent}`**，`modelSegment` 为传给 `resolveModelRouting` 的原始字符串（可为 **`baseId`** 或 **`baseId:routeGroup`**）。解析时以 **最后一个 `:`** 为界，后缀必须是 `generateContent` 或 `streamGenerateContent`。

示例：

- `gemini-2.5-pro:generateContent`
- `deepseek-v3.2:free:streamGenerateContent` → 模型段 `deepseek-v3.2:free` → 基础 `deepseek-v3.2`、显式组 `free`

### 请求体示例

```json
{
  "contents": [
    {
      "role": "user",
      "parts": [{ "text": "Explain recursion in one paragraph." }]
    }
  ],
  "generationConfig": {
    "maxOutputTokens": 1024
  }
}
```

### 认证示例

```bash
curl "http://localhost:8787/v1beta/models/gemini-2.5-pro:generateContent?key=sk-xxx..." \
  -H "Content-Type: application/json" \
  -d '{
    "contents": [{"role":"user","parts":[{"text":"hello"}]}]
  }'
```

**流式：**

```bash
curl "http://localhost:8787/v1beta/models/gemini-2.5-pro:streamGenerateContent?key=sk-xxx..." \
  -H "Content-Type: application/json" \
  -d '{"contents":[{"role":"user","parts":[{"text":"Write a short poem"}]}]}'
```

> 网关会按 `request_protocol = gemini` 记录用量与计费；仅 **Gemini** 协议路由参与转发。

### 图片模型

官方图片模型与上面的文本入口相同。目录模型输出模态含 `image` 时，网关按图片 token 计费，响应图片在 `candidates[].content.parts[].inlineData`。`thought: true` 的图片不计入成功张数。没有非 thought 图片、客户端取消和网关超时都不扣费。详见 [Gemini 原生生图](../architecture/gemini-image.md)。

```bash
curl "http://localhost:8787/v1beta/models/gemini-3.1-flash-image:generateContent?key=sk-xxx..." \
  -H "Content-Type: application/json" \
  -d '{
    "contents": [{"role":"user","parts":[{"text":"a red apple on a white background"}]}],
    "generationConfig": {
      "responseModalities": ["TEXT", "IMAGE"],
      "imageConfig": {"aspectRatio": "1:1", "imageSize": "1K"}
    }
  }'
```

流式把 action 换成 `streamGenerateContent`。调试台只发非流式 `generateContent`。

### 上游 Provider `endpoints`（Gemini 多入口：Developer / Vertex Express / 项目级 Vertex）

Admin 中 Provider 的权威配置为 **`providers.endpoints`** JSON（迁移 `0011_provider_endpoints`）。Gemini 协议优先写：

```json
{ "gemini": { "base": "https://generativelanguage.googleapis.com/v1beta/models" } }
```

`base` 须配置到 **`{model}` 之前**的完整路径前缀（网关不再自动补 `/v1beta/models`）；出站由 `resolveUpstreamEndpoint` 派生为 `{base}/{upstreamModel}:{action}`。非标准厂商优先配置统一模板：

```json
{
  "gemini": {
    "endpoints": {
      "models.generate": "https://example.com/v1beta/models/{model}:{action}"
    }
  }
}
```

`models.generate` 模板必须同时包含 **`{model}`** 与 **`{action}`**，一次配置覆盖 `generateContent` 和 `streamGenerateContent`。旧的 `generateContent` / `streamGenerateContent` 独立模板仍可读写以兼容历史数据；运行时优先级为 `models.generate` → 对应旧 action 模板 → `base` 派生。新配置不应继续拆成两个旧键。

**客户端入口**始终为 `POST /v1beta/models/...`（与 `@google/genai` SDK 兼容）。

| 接入风格 | 示例 `endpoints.gemini.base` | 网关出站 URL 形态 |
|----------|------------------------------|-------------------|
| Developer API | `https://generativelanguage.googleapis.com/v1beta/models` | `{base}/{upstreamModel}:{action}?key=` |
| Vertex AI Express（API Key） | `https://aiplatform.googleapis.com/v1/publishers/google/models` | `{base}/{upstreamModel}:{action}?key=` |
| Vertex AI（项目级 · Bearer） | `https://aiplatform.googleapis.com/v1/projects/{PROJECT}/locations/{LOCATION}/publishers/google/models` | `{base}/{upstreamModel}:{action}` + `Authorization: Bearer` |
| Vertex 兼容聚合（Bearer） | 写到 `{model}` 前，并设 `auth: "bearer"` | `{base}/{upstreamModel}:{action}` + `Authorization: Bearer` |
| 自定义反代 / 其他前缀 | 按上游文档写到 `{model}` 前 | 由 `auth` 决定，省略则为 `?key=` |

- **`upstreamModel`** 来自路由的 `provider_model_name`（裸模型名，如 `gemini-2.5-flash`），与客户端路径中的 `modelSegment`（可含 `:route_group`）独立。
- 仅配置裸 host（如 `https://generativelanguage.googleapis.com`）会在出站时报错。
- Vertex Express 与 Developer API 的请求体、响应体、SSE、`usageMetadata` 一致。
- **项目级 Vertex** 没有免 `project` / `location` 的通用 Gemini 前缀；`locations/global` 仍须带项目 ID。凭证栏粘贴 **GCP 服务账号 JSON**（`"type": "service_account"`）；网关换成 OAuth access token 后，OpenAI 与原生 Gemini 都走 `Authorization: Bearer`。不要把服务账号 JSON 或 Vertex API Key 塞进 `?key=`。Express 的 Vertex API Key 只覆盖原生 Gemini。
- 官方 **OpenAI Chat Completions** 不走 `endpoints.gemini`，而走 `endpoints.openai`：`https://aiplatform.googleapis.com/v1/projects/{PROJECT}/locations/{LOCATION}/endpoints/openapi/chat/completions`。Express Mode 没有这条 OpenAI 端点。生图走 chat `modalities`，不要配 `/images/generations`。OpenAI 协议的 `provider_model_name` 若缺少 `google/`，出站时会自动补上（原生 Gemini 不加）。
- 出站鉴权只认 `endpoints.gemini.auth`：`query-key`（`?key=`）或 `bearer`（`Authorization`）；省略则为 `query-key`。服务账号会强制 Bearer。任意 Vertex 兼容上游在供应商上选 Bearer 即可，不必改核心代码。

权威配置为 **`providers.endpoints`**（迁移 **`0012`** 已删除 `base_url_*` 三列）。Gemini 须在 Admin 或 API 中把 `endpoints.gemini.base` 配到 `{model}` 之前的完整路径前缀（见上表）。

---

## 获取模型列表

OpenAI 兼容的模型列表接口。返回网关中 **至少有一条活跃路由** 的模型（模型集合全量可见，不按 API Key 过滤）。`model_info.discounts` 会按 route group 叠该 Key 所属用户的 `charged_cost_factors`（具体分组，其次 `"*"`，数字覆盖全部分组）；某个分组未命中时与公开目录倍率一致。本接口与 `GET /v1/me` 一样不计入 Key / 用户 RPM，额度用尽时仍可访问。

面向 Chat Completions / Agent 的默认行为：**仅返回 LLM**（排除 Embeddings、Rerank、文生图与独立 Audio endpoint 模型；多模态「看图」LLM 仍会返回）。Embedding 模型请使用 `GET /v1/embeddings/models`、`kind=embedding` 或 `output_modalities=embeddings`；Rerank 模型使用 `output_modalities=rerank` 查询并调用 `POST /v1/rerank`；文生图模型（如 `gpt-image-2`）请使用 `POST /v1/images/*` 或 `kind=image`；ASR/TTS 模型请使用 `kind=audio`（调用入口分别为 `/v1/audio/transcriptions` 与 `/v1/audio/speech`）；`kind=all` 不过滤。
面向 Chat Completions / Agent 的默认行为：**仅返回 LLM**（排除文生图、ASR 与 TTS；多模态「看图」LLM 仍会返回）。文生图模型（如 `gpt-image-2`）请使用 `POST /v1/images/*` 或 `kind=image`；语音转写与语音合成请使用 `POST /v1/audio/transcriptions`、`POST /v1/audio/speech` 或 `kind=audio`（与管理后台 Kind 一致，同时包含 ASR 与 TTS）；`kind=all` 不过滤。没有单独的 `kind=tts` / `kind=speech`。

`model_info.inbound` 是**请求入口**（`protocol` + `operation`），按当前可见路由列出 LLM 文本入口以及文生图 / ASR / TTS operation。它们不是 `GET /catalog/models` 的上游 `protocols`。公开目录的 `inbound` 与此同形。选哪条入口以及思考档位仍由客户端维护，本接口不返回 `thinking_config`。

### 请求

```
GET /v1/models
```

可选查询参数：

| 参数 | 说明 |
|------|------|
| `route_groups` | CSV，大小写不敏感。未传 → 默认 `default,free`；传入后仅保留匹配的 group（无匹配则该模型不出现） |
| `kind` | `llm`（**默认**）仅文本/多模态 LLM；`embedding`（兼容 `embeddings`）仅向量模型；`image` 仅文生图；`audio` 包含 ASR/TTS Audio endpoint 模型；`all` 不过滤 kind。非法值回退为 `llm` |
| `output_modalities` | CSV 输出模态筛选，如 `embeddings`、`text,image`；`all` 或未传表示不额外过滤 |
| `region` | 仅接受 `eu` 或 `us`（大小写不敏感）；筛选具有对应管理员声明供应端点位置的模型和 `route_groups`。其它值（含空值）返回 **400** |

`region` 仅用于**目录发现 / 供应端点位置**过滤。它不固定后续推理使用的 Route Target，不覆盖 Provider failover，不保证请求、日志、数据库或上游推理的数据驻留；需要合规驻留时必须使用另行核验的部署与路由策略。

### 响应

```json
{
  "data": [
    {
      "id": "glm-4",
      "object": "model",
      "owned_by": "octafuse",
      "model_info": {
        "display_name": "GLM-4",
        "vendor": "zhipu",
        "tags": ["pro", "general"],
        "route_groups": ["default", "free"],
        "context_window": 128000,
        "max_tokens": 4096,
        "pricing_profile": {
          "tiers": [
            {
              "upto": null,
              "label": null,
              "input_price": 0.01,
              "output_price": 0.01,
              "cache_read_price": null,
              "cache_write_price": null
            }
          ]
        },
        "input_price": 0.01,
        "output_price": 0.01,
        "input_modalities": ["text", "image", "file"],
        "output_modalities": ["text"],
        "released_at": "2024-06-05",
        "endpoint_slugs": ["zhipu/default", "zhipu/turbo"],
        "regions": ["eu", "us"],
        "inbound": [{ "protocol": "openai", "operation": "chat" }],
        "discounts": {
          "default": {
            "timezone": "Asia/Shanghai",
            "kind": "flat",
            "schedule_mode": "multiply",
            "route": { "priority": 10, "weight": 1 },
            "current": { "catalog_factor": 1, "route_factor": 0.7, "composite_factor": 0.7 },
            "windows": [{ "catalog_factor": 1, "route_factor": 0.7, "composite_factor": 0.7 }]
          }
        },
        "metadata": {}
      }
    }
  ],
  "object": "list"
}
```

### model_info 字段说明

| 字段 | 类型 | 描述 |
|------|------|------|
| `display_name` | string \| null | 模型显示名称 |
| `vendor` | string | 模型供应商标识，如 `openai`、`anthropic`、`google`。为空或仅空白时返回 `other`（与 Catalog 对齐；列缺省为 `other`） |
| `tags` | string[] | 运营维护的展示标签，如 `["pro", "general"]`（**仅展示/目录元数据**，不参与自动选组或计费公式）。不再注入 `Discount.*`；折扣以 `discounts` 为准 |
| `route_groups` | string[] | 当前模型下 **活跃路由** 的去重 `route_group` 列表，供客户端构造请求中的 `baseId:group` |
| `context_window` | number \| null | 上下文窗口大小（token 数） |
| `max_tokens` | number \| null | 目录/展示用参考（常见最大输出能力）；**转发时不用于截断**，实际输出上限见上文「输出长度」 |
| `pricing_profile` | object \| null | 解析后的模型主定价（与 Catalog 同形：`{ "tiers": [ { "upto", "label", "input_price", "output_price", … } ], "schedule"?: [ { "start", "end", "factor", "days"? } ] }`）；非法 JSON 为 `null`。**末档 `upto` 为 `null` 表示开放上界**；完整阶梯与 cache 价以此为准。可选 `schedule` 为官方分时倍率（时区为 `BUSINESS_TIMEZONE`，不写入 JSON） |
| `input_price` | number \| null | **兼容展示**：由 `pricing_profile` 派生（取各档中 **最低** `input_price` 所在档的输入价，**不含**官方时段）；无合法 profile 时为 `null` |
| `output_price` | number \| null | **兼容展示**：与上档同行的输出价（$/1M），同样不含官方时段 |
| `input_modalities` | string[] \| null | 支持的输入模态（OpenRouter 风格）：`text`、`image`、`audio`、`video`、`file`；客户端可据此限制附件类型 |
| `output_modalities` | string[] \| null | 支持的输出模态：`text`、`image`、`embeddings`、`audio`、`video`、`rerank`、`speech`、`transcription`；独立 TTS/ASR 应分别使用 `speech`/`transcription`，不再伪装成通用 `audio`/`text` |
| `released_at` | string \| null | 模型发布日期（`YYYY-MM-DD`） |
| `endpoint_slugs` | string[] | 当前查询所含活动 Route Target 的去重公开端点 slug；不包含 target ID、上游 URL 或凭据 |
| `regions` | string[] | 当前查询所含端点的管理员声明位置标签；仅用于发现，不是数据驻留声明 |
| `discounts` | object | 按 `route_group` 派生的前台折扣。每个 group 含 `kind`（`flat` / `schedule`）、`timezone`、`schedule_mode`、代表路由的 `priority`/`weight`、`current` 当刻窗口，以及 `windows[]`（`catalog_factor` × `route_factor` = `composite_factor`）。代表路由取该 group 下 active 路由中 `priority` 最大、同层 `weight` 最大的一条；两者仍并列时取当刻 `composite_factor` 最小（折扣最大）的一条，倍率也相同则保持列表原顺序。官方或路由时段未覆盖的钟点会补 `catalog_factor=1` 的兜底窗（含带 `days` 的工作日高峰：工作日空隙与周末整日都会补），因此仅工作日高峰、倍率相同的官方窗不会被压成 `kind: flat`。若该用户配置了该目录模型的 `charged_cost_factors`，再按 route group 查找（具体分组，其次 `"*"`，数字覆盖全部分组）并按 `USER_CHARGED_COST_FACTOR_MODE` 叠进 **`route_factor`** 后重算 `composite_factor`（`multiply` 为路由 × 用户；`min` 取较小 Charged；`catalog_factor` 不变）。该分组未命中时与 `GET /catalog/models` 倍率一致 |
| `inbound` | object[] | **请求入口**（客户端可打的公开路径）：`{ protocol, operation }`。聚合当前可见 `route_groups` 下 active 请求入口：LLM 文本为 `openai.chat`、`openai.responses`、`anthropic.messages`、`gemini.models.generate`；图 / 音频为 `openai.images.generations`、`openai.images.edits`、`openai.audio.transcriptions`、`openai.audio.speech`。不含 DashScope、MiniMax、ElevenLabs、火山方舟的原生透传入口。`operation=*` 在同协议没有精确入口时展开为该协议默认文本 operation（OpenAI → `chat`，Anthropic → `messages`，Gemini → `models.generate`）；同协议已有精确入口（含图 / 音频）时不再展开。列表按稳定顺序去重（LLM 文本在前，`responses` 排在 `chat` 前，随后为图 / 音频），**不是**推荐入口；选哪条由客户端决定。与 `GET /catalog/models` 的 `protocols`（**上游协议**）不同：Chat 与 Responses 都是 `openai`，必须看 `operation` |
| `metadata` | object \| undefined | 扩展元数据 |

传入 `region` 时，响应顶层还会返回 `region_filter`，其中 `scope="provider_endpoint_location_discovery"` 且 `inference_data_residency_guaranteed=false`，用于防止客户端把目录过滤误解为推理驻留承诺。

### 示例

```bash
# Agent / Chat：默认仅 LLM
curl http://localhost:8787/v1/models \
  -H "Authorization: Bearer sk-xxx..."

# 仅文生图
curl "http://localhost:8787/v1/models?kind=image" \
  -H "Authorization: Bearer sk-xxx..."

# 仅 Embeddings
curl "http://localhost:8787/v1/models?kind=embedding" \
  -H "Authorization: Bearer sk-xxx..."

# 全部 kind
# 音频：ASR 与 TTS
curl "http://localhost:8787/v1/models?kind=audio" \
  -H "Authorization: Bearer sk-xxx..."

# 全部 kind（再按定价 / 模态 / inbound 自行筛选）
curl "http://localhost:8787/v1/models?kind=all" \
  -H "Authorization: Bearer sk-xxx..."

# 仅发现管理员标记为 EU 供应端点位置的模型/通道（不是推理驻留保证）
curl "http://localhost:8787/v1/models?region=eu" \
  -H "Authorization: Bearer sk-xxx..."
```

---

## Embeddings

OpenAI / OpenRouter 兼容的向量生成接口。两个端点均要求用户 Gateway API Key，并且只发现或调用存在活动 OpenAI `embeddings` Request Surface 的模型。模型目录是全局能力目录，不读取或返回其他用户/Workspace 的资源。

### 创建向量

```http
POST /v1/embeddings
Authorization: Bearer sk-xxx...
Content-Type: application/json
```

请求体：

| 字段 | 必填 | 说明 |
|------|------|------|
| `model` | 是 | 网关模型 ID，最多 240 字符 |
| `input` | 是 | 非空字符串、字符串数组、token ID 数组、token ID 二维数组或对象数组；批量最多 2048 项，容器内不可混用类型 |
| `dimensions` | 否 | 正整数；是否生效由上游模型决定 |
| `encoding_format` | 否 | `float` 或 `base64` |
| `input_type` | 否 | 1–128 字符的上游用途提示 |
| `user` | 否 | 最多 512 字符；只转发，不写入请求日志 |

`stream: true` 会返回 400；本端点不支持流式 Embeddings。响应保持 OpenAI 列表形状，并把上游 `model` 改写回公开网关模型 ID：

```json
{
  "object": "list",
  "data": [{ "object": "embedding", "index": 0, "embedding": [0.012, -0.034] }],
  "model": "text-embedding-3-small",
  "usage": { "prompt_tokens": 8, "total_tokens": 8 }
}
```

```bash
curl -sS "$GATEWAY_URL/v1/embeddings" \
  -H "Authorization: Bearer $USER_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model":"text-embedding-3-small","input":["first document","second document"],"encoding_format":"float"}'
```

### 获取 Embedding 模型

```http
GET /v1/embeddings/models
Authorization: Bearer sk-xxx...
```

返回 OpenRouter 风格的模型数组，包括 `architecture`、每 token `pricing.prompt`、`supported_parameters`、`top_provider` 与详情链接。只有 `output_modalities` 包含 `embeddings` 且具备活动 Embeddings Surface 的模型会出现。查询在数据库内按活动 Route、Route Pool 和 Request Surface 收敛，不读取完整 Route 集合；最多发布 1000 个模型，并额外读取一个溢出哨兵。超过该上限时返回 `503 embedding_model_catalog_too_large` 与 `Retry-After: 60`，不会返回不完整目录。

### 安全、预算与故障转移

- 请求 Guardrail、Workspace/User/API Key scope、Provider allowlist 与 ZDR 约束在上游调用前执行；向量响应不执行文本输出过滤。
- 普通预算和 Guardrail 预算使用 `context_window × input 项数` 作为保守输入 token 上界，最终按上游 `usage.prompt_tokens` 结算，输出 token 费用恒为 0。
- 请求日志不保存 `input`、`user` 或向量 `data`，只记录输入数量和容器类型。
- 同一模型内支持 Provider failover；但上游已接受且响应过大、响应体读取失败或客户端中止导致上游结果未知时禁止重放，避免重复调用和重复计费。

---

## Rerank

OpenRouter 兼容的相关性排序接口。`POST /v1/rerank` 与 `POST /api/v1/rerank` 均要求用户 Gateway API Key；模型必须声明 `output_modalities=["rerank"]`，并配置 active 的 OpenAI `rerank` Request Surface、可调用 Route Target 与当前 verified Endpoint。

```http
POST /v1/rerank
Authorization: Bearer sk-xxx...
Content-Type: application/json
```

请求体：

| 字段 | 必填 | 说明 |
|------|------|------|
| `model` | 是 | 网关 Rerank 模型 ID，最多 240 字符 |
| `query` | 是 | 查询字符串 |
| `documents` | 是 | 1–2048 个字符串，或包含 `text` / `image` 的对象；图片只接受无凭据的 HTTP(S) URL 或 `data:image/*;base64,...` |
| `top_n` | 否 | 至少为 1 的安全整数 |
| `provider` | 否 | 与其它推理入口相同的 OpenRouter Provider 路由偏好 |

Rerank 不支持流式输出，也不接受 body `session_id`、`models` 或 `fallbacks`；跨 Generation 分组可用最多 256 字符的 `x-session-id`。请求体最多 8 MiB，成功响应最多 16 MiB。响应只发布公开 Generation ID、网关模型 ID、安全 Provider 名、排序结果与经白名单验证的可选 usage：

```json
{
  "id": "gen-...",
  "model": "cohere/rerank-v3.5",
  "provider": "Cohere",
  "results": [
    { "index": 1, "relevance_score": 0.97, "document": { "text": "..." } }
  ],
  "usage": { "search_units": 1, "total_tokens": 128, "cost": 0.001 }
}
```

网关验证结果索引唯一且不越界、分数有限，并按分数降序规范化。响应中的 `document` 不采信 Provider 回显，而是从 Guardrail 处理后的实际上游请求按索引重建，只保留 `text` / `image`。请求日志同样不保存 query 或文档内容，只保存数量与 text/image/multimodal 分类计数。

预算准入按 `context_window × documents.length` 作为保守输入上限、输出 token 为 0，并包含 verified Endpoint 的固定 request fee。Provider usage 缺失时按未知成本保留预留上界；已经收到 2xx 后若 JSON、schema、usage 或大小非法，返回脱敏 typed 502 且禁止故障转移重放。模型可通过匿名目录 `GET /api/v1/models?output_modalities=rerank` 发现；默认 text 目录不会混入 Rerank 模型。

```bash
curl -sS "$GATEWAY_URL/v1/rerank" \
  -H "Authorization: Bearer $USER_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model":"cohere/rerank-v3.5","query":"best database","documents":["PostgreSQL","Redis"],"top_n":1}'
```

---

## 公开模型目录（Catalog Discovery）

### OpenRouter-shaped Models API

匿名 `GET /api/v1/models` 是 OpenRouter 兼容的模型发现面，只发布存在 active Route、verified/未过期/subject 匹配 Endpoint，且该 Route 的 exact upstream operation 已有对应能力证据的模型。`output_modalities` 采用 OpenRouter 语义：未传时默认 `text`；可传逗号分隔的 `text,image,embeddings,audio,video,rerank,speech,transcription`，或单独传 `all`。`supported_parameters` 要求模型同时具备所列 verified Endpoint 参数；`context` 设置至少为 1 的最小上下文，未知上下文不会误入结果；`model_authors` 精确匹配 canonical model slug 的作者段。

`category` 接受官方分类 `programming`、`roleplay`、`marketing`、`marketing/seo`、`technology`、`science`、`translation`、`legal`、`finance`、`health`、`trivia`、`academia`，只匹配模型 tags 或 `metadata.category/categories` 中的显式白名单事实；不会从名称或描述猜测分类。`arch` 只匹配 `metadata.architecture` 或 `metadata.model_family` 的显式值。`distillable=true|false` 以 `metadata.distillable_text === true` 为唯一肯定事实，`false` 排除显式可蒸馏模型。`min_age_days` / `max_age_days` 按 `released_at` 到当前安全目录快照生成时刻的完整天数筛选；缺失、非法或未来日期不会通过年龄筛选。公开 DTO 的 `architecture.tokenizer` 与 `architecture.instruct_type` 也只从同名 metadata 字段做长度和控制字符校验后发布，任意其他 metadata 不会进入该 DTO。

`min_price` / `max_price` 按输入 Token 的 USD/百万 Token 筛选，`min_output_price` / `max_output_price` 按输出 Token 的 USD/百万 Token 筛选；所有价格参数必须是非负有限数，同一维度的最小值不能大于最大值。任何价格条件都会排除缺少可证明 Token 单价的模型，按字符或按秒计费的 Audio 价格不会被误当作每百万 Token 价格。

`sort` 支持 `newest`、`context-high-to-low`、`pricing-low-to-high`、`pricing-high-to-low`、`throughput-high-to-low`、`latency-low-to-high`、`most-popular` 和 `top-weekly`。后两个值语义相同：按当前 UTC 日及前六个 UTC 日的输入+输出总 Token 降序；每个模型至少需要 20 个聚合请求样本，低于门槛或总量不安全的模型稳定排在末尾，内部周总量不进入公开 Model DTO。价格排序使用公开主 Endpoint 的输入/输出每百万 Token 价格算术平均值；缺少可比较 Token 价格的模型稳定排在末尾。官方 Models 概览另描述了包含 request/web-search 的加权价格，但未公开权重，因此当前实现不声称覆盖该加权扩展。两个性能排序使用最近 30 分钟内达到隐私样本门槛的 Endpoint p50，分别取模型所有可发布 Endpoint 中的最高吞吐量或最低首 Token 延迟，缺少合格证据的模型同样稳定排在末尾。未知值、空列表、重复参数、重复列表项、相反的年龄/价格上下界以及把 `all` 与其它值混用都会在读取目录前返回 400。

匿名 `GET /api/v1/models/count` 返回 `{ "data": { "count": number } }`，并复用同一个安全目录快照；它按官方合同只接受同语义的 `output_modalities`，默认统计 text 输出模型，其他查询参数在目录读取前返回 400。

匿名 `GET /api/v1/model/{author}/{slug}` 按完整 canonical slug 返回与列表一致的单个 Model DTO。当前只做精确查找：不存在、未发布或尚未实现的 alias 统一返回 404；未知 query 在目录读取前返回 400。成功响应与列表共享证据到期上限，路径级请求受公共目录限流保护。

```bash
# 默认只发现 text 输出模型
curl https://api.token.cinaseek.si/api/v1/models

# 发现具备可调用、可计价 verified audio.speech Route 的 TTS 模型
curl "https://api.token.cinaseek.si/api/v1/models?output_modalities=speech"

# 发现语音转写模型
curl "https://api.token.cinaseek.si/api/v1/models?output_modalities=transcription"

# 按近期可发布 Endpoint 的 p50 吞吐量排序
curl "https://api.token.cinaseek.si/api/v1/models?sort=throughput-high-to-low"

# 按最近七个 UTC 日的输入+输出总 Token 排序（top-weekly 为同义值）
curl "https://api.token.cinaseek.si/api/v1/models?sort=most-popular"

# 输入不超过 $1/百万 Token、输出不超过 $3/百万 Token，并按价格从低到高
curl "https://api.token.cinaseek.si/api/v1/models?max_price=1&max_output_price=3&sort=pricing-low-to-high"

# 只发现显式标记为 GPT 架构、可蒸馏且至少发布 30 天的编程模型
curl "https://api.token.cinaseek.si/api/v1/models?category=programming&arch=gpt&distillable=true&min_age_days=30"

# 统计所有输出模态的已发布模型
curl "https://api.token.cinaseek.si/api/v1/models/count?output_modalities=all"

# 精确读取单个已发布模型
curl "https://api.token.cinaseek.si/api/v1/model/deepseek/deepseek-chat"
```

独立 TTS/ASR 的 `context_length` 在没有 token 上下文事实时按 OpenRouter 合同返回 `0`。旧目录行若仍以 `audio`/`text` 表示 TTS/ASR，但 legacy 计费模式能确定唯一类型，公开边界会只读归一化为 `speech`/`transcription`；不会要求先批量改写生产数据。按字符或按秒端点把单位价格投影到 `pricing.prompt`，并返回 `pricing.completion = "0"`；token meter 则只投影 Endpoint 中经过核验的五维 token 单价。一个公开 Endpoint 聚合多个可调用 Audio operation 时，只有这些 operation 的投影价格完全一致才会发布，否则 fail closed。端点详情中的 CinaToken `audio_capabilities` 扩展只包含当前绑定 Route 实际可调用的 operation，不会暴露未绑定能力、上游 URL、凭据或证据记录。

当一个模型有多个不同价格的公开 Endpoint 时，管理员必须在模型编辑弹窗的“公开目录主供应端点”区域显式选择 Model DTO 的公开主 Endpoint；该操作不会改变实际推理路由，价格也不会自动取最低值。表单会与原始 JSON metadata 双向同步并保留其它字段；原始存储合同如下，`endpoint_tag` 必须精确且唯一匹配当前可发布 Endpoint，`is_moderated` 必须是布尔值：

```json
{
  "public_catalog_top_provider": {
    "endpoint_tag": "deepseek/standard",
    "is_moderated": false
  }
}
```

选择成功后，Model DTO 的 `pricing` 使用该 Endpoint 应用 `discount` 后的有效单价，`top_provider` 发布该 Endpoint 的 context、最大输出 Token 与显式 moderation 事实；原始 `discount` 不进入公开 DTO。选择器缺失时，仅当全部可发布 Endpoint 的有效价格完全一致才发布价格，且 `top_provider` 保持 `null`；选择器格式错误、包含额外字段、匹配不到或匹配多个 Endpoint 时均 fail closed，价格留空且不参与价格筛选/排序。模型保存边界会拒绝不完整或非法选择器，原始 Metadata JSON 无法解析时专用控件禁用且不会覆盖原文。任意其它 metadata 仍不会公开。

canonical `GET /api/v1/models/{author}/{slug}/endpoints` 只接受 Management API Key，并返回 `Cache-Control: private, no-store`；普通 Gateway Key 不具备该管理权限。历史 `/v1/*` 发现接口仍保持原有 Gateway Key 合同。

Endpoint 的 `latency_last_30m` 与 `throughput_last_30m` 来自最近 30 分钟内成功完成、且绑定到当前公开 Endpoint Route 的实际请求样本，分别按秒和 token/秒返回 `p50`、`p75`、`p90`、`p99`。延迟只使用推理或正文中最早出现的首 Token，不以 headers 或总耗时伪装 TTFT；吞吐量使用输出 Token 除以最终选中尝试从 fetch 开始到完整响应结束的生成耗时。每项指标至少需要 20 个有效样本；单次发现最多读取 64 条 Route、每条最多 100 个样本，不能完整纳入查询边界或低于隐私阈值时返回 `null`。延迟百分位越低越好；吞吐量使用高值优先语义，因此 `p90` 表示较保守的低尾吞吐。

`uptime_last_5m`、`uptime_last_30m` 与 `uptime_last_1d` 来自每次真实上游尝试的最小化可用性事实，并按 `available / (available + unavailable) * 100` 返回百分比。101/2xx 计为可用；3xx、Provider 认证/路由错误、5xx、网络失败，以及成功响应后的无效 JSON/SSE、原生流错误或异常终止计为不可用；403 地域/策略限制、429 Provider 限流、其他调用方 4xx、客户端取消和未知状态被排除。每个窗口独立要求至少 100 个有效样本，低于阈值返回 `null`。事实只保存 Route/Provider 标识、分类、状态码和实际观测时间，不保存密钥、URL、请求/响应体或原始错误；D1/PostgreSQL/MySQL 均在请求日志结算事务内原子写入。公开周热度使用同一请求日志结算事务写入的分片日聚合，不允许匿名请求回退扫描原始日志；新迁移会从仍保留的 90 天请求日志回填 `total_tokens`。可选性能、可用率或热度查询任一失败时 discovery 仍保持可用，仅对应指标降级为 `null`，日志只记录脱敏错误类型。发布代码前必须先应用 D1 `0062`、PostgreSQL `0061` 或 MySQL `0058` 迁移。

### CinaToken Portal Catalog

面向门户、文档站等 **无需用户 API Key** 的运行时能力发现接口。基于 **active `model_routes`** 聚合各 `route_group` 支持的 **`upstream_protocol`**，不返回 provider id、API key、`provider_model_name` 等运维字段。
面向门户、文档站等 **无需用户 API Key** 的运行时能力发现接口。基于 **active `model_routes`** 聚合各 `route_group` 支持的 **`upstream_protocol`**，并用同一批路由的请求入口填充 `inbound`。不返回 provider id、API key、`provider_model_name` 等运维字段。

### 请求

```
GET /catalog/models
```

可选查询参数：

| 参数 | 说明 |
|------|------|
| `route_groups` | CSV，大小写不敏感。未传 → 包含模型下 **全部** active route group；传入后仅保留匹配的 group（无匹配则该模型不出现在列表中） |

### 响应

```json
{
  "object": "list",
  "generated_at": "2026-05-26T13:00:00.000Z",
  "data": [
    {
      "id": "glm-4",
      "display_name": "GLM-4",
      "vendor": "zhipu",
      "context_window": 128000,
      "max_tokens": 4096,
      "pricing_profile": {
        "tiers": [
          {
            "upto": null,
            "label": null,
            "input_price": 0.01,
            "output_price": 0.01,
            "cache_read_price": null,
            "cache_write_price": null
          }
        ]
      },
      "tags": ["general"],
      "route_groups": ["default", "free"],
      "protocols": ["openai"],
      "protocols_by_group": {
        "default": ["openai"],
        "free": ["openai"]
      },
      "inbound": [{ "protocol": "openai", "operation": "chat" }],
      "recommended_protocol": "openai",
      "input_modalities": ["text", "image", "file"],
      "output_modalities": ["text"],
      "released_at": "2024-06-05",
      "endpoint_slugs": ["zhipu/default", "zhipu/turbo"],
      "regions": ["eu", "us"],
      "discounts": {
        "default": {
          "timezone": "Asia/Shanghai",
          "kind": "flat",
          "schedule_mode": "multiply",
          "route": { "priority": 10, "weight": 1 },
          "current": { "catalog_factor": 1, "route_factor": 0.7, "composite_factor": 0.7 },
          "windows": [{ "catalog_factor": 1, "route_factor": 0.7, "composite_factor": 0.7 }]
        }
      },
      "metadata": {}
    }
  ]
}
```

Catalog 条目同样包含 `input_modalities`、`output_modalities`、`released_at`（语义与 `model_info` 一致；`pricing_profile` 为解析后的对象），并以去重数组公开管理员显式配置的 `endpoint_slugs` 与 `regions`。这些字段不包含内部 Route Target ID、Provider URL 或凭据；其中 `regions` 仍只是供应端点位置发现标签，不是端到端数据驻留证明。

### 与 `GET /v1/models` / Admin 的差异

| 维度 | `GET /v1/models` | `GET /catalog/models` | `GET /admin/models` |
|------|------------------|------------------------|---------------------|
| 部署 | Proxy | Proxy | Admin |
| 认证 | 用户 API Key | **无** | Console Session 或具名 Admin API Key |
| 默认 `route_groups` | `default,free` | 未传 → **全部** active group | — |
| 默认 `kind` | `llm`（排除 Embeddings、文生图、ASR） | 不过滤 kind | — |
| 协议能力 | 不返回 | `protocols` / `protocols_by_group` | 不返回 |
| 主要用途 | Agent 兼容列表 | 门户 / 公开 discovery | 运维 CRUD |
Catalog 条目同样包含 `input_modalities`、`output_modalities`、`released_at`、`discounts`。`discounts` 形状与 `GET /v1/models` 的 `model_info.discounts` 相同，但 **只含官方时段 × 代表路由 Charged**（平台公共折扣），不含用户级 `charged_cost_factors`。`pricing_profile` 为解析后的对象，可含 `schedule`。`discounts.*.timezone` 即 `system_config.BUSINESS_TIMEZONE`。`vendor` 为空或仅空白时返回 `other`。`tags` 为运营维护的展示标签，不含派生的 `Discount.*`。

`inbound` 与 `GET /v1/models` 的 `model_info.inbound` 同形：按当前可见 `route_groups` 聚合客户端请求入口（`protocol` + `operation`）。同一 `openai` 下，`chat`（`/v1/chat/completions`）与 `responses`（`/v1/responses`）是不同端点。门户展示可调用路径时应读 `inbound`，不要只凭上游 `protocols` 猜测。聚合规则、operation 白名单与稳定排序见上文 `inbound` 字段说明。

`recommended_protocol` 是门户展示用提示，**不是**强制入口：在当前可见 `protocols` 去重集合中，若同时存在多种协议，优先 `anthropic`，其次 `gemini`；否则取稳定排序后的第一项（顺序为 `openai` → `anthropic` → `gemini` → `dashscope`），空则 `openai`。

### 与 `GET /v1/models` / Admin 的差异

| `discounts` | 官方时段 × 路由 Charged，再叠该用户模型倍率 | 仅官方时段 × 路由 Charged（公共折扣） | — | 与 `/v1/models` 相同合成；**只含已配置用户倍率的模型** |
| 计入用户 RPM | 否 | 否 | 否 | 否 |

Admin 模型导入目录（读取 OctaFuse 模型目录）见 **`GET /admin/models/import/catalog`**（与上表无关，见 [管理接口](./admin.md#admin-vs-proxy-catalog)）。

### 示例

```bash
curl http://localhost:8787/catalog/models
curl "http://localhost:8787/catalog/models?route_groups=default,web"
```

---

## Web Search（Agent 工具）

协议无关的产品 API（与 `/v1/me` 同类），供桌面 agent 在模型发起 `web_search` tool call 后调用。**不是** OpenAI / Anthropic / Gemini 推理协议的一部分。Agent Tools 按 Active 引擎的**三账本绝对单价**计费（联网类按次；AI 检测按计费字符单元 × 单价）：catalog 存 `metered` / `standard` / `charged`（旧键 `cost` 为 `charged` 别名；仅有 `cost` 时三列相等）。成功写入日志三列；**仅 `charged_cost` 累加 `budget_spent`**。`pricing_audit` 为 v4 `fixed_tool_cost`（含 `unit_prices` / `totals`）；不应用模型 Route 的价格倍率或时段 schedule。失败请求三列均为 0。

### 请求

```
POST /v1/tools/web-search
Authorization: Bearer <USER_API_KEY>
```

### 请求体

```json
{
  "query": "latest TypeScript release notes",
  "allowed_domains": ["typescriptlang.org"],
  "blocked_domains": [],
  "count": 8
}
```

| 字段 | 说明 |
|------|------|
| `query` | 必填；至少 2 个字符 |
| `allowed_domains` / `blocked_domains` | 可选；**不可同时**提供 |
| `count` | 可选；1–10，默认 8 |

### 行为

1. 校验用户 API Key；周期额度与永久额度的总余额不足 → **403** `{ "error": "Budget exceeded" }`
2. 从 Admin `system_config` 读取搜索配置（无环境变量回退）：
   - `WEB_SEARCH_ACTIVE`（白名单：`bocha` | `tavily` | `cleversee` | `tencent_wsa` | `deepseek`；非法值 → **503**）。`deepseek` 引擎的上游查询词最长 128 个字符，超出部分由 Gateway 截断
   - `WEB_SEARCH_CATALOG`（JSON：按引擎存 `{ "apiKey", "metered", "standard", "charged" }`；可带兼容键 `cost`（= charged）；Active 引擎必须有非空 `apiKey`，否则 **503**）
   - 默认单价（catalog 未写价格时）三列均为 **0.001**，单位随 `BILLING_CURRENCY`
   - 兼容：若尚无 `WEB_SEARCH_CATALOG`，仍可读旧三键 `WEB_SEARCH_PROVIDER` / `WEB_SEARCH_API_KEY` / `WEB_SEARCH_COST`（仅读取，Admin 不再写入）
3. 调用 Active 引擎；**仅成功**后按该引擎 **charged** 单价计入 `users.budget_spent`
4. 上游失败不扣费

运营侧在 Admin → **Tools → Configuration** 按引擎维护 catalog 并选择 Active；调用记录见 **Logs → Request Logs**（Type 选 **REST tools**，`provider_id=octafuse-tools`）。

### 响应

```json
{
  "data": {
    "results": [
      {
        "title": "…",
        "url": "https://…",
        "snippet": "…",
        "summary": "…"
      }
    ],
    "cost": 0.001
  }
}
```

用量日志 `api_key_request_logs` 中 `model_id` 记为 `tool:web-search`，`provider_id` 为 `octafuse-tools`。

---

## Web Fetch（Agent 工具）

协议无关的产品 API（与 `/v1/me` 同类），供桌面 agent 在模型发起 `web_fetch` tool call 后调用。**不是** OpenAI / Anthropic / Gemini 推理协议的一部分。

### 请求

```
POST /v1/tools/web-fetch
Authorization: Bearer <USER_API_KEY>
```

### 请求体

```json
{
  "url": "https://example.com/page"
}
```

| 字段 | 说明 |
|------|------|
| `url` | 必填；仅 `http` / `https`。Gateway 拒绝 localhost、私网字面量与元数据 host（不做 DNS 反查） |

未知字段可忽略。

### 行为

1. 校验用户 API Key；周期额度与永久额度的总余额不足 → **403** `{ "error": "Budget exceeded" }`
2. 从 Admin `system_config` 读取抓取配置（无环境变量回退）：
   - `WEB_FETCH_ACTIVE`（白名单：`firecrawl` | `tavily` | `jina` | `deepseek`；默认 `firecrawl`；非法值 → **503**）
   - `WEB_FETCH_CATALOG`（JSON：按引擎存 `{ "apiKey", "metered", "standard", "charged" }`；可带兼容键 `cost`；Active 引擎必须有非空 `apiKey`，否则 **503**）
   - 默认单价（catalog 未写价格时）三列均为 **0.002**，单位随 `BILLING_CURRENCY`
   - 兼容：若尚无 `WEB_FETCH_CATALOG`，仍可读旧三键 `WEB_FETCH_PROVIDER` / `WEB_FETCH_API_KEY` / `WEB_FETCH_COST`（仅读取，Admin 不再写入）
3. URL 校验失败 → **400**
4. 调用 Active 引擎；**仅成功**后按该引擎单价计入 `users.budget_spent`
5. 上游失败不扣费；上游 **401/403** 映射为 **502**（勿透出成用户 Key 无效）

运营侧在 Admin → **Tools → Configuration** 按引擎维护 catalog 并选择 Active；调用记录见 **Logs → Request Logs**（Type 选 **REST tools**，`provider_id=octafuse-tools`）。

### 响应

```json
{
  "data": {
    "url": "https://example.com/page",
    "title": "…",
    "content": "# markdown…",
    "cost": 0.002
  }
}
```

| 字段 | 说明 |
|------|------|
| `url` | 最终页面 URL（引擎回写时可能与请求不同） |
| `title` | 可选；页面标题 |
| `content` | Markdown 正文 |
| `cost` | 本次扣费；单位随 `BILLING_CURRENCY` |

用量日志 `api_key_request_logs` 中 `model_id` 记为 `tool:web-fetch`，`provider_id` 为 `octafuse-tools`。

---

## Web Deep Search（Agent 工具）

协议无关的产品 API，供「搜 + 读」一体的深度检索（Firecrawl Search / Jina Search / DeepSeek Search）。相对普通 Web Search，结果常含页面正文，延迟与单价更高。**不是** OpenAI / Anthropic / Gemini 推理协议的一部分。

### 请求

```
POST /v1/tools/web-deep-search
Authorization: Bearer <USER_API_KEY>
```

### 请求体

```json
{
  "query": "latest TypeScript release notes",
  "count": 5
}
```

| 字段 | 说明 |
|------|------|
| `query` | 必填；至少 2 个字符 |
| `count` | 可选；1–10，默认 5 |

### 行为

1. 校验用户 API Key；额度不足 → **403** `{ "error": "Budget exceeded" }`
2. 从 Admin `system_config` 读取配置（无环境变量回退）：
   - `WEB_DEEP_SEARCH_ACTIVE`（白名单：`firecrawl` \| `jina` \| `deepseek`；非法值 → **503**）。`deepseek` 引擎的上游查询词最长 128 个字符，超出部分由 Gateway 截断
   - `WEB_DEEP_SEARCH_CATALOG`（JSON：按引擎 `{ "apiKey", "metered", "standard", "charged" }`；可带兼容键 `cost`；Active 必须有非空 `apiKey`，否则 **503**）
   - 默认单价三列均为 **0.01**（catalog 未写价格时），单位随 `BILLING_CURRENCY`
3. 调用 Active 引擎；**仅成功**后按该引擎单价计入 `users.budget_spent`
4. 上游失败不扣费；上游 **401/403** 映射为 **502**

运营侧在 Admin → **Tools → Configuration** 配置；调用记录见 **Logs → Request Logs**（Type 选 **REST tools**，`model_id=tool:web-deep-search`）。

### 响应

```json
{
  "data": {
    "results": [
      {
        "title": "…",
        "url": "https://…",
        "snippet": "…",
        "content": "# markdown…"
      }
    ],
    "cost": 0.01
  }
}
```

| 字段 | 说明 |
|------|------|
| `results[].content` | 可选；页面正文（deep search 核心字段） |
| `cost` | 本次扣费；单位随 `BILLING_CURRENCY` |

用量日志 `api_key_request_logs` 中 `model_id` 记为 `tool:web-deep-search`，`provider_id` 为 `octafuse-tools`。

---

## AI Detection（Agent 工具）

协议无关的产品 API，供门户或 Agent 检测文本 AI 生成概率。**不是** OpenAI / Anthropic / Gemini 推理协议的一部分。

计费与上游调用次数解耦：

| 概念 | 计算 |
|------|------|
| 上游调用次数 | `ceil(总字数 / driver.segmentMaxChars)`（技术分段，随 Active 引擎变化） |
| 计费单元数 | `ceil(总字数 / billingUnitChars)`（默认 2000；与引擎无关） |
| 扣费（用户） | `计费单元数 × charged`（`budget_spent` 仅累加此项） |
| 供应 / 目录 | 同理分别写 `metered_cost` / `standard_cost` |

换引擎时调整三账本单价即可，价格量纲保持一致。响应**不暴露** Active 引擎名，避免客户端产生引擎耦合；响应体 `cost` 字段仍为本次 **charged** 总额。

### 引擎支持矩阵

多 provider 架构（`AI_DETECTION_CATALOG` + `AI_DETECTION_ACTIVE` + proxy driver 注册表）。当前白名单仅一项：

| Provider | 状态 | 凭证 | 技术分段上限 | 分数 |
|----------|------|------|--------------|------|
| `tencent_tms` | 已实现 | `secretId` + `secretKey`（可选 `region` / `bizType`） | 2000 字 | TMS `Score` 0–100 |

新增引擎时扩展白名单、`requiredCredentials` 与 driver 即可；未实现引擎不可设为 Active。

### 请求

```
POST /v1/tools/ai-detection
Authorization: Bearer <USER_API_KEY>
```

### 请求体

```json
{
  "text": "待检测正文…"
}
```

| 字段 | 说明 |
|------|------|
| `text` | 必填；trim 后非空 |

### 行为

1. 校验用户 API Key；额度不足支付预计费用 → **403** `{ "error": "Budget exceeded" }`
2. 从 Admin `system_config` 读取配置：
   - `AI_DETECTION_ACTIVE`（白名单当前：`tencent_tms`；须为已实现引擎）
   - `AI_DETECTION_CATALOG`（JSON：按引擎存可选凭证字段并集 + `metered` / `standard` / `charged`（或兼容 `cost`）+ 可选 `billingUnitChars`）
   - 默认单价三列均为 **0.01**、默认计费粒度 **2000** 字符，单位随 `BILLING_CURRENCY`
3. 按 Active 引擎切段并并发检测（并发 10）；字符加权得 `overall_score`（0–100）
4. **仅成功**后按计费单元数 × 三账本单价写入日志，并仅用 **charged** 扣费；上游失败写 error 日志、**不扣费**
5. 请求日志不含原文 / excerpt：`requestBody` 仅 `{ total_chars, billing_units }`；`pricing_audit`（v4 `fixed_tool_cost`）含 `unit_prices` / `totals` / `provider` / `billing_units`

运营侧在 Admin → **Tools → Configuration** 配置；调用记录见 **Logs → Request Logs**（Type 选 **REST tools**，`model_id=tool:ai-detection`）。

### 响应

```json
{
  "data": {
    "overall_score": 87,
    "total_chars": 5321,
    "segments": [
      { "index": 0, "chars": 2000, "score": 91, "excerpt": "…" }
    ],
    "billing_units": 3,
    "cost": 0.03
  }
}
```

| 字段 | 说明 |
|------|------|
| `overall_score` | 0–100；字符加权 |
| `segments` | 展示分块（含短 excerpt）；日志侧不含 excerpt |
| `billing_units` | 计费单元数 |
| `cost` | 本次扣费；单位随 `BILLING_CURRENCY` |

---

## Tools Pricing（定价只读）

用户 Key 可读各工具单价，供门户费用预估。**不返回** provider 密钥与 Active 引擎名。余额仍从 `GET /v1/me` 获取。

### 请求

```
GET /v1/tools/pricing
Authorization: Bearer <USER_API_KEY>
```

### 响应

```json
{
  "data": {
    "billing_currency": "USD",
    "tools": [
      { "id": "web-search", "unit": "request", "cost": 0.001, "metered": 0.001, "standard": 0.001, "charged": 0.001 },
      { "id": "web-fetch", "unit": "request", "cost": 0.002, "metered": 0.002, "standard": 0.002, "charged": 0.002 },
      { "id": "web-deep-search", "unit": "request", "cost": 0.01, "metered": 0.01, "standard": 0.01, "charged": 0.01 },
      { "id": "ai-detection", "unit": "chars", "unit_chars": 2000, "cost": 0.01, "metered": 0.01, "standard": 0.01, "charged": 0.01 }
    ],
    "mcp": [
      { "id": "mcp:deepwiki/ask", "name": "deepwiki__ask", "unit": "request", "cost": 0.01, "metered": 0.01, "standard": 0.01, "charged": 0.01 },
      { "id": "mcp:tavily/tavily-search", "name": "tavily__tavily-search", "unit": "request", "cost": 0.012, "metered": 0.008, "standard": 0.01, "charged": 0.012 }
    ]
  }
}
```

| 字段 | 说明 |
|------|------|
| `billing_currency` | 与 `system_config.BILLING_CURRENCY` 一致 |
| `tools[].unit` | `request`（按次）或 `chars`（按字符计费单元） |
| `tools[].unit_chars` | 仅 `ai-detection`：计费粒度字符数 |
| `tools[].charged` | Active 引擎用户单价（扣费） |
| `tools[].metered` / `standard` | 供应成本 / 目录标准单价 |
| `tools[].cost` | 兼容别名，等于 `charged`；未配置时回退代码默认值 |
| `mcp` | 已启用的 MCP 工具。迁移 `0030` 尚未执行时为空数组。`id` 为 `mcp:{slug}/{原工具名}`，`name` 为客户端看到的名称 |
| `mcp[].unit` | 当前固定为 `request`，每次成功调用计 1 单元。`metered` / `standard` / `charged` / `cost` 都是单次调用价格 |

---

## Images（图片生成 / 编辑）

普通 Images 的结果不明错误合同（2026-09-08，本地实现、尚未部署）：当已出站请求的结果无法确认，例如尚未收到上游响应头的传输异常、上游 2xx 后 usage/属性名超限或没有有效图片结果，公开错误的 `error.metadata` 增加 `outcome_unknown: true`、`retry_safe: false` 和网关 `request_id`，保留原有 HTTP 状态、兼容 `code` 与脱敏文案。客户端遇到该标志不得自动重放生成/编辑请求，应使用请求 ID 查询或人工核对结果；该 ID 本身不是已实现的幂等键。即使买家名义费用为零，也不能据此认定上游没有执行。持久化未确认仍返回 `503 gateway.image_settlement_unconfirmed` 及同样标志。成功和明确上游拒绝不添加未知标志；**没有标志不等于承诺可以安全重试**。SSE 使用下述独立流内错误合同；客户端已断开或平台终止时不能保证错误交付。

SSE 流内错误补充（2026-09-08，本地实现、尚未部署）：网关的 `type: error` 事件保留原有 `error.code/message`，并在 `error.metadata` 加入 `retry_safe: false` 及与响应头 `X-Generation-Id` 相同的 `request_id`。空 body、解析/容量拒绝、缺少图片/用量/DONE、流中断和超时另带 `outcome_unknown: true`。在任何图片事件前收到含非空 message 的明确供应商错误时省略未知标志；已观察 partial/completed 图片后再收到供应商错误，或错误结构不完整时仍标记未知。不透传供应商的重试元数据；正常完成不增加错误标志。流内错误后以 `[DONE]` 结束，不把已发送的 HTTP 200 改写成 502/504；客户端不得自动重放。网络中断、客户端取消或平台终止可能使错误/DONE 无法交付。历史错误合同见 [SSE 合同与验收边界](../architecture/implementation-evidence/C02-images-sse-outcome-contract.md)，成功结算边界以下述新规则为准。

SSE 成功结算规则（2026-09-08 用户确认，已修复并部署到独立 staging；未生产上线）：**网关已验证有效 completed 图片及上游 `[DONE]` 后，成功结算不可逆；后续取消、断连或交付超时不撤销费用。** 仅收到 completed、尚未验证上游 DONE 时保留原有取消/失败规则；不能把网关为错误生成的 DONE 当作上游成功。客户端是否读到 DONE、流是否 EOF 不再决定收费。下游 DONE 等待账务提交，或服务端显式启用耐久 SSE 恢复后的快照及恢复任务持久化确认。该交付等待最多 15 秒；失败/超时会先发 `gateway.image_settlement_unconfirmed` 流内错误（`outcome_unknown: true`、`retry_safe: false`、可信 `request_id`）再结束，不能据此认定免费或重新发起生成。晚到的持久化/恢复可以继续，交付超时不取消账务。详见 [成功结算与恢复证据](../architecture/implementation-evidence/C02-images-sse-settlement-window.md)。

> 模型清单、Provider、参数对照、计费折算与验收清单见权威整理：[文生图模型（Image Models）](../reference/image-models.md)。

本地待部署的资源合同（2026-09-06）：生成请求的 JSON，以及 Images 普通 JSON 响应 / 单个 SSE 事件，最多 64 层对象/数组、65,536 个结构节点（容器、标量值及属性名，重复属性也计数）。生成请求超限返回 413 `gateway.payload_too_large`，不进入模型出站；上游 2xx 后结构超限不能重放，SSE 走 error / DONE 终态。原始请求体 50 MiB、普通图片 JSON 上游读取上限 32 MiB 不变（规范化后的下游输出可能更大）；这不是并发内存验收，也不替代其它参数校验。详见 [结构准入与验证范围](../architecture/implementation-evidence/C02-image-json-structure.md)。

同属本地待部署的解析/交付行为：普通图片 JSON 的长字符串值从解析到输出保持分段，仍等完整 EOF、原生语法和业务验证后再交付；保留 Unicode、metadata、重复键、usage 及原有 UTF-8 替换解码。无需转义的解码片段不再重复拼接引号、原生解析或序列化；含转义/控制字符的片段仍走原生语法处理，完整校验不跳过。内部片段不会作为对象暴露到公开 JSON；原始 usage 在结算边界直接从分段值生成完整审计 JSON 字符串，不再先还原整棵大字符串树。替换解码和规范化可能扩大下游字节数，32 MiB 上游不等于 32 MiB 输出。正文继续使用请求剩余总时限，读完/取消释放编码器所有权；慢读/不读到期可能表现为 **200 headers 之后正文读取失败**，不能事后改成 504，不表示上游未生成，不触发模型重放或新增退款政策。SSE 仍以 error / DONE 终止；新增属性名/审计容量拒绝按下节保留成本未知。剩余解析峰值、网络接收确认、真实账务政策及统一容量仍待验收。详见 [长字符串分段与剩余边界](../architecture/implementation-evidence/C02-image-json-string-pages.md)。

生成入口也已改为直接读取受限请求流，避免 Hono 完整文本缓存。参考图和透传参数中的长字符串从入口到发送保持内部片段；参考图计数、去空白、默认参数合并和重试保持原有公开值语义。提示词先逐页去首尾空白，验证既有 4,000 字符限制后才还原原生字符串，在等待 Guardrail 前释放原始空白填充的持有者；格式/顺序生成等字段遵循既有 trim、透传、类型或存在性规则。model/n/size/quality/background/service_tier 的字符串与 provider 整个最终值须先通过下列公开限额，才跨入原生消费边界；错误类型的标量容器内长值保持分段，仍由既有业务校验处理。Guardrail 投影不扩大。上游请求在发送准入前固定字段、按 JSON 转义和 UTF-8 规则直接计算精确内容长度（不重复编码字符串预检），再按页发送；不因早期响应 headers 截断在途上传。50 MiB 原始入口容量保留，但 UTF-8 替换/JSON 转义可扩大出站内容，不将其偷换为 50 MiB 编码后限制。[当前控制字段容量证据](../architecture/implementation-evidence/C02-image-control-limits.md)新增 102 项测试，17 组测量确认超大 size 不再整值合并；[前轮工作集证据](../architecture/implementation-evidence/C02-image-json-working-set.md)保留。解码持有量、长键/数字/usage、默认参数和发送缓冲仍待治理，不代表已经部署或整个实例内存验收通过。 分段入口与普通 Images 响应的裸数字现也逐段处理：有界保留有效位/指数/非零尾部，再由原生 Number 舍入，保持负零及原有数值，不再合并完整数字文本，也不新增公开数字位数限制。SSE 和其他原生 JSON 消费者不自动获得此行为。详见 [数字解析证据与 CPU 权衡](../architecture/implementation-evidence/C02-json-numeric-scalars.md)。

OpenAI 兼容 Images API，供桌面 Agent 的 `generate_image` 等工具调用。鉴权与 Chat 相同（用户 API Key）；模型须在目录中配置 **OpenAI 协议**路由及有效的 `image_billing_mode`：`token` 模式需在 `pricing_profile.tiers` 配置 Image token 单价，`per_image` 模式需配置 `pricing_profile.image` 按张单价（见 Admin 模型页与 [文生图模型说明](../reference/image-models.md)）。
> 入口与路由、模型目录与单价、计费与验收见总入口；各厂商的参数规则见其中链接的厂商文档：[文生图模型（Image Models）](../reference/image-models.md)。

OpenAI 兼容 Images API，供桌面 Agent 的 `generate_image` 等工具调用。鉴权与 Chat 相同（用户 API Key）；模型须配置请求协议为 OpenAI 的路由（上游可以是 OpenAI 透传，也可以经 `volcengine-image`、`dashscope-image-*`、`minimax-image`、`gemini-image` 适配器转换）及有效的 `image_billing_mode`：`token` 模式需在 `pricing_profile.tiers` 配置 Image token 单价，`per_image` 模式需配置 `pricing_profile.image` 按张单价（见 Admin 模型页与 [文生图模型说明](../reference/image-models.md)）。

### 生成 JSON 控制字段长度上限

内部内存实现补充（本地待部署）：Images JSON 入口和普通响应使用分段解析、按需编码与紧凑字符串页；已消费 token 的页及时转交/释放，被覆盖子树不物化，额外长键 Map 已移除。根据用户新授权，属性名和完整审计字符串按下节限额准入；usage 也使用紧凑页，仅在通过审计字节检查后直接序列化，不先构造完整原生用量树。响应与后台记账仍有独立持有期，这些限制不等于整个实例内存验收。见 [当前属性名与审计限额](../architecture/implementation-evidence/C02-image-audit-limits.md)；[此前长键测量](../architecture/implementation-evidence/C02-json-key-restore.md)记录旧容量合同下的观察值，不代表新限额已完成真实 Workers 容量证明。

2026-09-06 用户批准、本地实现待部署。仅适用于 `POST /v1/images`、`/v1/images/generations` 及对应 `/api/v1` 别名；这些是本平台限制，不是 OpenRouter 限额声明。

| 根字段 | 最大值 |
| --- | ---: |
| `model`（包括路由后缀） | 256 字符 |
| `n` 的字符串形式 | 32 字符；数值仍须为 1–10 的整数 |
| `size`、`quality`、`background`、`service_tier` | 各 64 字符 |
| `provider` 整个最终值，包括未知键及嵌套内容 | 16,384 字节的紧凑 JSON UTF-8 表示 |

字符数按 JSON 解码后的 UTF-16 单元、**去空白前**计算；常用 emoji 占两个单元，`\u0041` 占一个。provider 包含引号/转义/属性名等，不计原始 JSON 格式空白。超限返回 **400 `gateway.invalid_request`**，例如 `size must be at most 64 characters`，不回显提交值，不进入 Guardrail、模型发送或用量结算。

完整 EOF、语法、字节和结构限制先检查，再检查上述容量，再执行其他业务校验。重复字段以最后值为准（包括转义等价名字）；被覆盖内容仍计入请求字节/节点并必须语法有效。字段在长度范围内仍须符合原有类型、枚举等业务规则。这是兼容收紧：过去可能接受的超长字符串或空白填充现在拒绝。prompt 仍是去空白后最多 4,000 字符，图片数据与 50 MiB 总请求上限不变；本表不自动应用于 multipart edits、管理员默认参数、管理端或其他模态。

### JSON 属性名与上游 usage 审计上限

2026-09-06 用户进一步批准，本地实现待部署；均为本平台的公开兼容限制。

| 对象 | 上限与计量方式 |
| --- | --- |
| 生成请求 JSON、generations/edits 普通上游 JSON、单个 Images SSE 事件的每个属性名 | **256 个解码后的 UTF-16 单元**；任意层级、未知键、重复键及被覆盖子树均检查。不是 UTF-8 字节数，也不限制图片等字符串值 |
| 实际生成的每份 `raw_usage` | **65,536 字节（64 KiB）**，按规范化、补充计量别名后的完整紧凑 JSON UTF-8 表示计算；包含未知字段、嵌套内容、属性名和转义 |

属性名在读取/解析准入阶段检查，不必等待完整 EOF；请求超限返回 **413 `gateway.payload_too_large`**，不进入 Guardrail、选路、发送或记账。普通上游 2xx 后超限返回脱敏 **502** 并禁止自动重放；已有明确非 2xx 保持其状态和原有可重试判断。SSE 已发送 headers 后无法改状态，发出一次 error 和 `[DONE]`，不交付该 completed 图片；新增两类容量拒绝标记为上游成本未知，按既有不确定结算保留适用预留上界，不把未知审计当成零用量。客户端主动取消/超时仍按既有政策处理。

审计限额在完整上游解析、重复键决议和响应规范化之后、生成完整审计字符串**之前**检查，不静默截断、不丢弃未知字段后伪装为完整审计。原始格式空白与被覆盖的 usage 不计入最终审计大小，但仍受原始字节/节点/语法限制；因此它不是 usage 原始网络字节上限。非对象 usage 仍按原有缺失/类型规则处理。本次不自动修改 multipart 表单内嵌 provider JSON、默认配置、Admin 或其他模态，也不降低 50 MiB 请求、20 MiB 单文件和 32 MiB 普通上游容量。

### 生成

```
POST /v1/images/generations
Authorization: Bearer <USER_API_KEY>
Content-Type: application/json
```

```json
{
  "model": "gpt-image-2",
  "prompt": "A watercolor book cover of a coastal lighthouse at dusk",
  "n": 1,
  "size": "auto",
  "quality": "auto",
  "background": "auto"
}
```

国内 Seedream（火山方舟）示例（catalog id 与上游同名）：

```json
{
  "model": "doubao-seedream-5-0",
  "prompt": "海边灯塔水彩封面",
  "n": 1,
  "size": "2K",
  "watermark": false
}
```

| 字段 | 说明 |
|------|------|
| `model` | 必填；支持 `id:route_group` 后缀 |
| `prompt` | 必填；最长 4000 字符 |
| `n` | **1..10**；`n>1` 仅在候选 Endpoint 明确证明参数范围且按张计费可预检时开放 |
| `size` / `quality` / `background` | 可选；GPT Image 常用 `auto` / `1024x…`；Seedream 常用 `2K` / `4K` |
| `response_format` | 可选；**仅当调用方显式传入时透传**。默认由上游决定（GPT Image 系列通常直接返回 `b64_json`，且不接受该参数） |
| `watermark` / `sequential_image_generation` / `optimize_prompt_options` | 可选；Seedream 等兼容扩展，**显式传入时透传**；也可由路由 `custom_params` 注入默认值 |
| `image` | 可选；Seedream **图生图 / 多图融合**用 JSON 字符串或字符串数组（URL / data URL），走本 generations 端点，**不是** multipart `/edits` |
| `provider` | 可选；支持 Image 安全价格选择，例如 `{ "sort": "price", "max_price": { "image": 0.05 } }`；只在 Gateway 内使用，不转发上游 |

### 编辑（参考图）

```
POST /v1/images/edits
Authorization: Bearer <USER_API_KEY>
Content-Type: multipart/form-data
```

表单字段：`model`、`prompt`、`n=1`、可选 `size`/`quality`/`background`，以及最多 **5** 个 `image` 文件（`image/png` \| `image/jpeg` \| `image/webp`，单文件 ≤ 20MB）。如需 Provider 价格控制，`provider` 表单字段须为 JSON 对象字符串，例如 `{"sort":"price","max_price":{"image":0.05,"request":0.01}}`；该字段只用于 Gateway 选路，不会进入上游 multipart。
表单字段：`model`、`prompt`、`n=1`、可选 `size`/`quality`/`background`，以及最多 **5** 个参考图文件（`image/png` \| `image/jpeg` \| `image/webp`，单文件 ≤ 20MB）。

- **1 张**：字段名 `image`
- **2 张及以上**：每张都用 `image[]`（不要重复标量 `image`，上游 OpenAI 会 400 `Duplicate parameter: 'image'`）

Gateway 入站两种写法都接受（重复 `image` 会收成数组，`image[]` 亦可）。出站打 OpenAI 兼容上游时按上面规则改写。

**必须**使用 `Content-Type: multipart/form-data`（含 boundary）。若客户端误发 `application/json` 或其它类型，Gateway 在读 body 前即返回 400 `Unsupported Content-Type for /v1/images/edits…`。Seedream 图生图请走 generations + JSON `image`，不要用本端点。

### 计费与审计

Image 模型支持两种 `pricing_profile.image_billing_mode`（再乘路由 `charged_factor` / `metered_factor`）：

| 模式 | 最终费用 | `pricing_audit.kind` |
|------|----------|----------------------|
| **`token`**（GPT Image / Gemini） | usage 分项 × `$/1M`（对齐 [OpenAI Image Cost](https://platform.openai.com/docs/guides/image-generation)） | `image_tokens` |
| **`per_image`**（Seedream / GLM / Grok / 阿里云百炼 / MiniMax） | `output_unit × 确认输出张数 + input_unit × 参考图数` | `image_per_image` |

1. **预检额度**：token 模式用 quality×size **估算** tokens；per_image 模式用请求张数 × 单价；均取全候选路由最高 `charged_factor`。预检只决定能不能打上游，**不**等于最终扣费
2. **成功出图**：token 按 **`usage` 真实分项**；per_image 按 **有效返回图片数**（忽略 usage tokens）
3. **客户端取消 / Gateway 超时**：未达到上述 SSE 成功结算点时沿用 token / per_image 零费用规则；验证有效 completed + 上游 DONE 后，后续取消/超时不撤销成功费用。合成 504 **不** failover。
4. **明确上游 4xx/5xx、网络合成 502、空结果**：零费用日志
5. Request log **不**保存 prompt 原文、参考图或 Base64；列含 `billing_kind`、`input_image_count`、`output_image_count`；`raw_usage` / `pricing_audit` 供审计
6. 须配置对应模式目录价；无合法 mode/价格则不计费。详见 [image-models.md](../reference/image-models.md)

`pricing_profile` 示例（`gpt-image-2` **token**，USD/1M）：

```json
{
  "image_billing_mode": "token",
  "tiers": [{
    "upto": null,
    "input_price": 5,
    "output_price": 0,
    "cache_read_price": 1.25,
    "image_input_price": 8,
    "image_input_cache_price": 2,
    "image_output_price": 30
  }]
}
```

短 prompt generations 的费用通常由 **image_output** 主导；edits 会额外计入 **image_input**。

`pricing_profile` 示例（Seedream **per_image**，CNY/张）：

```json
{
  "image_billing_mode": "per_image",
  "image": {
    "default": 0.22
  }
}
```

`uncertain_result_policy` 可以写入 profile，但不影响取消 / 超时的计费，两者都不扣费。

Admin 中为图片模型配置 `output_modalities: ["image"]` 及对应 mode 价目即可。

### MiniMax 生图透传

```text
POST /minimax/v1/image_generation
Authorization: Bearer <USER_API_KEY>
Content-Type: application/json
```

请求与上游都是 `minimax` + `images.generations`，adapter 必须是 `passthrough`。网关只把 `model` 换成路由上的供应商模型名，返回 MiniMax 原文（`data.image_urls` 或 `data.image_base64`）。文生图和 `subject_reference` 图生图共用这一路径。按成功张数计费。`base_resp.status_code` 非 0 时 body 不变，HTTP 状态按业务码改写。详见 [MiniMax 生图](../architecture/minimax-image.md)。

OpenAI 入口使用适配器 `minimax-image`，调用 `POST /v1/images/generations`。不转发 `size`；`aspect_ratio`、`width`、`height` 有值才原样转发。`response_format=url` 返回 `data[].url`，`b64_json` 返回 `data[].b64_json`。`quality` 和 `background` 不转发。`n` 为 1–9。

### Gemini 生图（OpenAI 入口）

OpenAI SDK 使用适配器 `gemini-image`，调用 `POST /v1/images/generations`，网关转成 Gemini `generateContent`（Gemini API 或 Vertex AI）。`n` 只能为 1，`response_format` 只支持 `b64_json`。`size` 填 `宽x高` 时换算成最接近的 `imageConfig.aspectRatio`，长边决定 `1K` / `2K` / `4K`；也可只填 `512` / `1K` / `2K` / `4K` 或 `auto`。参考图放在 `image`，必须是 base64 data URL。其它 Gemini 参数写成额外字段 `generationConfig`（如 `imageConfig`），网关深度合并。响应是 OpenAI `data[].b64_json`，`usage` 按图片与文本分项给出，计费为 `token` 模式。上游 200 但没有图片时返回 502。要流式或 Gemini 原文，请走 `POST /v1beta/models/{model}:generateContent` / `streamGenerateContent`。详见 [Gemini 原生生图](../architecture/gemini-image.md#openai-入口gemini-image)。

### 火山方舟生图

OpenAI SDK 使用适配器 `volcengine-image`，调用 `POST /v1/images/generations`。`n=1` 生成单图；`n` 为 2–15 时打开组图，`max_images` 等于 `n`。方舟可能返回更少的图片，预检按 `n`，最终按成功张数计费。Seedream 5.0 pro / flash 不支持组图，`n` 只能为 1。

`size` 原样转发，`auto` 交给方舟按模型默认值处理。可用档位和像素范围按模型不同：5.0 pro / flash 为 `1K` / `1.5K` / `2K` 或 92 万–462 万像素；5.0 lite / 4.5 至少 369 万像素（如 `2560x1440`），`1024x1024` 会被拒绝。不确定时用 `2K`，所有型号都支持。

`background` 只转发 `transparent` / `opaque`，仅 5.0 pro / flash 的图生图可用。`output_format` 只接受 `png` / `jpeg`。`response_format` 只支持 `url` 和 `b64_json`。参考图放在 `image`。方舟默认加「AI 生成」水印，不需要时传 `watermark: false`。`quality` 不转发。响应 `data[]` 保留方舟的 `size`、`output_format`（图层拆分还有 `z_index`、`bounding_box` 等），`usage` 原样返回。全部失败时返回上游错误，HTTP 502。这条入口只出 JSON。

原生和流式走透传：

```text
POST /volcengine/api/v3/images/generations
Authorization: Bearer <USER_API_KEY>
Content-Type: application/json
```

请求与上游都是 `volcengine` + `images.generations`，adapter 必须是 `passthrough`。网关只把 `model` 换成路由上的供应商模型名，返回方舟原文。非流式 JSON 与 `stream: true` 的 SSE 共用这一路径。按 `usage.generated_images` 计费（失败张数不计入）；没有 usage 时按带 `url` 或 `b64_json` 的 `data[]` 计数。组图使用 `sequential_image_generation` 与 `sequential_image_generation_options.max_images`。详见 [火山方舟 Seedream 生图](../architecture/volcengine-image.md)。

---

## 语音合成（Audio Speech / TTS）

OpenAI 兼容语音合成入口，支持完整音频响应与流式输出。鉴权、预算、路由与日志沿用用户 API Key 链路；请求入口为 `openai` + `audio.speech`。

```text
POST /v1/audio/speech
Authorization: Bearer <USER_API_KEY>
Content-Type: application/json
```

| 字段 | 说明 |
|------|------|
| `model` | 必填；支持 `id:route_group` 后缀 |
| `input` | 必填；合成文本，最多 4096 个字符 |
| `voice` | Provider-dependent；非空字符串。普通合成仅在 chosen Endpoint 明确核验 `supports_default_voice=true` 时可省略；无状态音色克隆由参考音频提供音色，也可省略 |
| `response_format` | 可选；仅支持 `mp3` / `pcm`，默认 `pcm` |
| `speed` | 可选；必须是 JSON number，`0.25`–`4.0`，默认 `1`；不支持该字段的 Provider 会忽略，不把它作为拒绝路由的理由 |
| `input_references` | 可选；无状态音色克隆引用，必须且最多含一个 `input_audio`，可再含一个 `text` 转写部分 |
| `provider` | 可选；支持路由选择字段及 `provider.options` |
| `stream_format` | CinaToken 扩展；`audio`（默认）或 `sse` |
| `instructions` | CinaToken 扩展；顶层风格指令，最多 4096 个字符 |

同协议 OpenAI 上游使用 `passthrough`；转到 DashScope SpeechSynthesizer、Qwen-TTS 或 MiniMax 时，必须选择对应的显式 adapter。网关会在计价和预算预留前排除无法满足本次格式、速度、指令或供应商选项的 adapter；没有兼容路由时返回路由不可用，不会尝试上游。DashScope SpeechSynthesizer 与 MiniMax 的 `speed` 按官方 `0.5`–`2.0` 范围验证；Qwen-TTS 没有该参数，因此忽略客户端 `speed`。当前 Qwen-TTS 只返回 `wav`，而公开 OpenRouter 合同只接受 `mp3` / `pcm`，所以在实现可核验的格式转换前不会被公开 TTS 入口选中。TTS 计费要求 chosen verified Endpoint 在实际上游 operation 下声明 `audio_capabilities` 的 `characters` + `unicode_code_point` meter；网关以已校验的请求 `input` Unicode code point 数作为权威数量，并应用 Endpoint 的 minimum/increment、request fee、discount 与 Route 倍率。缺失或 operation 不匹配时在 dispatch 前 fail closed。

`provider.options` 可按 Provider `id`、显示名称或当前 verified Endpoint 的公开 `endpoint_slug` 配置供应商专用参数，比较时忽略大小写。每次实际尝试只会收到与该 Route 匹配的选项，其他供应商的选项不会泄漏到 fallback；`model`、`input`、`voice`、`response_format`、`speed`、`stream` 等标准字段始终由已校验请求和 adapter 决定，不能被选项覆盖。内置 DashScope adapter 在计价前按当前官方字段、类型、枚举和范围验证匹配选项；OpenAI-compatible passthrough 保留对应 Provider 自己的扩展字段。嵌套字符串会经过同一 Guardrail 扫描与脱敏，普通日志只记录是否存在选项，不记录其值。

```json
{
  "model": "your-tts-model",
  "input": "你好，cinatoken。",
  "voice": "alloy",
  "response_format": "mp3",
  "provider": {
    "order": ["openai"],
    "options": {
      "openai": {
        "instructions": "Speak warmly and clearly."
      }
    }
  }
}
```

### 无状态音色克隆

`input_references` 支持 raw Base64 或 `data:audio/<format>;base64,...`。Endpoint 必须处于 verified/未过期状态、`capabilities.voice_cloning=true`，并在 `audio_capabilities.speech_by_operation["audio.speech"]` 明确列出参考音频格式；同一模型下能力未知、不支持克隆或格式不匹配的 Provider 会在计价前被排除。data URI 的 media type 必须精确命中已核验列表；raw Base64 只有在 Endpoint 同时声明已核验的默认参考格式时才可路由，不会根据内容或文件头猜测格式。

```json
{
  "model": "your-cloning-tts-model",
  "input": "这是使用参考音色生成的语音。",
  "response_format": "mp3",
  "input_references": [
    {
      "type": "input_audio",
      "input_audio": { "data": "data:audio/wav;base64,UklGRi..." }
    },
    { "type": "text", "text": "这是参考音频的转写文本。" }
  ]
}
```

每个请求最多一个 `input_audio` 和一个可选 `text`，并且音频部分必填。Base64 最多 **20 MiB**、解码音频最多 **15 MiB**；克隆音频超限按兼容合同返回 400。网关在入站时流式解码并从 Guardrail/路由元数据中移除 Base64，只扫描可选转写；出站时再按块编码并流向选中的上游，不把参考音频、Base64 或转写原文写入普通日志。

除参考音频外的 TTS JSON 元数据上限为 **256 KiB**，完整请求最多 **20 MiB + 256 KiB**，并按实际流入字节计数；`provider.options` 规范化后的 JSON 上限为 64 KiB，同时限制供应商数、嵌套深度、节点数、数组长度和对象字段数。错误媒体类型、畸形 UTF-8、超限正文、超限元数据或超限选项都会在路由和上游调用前拒绝；客户端取消上传时会立即取消读取。

`stream_format=audio` 时响应保持字节流透传：`mp3` 固定返回 `Content-Type: audio/mpeg`，`pcm` 固定返回 `Content-Type: audio/pcm`。`stream_format=sse` 是 CinaToken 扩展，返回 `text/event-stream`。若上游以 2xx 返回空 body 或与请求不匹配的媒体类型，网关会取消该流并返回脱敏 502；结果不确定时禁止自动重放。
同协议 OpenAI 上游使用 `passthrough`；转到 DashScope SpeechSynthesizer、Qwen-TTS、DashScope 上的 MiniMax，或 MiniMax 官方 `t2a_v2` 时，必须选择对应的显式 adapter。MiniMax 官方适配器是 `minimax-tts`：`voice` 用 MiniMax `voice_id`，格式限 `mp3` / `pcm` / `flac` / `wav`，语速限 `0.5`–`2`，不支持 `instructions`。非流式返回音频字节；`stream_format=sse` 返回 OpenAI speech SSE。最终字符数采用上游 `extra_info.usage_characters`，缺失时不会用输入长度补算。DashScope TTS 则采用上游 `usage.characters`。

默认 `GET /v1/models` **不含** TTS；列出 TTS 请用 `kind=tts`（`kind=audio` 会同时含 ASR）或 `kind=all`。命中可见 `audio.speech` 路由时，`model_info.inbound` 会包含 `{ "protocol": "openai", "operation": "audio.speech" }`。

```bash
curl -sS "$GATEWAY_URL/v1/audio/speech" \
  -H "Authorization: Bearer $USER_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model":"your-tts-model","input":"你好，cinatoken。","voice":"your-voice"}' \
  --output speech.pcm
```

### DashScope 同步 ASR HTTP 透传

`qwen-audio-3.0-asr-flash` 也可走原生 JSON，不经过 OpenAI multipart：

```
POST /dashscope/api/v1/services/aigc/multimodal-generation/generation
Authorization: Bearer <USER_API_KEY>
Content-Type: application/json
```

请求/上游都是 `dashscope` + `audio.transcriptions.multimodal`，adapter 必须是 `passthrough`。网关只替换 `model` 为路由里的供应商模型名，返回上游原生 JSON（`output.text` / `usage.duration`）。契约见 [非实时语音识别](https://help.aliyun.com/zh/model-studio/non-real-time-speech-recognition-for-fun-asr-flash)。Qwen3-ASR 与 Qwen-Audio-3.0 同 URL、不同字段，转换链必须用对应 adapter。

### DashScope 原生实时音频

实时 ASR / TTS 使用 WebSocket 入口：

```text
# run-task 协议（Paraformer / Fun-ASR / CosyVoice 等）：模型与任务写在 run-task 帧里
wss://<gateway>/dashscope/api-ws/v1/inference
# Qwen-Realtime session：模型在查询参数里
wss://<gateway>/dashscope/api-ws/v1/realtime?model=<gateway-model>
Authorization: Bearer <USER_API_KEY>
```

路径与百炼官方一致，官方 SDK 只需把 base 换成网关域名加 `/dashscope`。请求与上游都使用 `dashscope` 协议，事件和二进制音频帧保持原生语义；operation 由入口与 `payload.task` 推断，客户端无需传 `operation`。旧别名 `/v1/dashscope/realtime?model=&operation=` 暂时保留。可用 operation、浏览器子协议鉴权、Node / Workers 运行时差异、Close 码约束与计费见 [DashScope 音频架构](../architecture/dashscope-audio.md)。

### DashScope 语音合成与文件转写透传

| 公开路径 | operation | 说明 |
|----------|-----------|------|
| `POST /dashscope/api/v1/services/audio/tts/SpeechSynthesizer` | `audio.speech` / `audio.speech.stream` | CosyVoice 等 SpeechSynthesizer 模型。`X-DashScope-SSE: enable` 为流式，响应保持 DashScope 原文，按 `usage.characters` 计费 |
| `POST /dashscope/api/v1/services/aigc/multimodal-generation/generation` | `audio.speech.multimodal` | Qwen-TTS 与百炼上的 MiniMax 语音，与同步 ASR、生图共用路径，网关按模型类型分流 |
| `POST /dashscope/api/v1/services/audio/asr/transcription` | `audio.transcriptions.async` | 提交异步 filetrans 任务，立即返回任务 JSON，不计费 |
| `GET /dashscope/api/v1/tasks/{taskId}?model=<gateway-model>` | `audio.transcriptions.async` | 查询任务，响应是任务 JSON；任务成功时按结果时长计费 |

请求与上游都是 `dashscope` 和表中的 operation，adapter 必须是 `passthrough`。网关只替换 `model`。OpenAI 客户端改用 `POST /v1/audio/speech` 或 `POST /v1/audio/transcriptions`，并在路由上选择对应的 DashScope 转换适配器。

### MiniMax 同步语音合成透传

```text
POST /minimax/v1/t2a_v2
Authorization: Bearer <USER_API_KEY>
Content-Type: application/json
```

请求与上游都是 `minimax` + `audio.speech`，adapter 必须是 `passthrough`。非流式 JSON 与 `stream: true` 的 SSE 共用这一路径。网关只替换 `model`。非流式成功响应仍是上游 JSON，音频在 `data.audio`（hex）。计费使用 `extra_info.usage_characters`。`base_resp.status_code` 非 0 时 body 不变，HTTP 状态按业务码改写；SSE 业务错误记入 `stream_error` 且不计费。详见 [MiniMax 音频](../architecture/minimax-audio.md)。

OpenAI 入口使用适配器 `minimax-tts`，调用上面的 `POST /v1/audio/speech`。`voice` 填 MiniMax `voice_id`（例如 `male-qn-qingse`）。非流式响应是音频字节；`stream_format=sse` 是 OpenAI speech 事件。

文件转写透传见下文「MiniMax 文件转写透传」。

### ElevenLabs 文本转语音

```text
POST /elevenlabs/v1/text-to-speech/{voice_id}
POST /elevenlabs/v1/text-to-speech/{voice_id}/stream
POST /elevenlabs/v1/text-to-speech/{voice_id}/with-timestamps
POST /elevenlabs/v1/text-to-speech/{voice_id}/stream/with-timestamps
xi-api-key: <USER_API_KEY>        # 也可用 Authorization: Bearer
Content-Type: application/json
```

请求与上游都是 `elevenlabs` + `audio.speech`，adapter 必须是 `passthrough`；四个变体共用这一 operation。`model_id` 与 `text` 必填，`model_id` 填 Gateway 模型 ID，网关转发时换成路由上的供应商模型名。`voice_id` 只接受字母、数字、`_`、`-`。`output_format`、`enable_logging`、`optimize_streaming_latency` 作为 query 原样转发。按响应头 `x-character-count` 按字符计费，缺失时按 `text` 长度计。上游 `detail.status=quota_exceeded` 改写为 402，`too_many_concurrent_requests`、`system_busy` 改写为 429，以便故障转移。详见 [ElevenLabs 音频](../architecture/elevenlabs-audio.md)。

OpenAI 入口使用适配器 `elevenlabs-tts`，调用上面的 `POST /v1/audio/speech`。`voice` 填 ElevenLabs `voice_id`；`response_format` 支持 `mp3`、`opus`、`pcm`、`wav`（`wav` 与 `pcm` 为 24 kHz），`aac` 与 `flac` 返回 400；`speed` 范围 `0.7`–`1.2`；`instructions` 返回 400。`voice_settings`、`language_code`、`seed` 等官方字段通过 `extra_body` 传入。`stream_format=sse` 返回 OpenAI speech SSE。

---

## 语音转写（Audio Transcriptions）

OpenAI 兼容 Audio Transcriptions API，供桌面 Agent 语音输入等场景调用。鉴权与 Chat 相同（用户 API Key）；模型须配置 **OpenAI 协议**入口路由，且 Route 绑定的 verified Endpoint 必须为实际上游 operation 提供有效 `audio_capabilities`。
OpenAI 兼容 Audio Transcriptions API，供桌面 Agent 语音输入等场景调用。鉴权与 Chat 相同（用户 API Key）；模型须配置请求协议为 **OpenAI** 的路由（上游可以是 OpenAI 透传，也可以经 `dashscope-asr-*`、`minimax-asr-file` 等适配器转换），且 `pricing_profile` 含有效的 Audio 计费配置（见下方双模式）。

```
POST /v1/audio/transcriptions
Authorization: Bearer <USER_API_KEY>
Content-Type: multipart/form-data
```

表单字段：

| 字段 | 说明 |
|------|------|
| `model` | 必填；支持 `id:route_group` 后缀 |
| `file` | 同步转换链必填；音频文件（如 `webm` / `mp3` / `wav` / `ogg` / `m4a`）；Gateway 硬上限约 **25MB** |
| `file_url` | 异步 filetrans（Qwen3 / Qwen-Audio / Fun-ASR / Paraformer 的 async adapter）必填；公网 HTTP(S)/OSS URL。有 `file_url` 时可不传 `file` |
| `language` | 可选；ISO-639-1（如 `zh`、`en`） |
| `response_format` | 可选；`json`（默认）/ `text` / `srt` / `verbose_json` / `vtt` / `diarized_json`（说话人分离模型） |
| `prompt` / `temperature` | 可选；OpenAI 透传原样转发，`minimax-asr-file` 不转发 |

### Endpoint 计费与审计

运行时按候选/最终 Route 的**实际上游 operation**读取 `model_endpoints.audio_capabilities.pricing_by_operation`；入口 operation 与 adapter 转换后的上游 operation 不同也不能借用另一项价目。请求日志**不**落音频二进制。

| meter | 当前状态 | 扣费权威 | 费用口径 |
|-------|----------|----------|----------|
| `duration` / `second` | 支持 | 上游明确返回的 duration，或网关成功解析出的媒体/已验证 PCM 时长 | `ceil_to_increment(max(actual, minimum)) × price + request fee`，再应用 Endpoint discount、Route factor 与用户倍率 |
| `characters` / `unicode_code_point` | TTS 支持 | 已校验请求文本的 Unicode code point 数 | 同上；不会依赖供应商可选的 `usage.characters` |
| `tokens` / `token` | Schema 可声明，数据面暂不支持 | 要求五维权威 token breakdown | 当前无法稳定取得所需分项，因此在 dispatch 前返回 502，不会回退到目录价或估算扣费 |

时长预检仅使用可证明的媒体时长或协议硬上限；最终结算只接受权威上游/媒体事实，不再按文件字节猜测时长。缺失 Endpoint、价目、exact operation 或计量事实时 fail closed。`models.pricing_profile` 和 Admin 静态 Audio preset 只用于目录/迁移兼容，不是路由推理的计费权威；旧 Endpoint 的 `audio_capabilities={}` 必须由管理员显式回填并重新核验。

按秒转写 Endpoint 示例见 [Admin Model Endpoints](./admin.md#model-endpointsadminendpoints)。

示例：

```bash
curl -sS "$GATEWAY_URL/v1/audio/transcriptions" \
  -H "Authorization: Bearer $USER_API_KEY" \
  -F model=whisper-1 \
  -F file=@recording.webm \
  -F language=zh \
  -F response_format=json
```

默认 `GET /v1/models` **不含** ASR 模型；列表可用 `kind=audio` / `kind=all`。目录兼容层仍可依据 legacy `pricing_profile.audio_billing_mode` 识别 kind，但真实可调用与可计费性以 Route 绑定的 verified Endpoint exact-operation 能力为准。
---

## 请求预设（Presets）

Preset 把可复用的模型、Provider、工具与生成参数保存为不可变版本。配置存储在网关数据库中；`messages`、`input`、`prompt`、`stream` 以及协议正文不会写入 Preset。

三种引用方式均可用于 `POST /v1/chat/completions`、`POST /v1/messages` 与 `POST /v1/responses`：

```json
{ "model": "@preset/coding", "messages": [{ "role": "user", "content": "hello" }] }
```

```json
{ "preset": "coding", "model": "openai/gpt-5", "messages": [{ "role": "user", "content": "hello" }] }
```

```json
{ "model": "openai/gpt-5@preset/coding", "messages": [{ "role": "user", "content": "hello" }] }
```

请求字段浅覆盖 Preset；`tools` 例外，会按工具身份合并：同名请求工具覆盖预设工具，预设顺序保持不变，请求新增工具追加。Chat、Messages、Responses 的系统提示分别映射到 system message、顶层 `system`、`instructions`，请求显式提供时以请求为准。

公开读取与配置捕获接口使用普通 Gateway Key：

```
GET  /api/v1/presets?offset=0&limit=50
GET  /api/v1/presets/{slug}
GET  /api/v1/presets/{slug}/versions?offset=0&limit=50
GET  /api/v1/presets/{slug}/versions/{version}
POST /api/v1/presets/{slug}/chat/completions
POST /api/v1/presets/{slug}/messages
POST /api/v1/presets/{slug}/responses
```

也接受 `/v1/presets/...`。三个 POST 是配置捕获接口：只保存并返回 Preset，不执行推理、不访问上游，也不会产生模型费用。新 slug 创建 Preset；调用自己在当前 Workspace 已有的 slug 会创建并指定一个新版本。slug 仅在 Workspace 内唯一；私有 Preset 只有所有者可见，active public Preset 可由同 Workspace 的其他已认证用户读取和显式引用。跨 Workspace、无权限或不存在统一按 `gateway.preset_not_found` 处理，避免枚举私有资源。配置管理不消耗推理预算，但 Gateway Key 必须有效。

门户 `/account/presets` 使用 CinaAuth 会话管理自己的 Preset；对应控制面 API 是 `/api/user/presets`（列表/创建版本）、`/:id/versions`、`/:id/designate`、`PATCH /:id` 与 `DELETE /:id`。要求 `account.read`，所有响应为 `private, no-store`。列表明确返回 `workspaceId` 和 `ownerUserId`，历史明确返回 Workspace、Preset 和 owner；空列表也必须验证归属。

POST 保存配置时会自动指定新版本。PATCH 只修改元信息、可见性或状态，不创建配置版本；DELETE 归档，不硬删除历史。相同当前工作区、本人拥有且 active 的 slug 可继续保存新版本；其他所有者的 slug 不可覆盖，archived 记录需先恢复。Web 在提交前校验配置和提示词边界，保留合法高级配置，屏蔽秘密及请求瞬态字段；错误、日志与变更缓存不保留私密配置正文。管理员在 `/admin/presets` 通过 `/api/admin/presets` 治理全局可见性、状态与指定版本。

## Guardrails 与零数据保留

门户 `/account/guardrails` 可创建不可变版本的 Guardrail，并绑定当前 CinaAuth 用户或其 Gateway API Key。每个个人/组织账户有一条 `Account Default`，作为账户策略上限自动继承到全部 Workspace；每个 Workspace 另有一条自动创建、无需绑定即覆盖全部流量的 `Workspace <workspace-id> Default`。两类默认策略可更新内容与指定历史版本，但不能改名、归档、删除或再次绑定。Account Default 只接受模型/Provider 限制、ZDR 与 `data_collection="deny"`，不接受预算或内容过滤。控制面入口是 `/api/user/guardrails`；普通用户只能修改自己拥有的资源，组织成员可读取本账户默认上限，管理员下发的绑定不能被普通用户覆盖、解绑、改版或归档。

`GET /api/user/guardrails/effective` 会使用当前 Workspace 和 CinaAuth 用户计算只读的有效策略；可选 `api_key_id` 只接受该用户在当前 Workspace 内的 active Key。响应列出实际参与合并的 Account Default、Workspace Default、用户和 Key 策略版本，给出 allowlist 交集、ignore 并集、最严格内置检测、预算层、ZDR/禁止收集要求，以及通过模型/Provider 身份策略的 active Route 候选摘要。服务端随后按当前 Route + Provider 凭据重新证明隐私与 verified Endpoint subject，并执行运行时规划器中与请求无关的静态门禁：供应商状态/凭据/协议、唯一端点绑定、operation capability、output capacity、当前业务时区的实际计费价格，以及有界的近 5 分钟 latency/throughput 样本。响应会明确列出排除原因、未知容量、缺失样本和采样截断。它不会把预览误报为最终可分发承诺：供应商偏好、必需参数、最高价格、请求 token 数及 process/isolate-local circuit state 仍在每次真实请求中复验。响应为 `private, no-store`，不返回正则原文、Provider 凭据、内部 route/endpoint ID、上游私有模型名或任何 subject fingerprint。

控制面要求 `account.read`，并在每个请求重新核对当前 Workspace、账户与资源归属。列表提供 `workspaceId/userId/accountScopeKey/budgetCurrency` 及每行 `canEdit/canArchive/canAssign/canRestore/adminManaged`，界面按这些权威字段区分本人规则、默认规则和管理员托管资源。相同账户跨 Workspace 的 Account Default 可只读呈现，不因此获得修改权限。

只读取本人 Gateway Key 候选时另需 `gateway_keys.manage`；缺少该能力不应阻断用户级规则编辑。有效策略使用文本规划器的定价口径，其 `pricingCurrency` 与规则预算的 `budgetCurrency` 分别展示。精确的 HTTP 409、`success: false`、`code: "guardrail_effective_conflict"` 是可验证的冲突诊断；界面仍可执行已授权的编辑、版本指定或解绑以修正冲突。其他失败或身份/上下文错误保持写入保护。

配置支持：

```json
{
  "allowed_models": ["anthropic/claude-sonnet"],
	"allowed_providers": ["Anthropic"],
	"content_filter_builtins": [
		{ "slug": "secrets", "action": "block" },
		{ "slug": "email", "action": "redact" },
		{ "slug": "regex-prompt-injection", "action": "flag" }
  ],
  "input_filters": [{ "id": "secret", "pattern": "api[_-]?key", "action": "redact" }],
  "output_filters": [{ "id": "internal", "pattern": "internal only", "action": "block" }],
  "budget": { "limit": 100, "period": "monthly" },
  "zdr": { "anthropic": true }
}
```

过滤器使用保守的线性时间正则子集：不允许分组、懒惰量词或无界 `+`/`*`；每个顶层 `|` 分支最多使用一个 `?` 或 `{min,max}`，其中 `max` 不超过 256；固定次数 `{n}` 不超过 4096。需要重复匹配时请使用有界范围，例如 `[a-z]{1,64}@example\\.com`。

确定性内置输入检测支持 `secrets`、`email`、`phone`、`ssn`、`credit-card`、`ip-address` 的 `block | redact`，以及 `regex-prompt-injection` 的 `block | redact | flag`；它会覆盖嵌套消息和 tool arguments。`secrets` 覆盖 OpenRouter 文档列出的 33 种可识别格式，redact 使用 `[SECRET:<format-id>]`，并按官方边界排除裸十六进制、UUID、通用哈希和普通高熵字符串。`flag` 保持正文不变，只记录不含原文的命中类型与计数。需要外部 NLP 能力的 `person-name`、`address` 当前拒绝配置，不会形成虚假策略。

Account Default、Workspace Default、用户级与 Key 级策略同时生效：allowlist 取交集，拒绝列表和过滤器取并集且 `block > redact > flag`，`require_zdr`/模型组 ZDR 取更严格结果，任一账户策略要求 `data_collection="deny"` 时会覆盖调用方的 `allow`。用户与 Key 绑定预算分别检查；Workspace Default 预算同时生成 user 与 key 两个检查，因此一次 Key 调用会计入两者；Account Default 不承载预算。输入过滤发生在上游调用前；非流式输出过滤发生在返回客户端前。流式请求若配置输出过滤会返回 `gateway.guardrail_blocked`，不会先发送未经检查的片段；用户内容不在初始请求体中的入口若无法在后续帧边界执行检测，也会 fail closed。

调用方也可在 Chat、Messages 或 Responses 请求中显式要求 ZDR：

```json
{ "model": "anthropic/claude-sonnet", "provider": { "zdr": true }, "messages": [] }
```

Gateway 只选择管理员已核验、核验时 Route/Provider trust subject fingerprint 与当前配置精确匹配、证据未过期、保留期为 0、禁止训练且明确支持 ZDR 的具体路由。Provider endpoint/API Key/共享渠道，或 Route 上游模型、协议/operation、adapter、`custom_params` 变化后，旧断言立即失效；缺失 fingerprint 的历史记录也 fail closed。共享渠道会在选路后注入不同用户账号，当前没有逐 shared key 的独立证据，因此要求 ZDR 或 `data_collection=deny` 时一律排除共享渠道路由。没有合规路由返回 `gateway.zdr_no_route`；ZDR 请求携带第三方 `tools` 时返回 `gateway.zdr_tools_unsupported`。公开 `/catalog/models` 的 `data_policy_summary` 只统计 subject 仍匹配且非共享渠道的核验路由，且只包含核验路由数、ZDR 是否可用和最近核验时间，不暴露合同、fingerprint 或内部备注。
默认 `GET /v1/models` **不含** ASR / TTS；列表可用 `kind=audio`（ASR + TTS，与管理后台 Kind 对齐）或 `kind=all`。命中可见 `audio.transcriptions` 路由时，`model_info.inbound` 会包含 `{ "protocol": "openai", "operation": "audio.transcriptions" }`。Admin 侧 Kind 判定依据为有效的 `audio_billing_mode`（ASR：`per_second` + `audio` 块，或 `token` + `tiers`；TTS：`per_character` + `audio`），见 [admin.md「pricing_profile」](./admin.md#pricing_profile--price_override-契约adminmodelsadminroutes)。

### MiniMax 文件转写透传

```text
POST /minimax/v1/speech_to_text
Authorization: Bearer <USER_API_KEY>
Content-Type: multipart/form-data
```

请求与上游都是 `minimax` + `audio.transcriptions`，adapter 必须是 `passthrough`。表单沿用 MiniMax 官方字段，网关只把 `model` 换成路由上的供应商模型名；`language` 可以放在请求头，也可以放在表单里由网关转到请求头。响应保持上游原文，按上游 `duration` 按秒计费。OpenAI 客户端改用 `POST /v1/audio/transcriptions` 和适配器 `minimax-asr-file`。详见 [MiniMax 音频](../architecture/minimax-audio.md)。

---

## Embeddings（向量）

需用户 Key，并由管理员为向量模型配置路由。向量模型的 `output_modalities` 为 `embedding`；默认 `GET /v1/models` 不含向量模型，列表请用 `kind=embedding` 或 `kind=all`。

### OpenAI 兼容

```
POST /v1/embeddings
```

```bash
curl -sS http://localhost:8787/v1/embeddings \
  -H "Authorization: Bearer sk-your-api-key" \
  -H "Content-Type: application/json" \
  -d '{"model":"text-embedding-3-small","input":["hello","world"],"encoding_format":"float"}'
```

- 请求体原样透传，网关只把 `model` 改写为上游模型名；`dimensions`、`encoding_format` 等字段由上游解释。
- 路由选路、故障转移、限流与其他 OpenAI 入口一致；可选 `X-Route-Group` 指定路由组。
- 上游需配置 `openai` 协议并启用 `embeddings` 能力：默认由 Base 派生 `{base}/embeddings`，也可在供应商里覆盖。

### Gemini 原生

```
POST /v1beta/models/{model}:embedContent
POST /v1beta/models/{model}:batchEmbedContents
```

- `embedContent` 若请求体带 `model`，会被改写为 `models/{上游模型名}`；`batchEmbedContents` 会改写每个 `requests[].model`。
- 上游需配置 `gemini` 协议的 `models.embed` 能力，URL 模板含 `{model}` 与 `{action}`。

### 计费

向量只按输入 token 计费：`input_tokens × input_price × charged_factor`，输出价与缓存价为 0（模型表单中不展示）。用量取自上游响应：OpenAI `usage.prompt_tokens`（缺失时回退 `usage.total_tokens`），Gemini `usageMetadata.promptTokenCount`。上游未返回用量时该请求不计费，并在请求日志里标记为未计费。请求日志的功能标签为 `embedding`。

## 获取当前用户预算状态

获取当前认证用户的预算使用情况。

### 请求

```
GET /v1/me
```

### 响应

```json
{
  "workspace_id": "personal:user-id",
  "budget_max": 100.00,
  "budget_spent": 15.50,
  "wallet_granted": 20.00,
  "wallet_spent": 3.00,
  "wallet_balance": 17.00,
  "total_remaining": 101.50,
  "budget_period": "monthly",
  "budget_reset_at": "2024-02-01T00:00:00.000Z",
  "billing_currency": "USD",
  "metadata": {
    "plan": "pro",
    "source": "account-service"
  }
}
```

### 字段说明

| 字段 | 类型 | 描述 |
|------|------|------|
| `workspace_id` | string | 当前 Gateway Key 的服务端 Workspace 归属 |
| `budget_max` | number \| null | 预算上限；`null` 表示无限制 |
| `budget_spent` | number | 当前周期已消费金额 |
| `wallet_granted` | number | 累计发放的永久额度 |
| `wallet_spent` | number | 已从永久额度扣除的累计金额 |
| `wallet_balance` | number | 永久额度当前余额，即 `wallet_granted − wallet_spent` |
| `total_remaining` | number \| null | 周期剩余与永久额度余额之和；周期额度不限时返回 `null` |
| `budget_period` | string | 预算周期: `"none"` \| `"daily"` \| `"weekly"` \| `"monthly"` |
| `budget_reset_at` | string \| null | 下次预算重置时间 (ISO 8601) |
| `billing_currency` | string | 计费币种：来自 `system_config.BILLING_CURRENCY` 的 **ISO 4217** 三字码（如 `USD`、`CNY`）；与 `pricing_profile` 单价及本接口预算数值同币；未配置或非法时回退 `USD` |
| `metadata` | object \| null | 优先返回 User metadata，并以 Key metadata 回退或补全（由管理端写入） |

### 示例

```bash
curl http://localhost:8787/v1/me \
  -H "Authorization: Bearer sk-xxx..."
```

> 即使额度已用完或 Key / 用户 RPM 已超限，此端点仍然可以访问（两层限流都不计入）。客户端可使用此端点分别显示周期额度、永久额度和总剩余额度。本接口**不返回** `rate_limit` 配置，限流由管理端设置。

---

## 注意事项

### 预算控制

当 `budget_max` 非空且“周期剩余 + 永久余额”小于等于 0 时，请求会被拒绝并返回 **403** `Budget exceeded`；周期额度用尽但永久余额仍为正时可以继续请求。周期性套餐使用 `budget_period` 为 `daily` / `weekly` / `monthly` 等并由 `budget_reset_at` 驱动重置；购买额度、注册赠额等永久余额通过 Admin `POST /api/admin/users/:id/wallet/credit` 增减。`budget_period = 'none'` 仅关闭周期池的自动重置，不会自动转为永久额度。

### 请求限流

若 Key 或用户配置了 `rate_limit.rpm`，超限返回 **429** `gateway.rate_limited` 与 `Retry-After`。`GET /v1/me` 与 `GET /v1/models` 不计次；详见上文「请求限流」。

### 定价模型

币种由 **`system_config.BILLING_CURRENCY`** 声明（管理后台 **Gateway Config** 或迁移种子默认 `USD`）。Endpoint 价目、legacy `pricing_profile` 与 `users` 的预算字段均按该币种计量；运行时仍会校验 Endpoint currency 与系统币种一致。

LLM 及 token 模式的价格以每百万 token 为单位（per-million-token pricing）：

```
费用 = (常规输入 * input_price
     + 缓存读取 * cache_read_price
     + 缓存写入 * cache_write_price
     + 输出 * output_price) / 1,000,000
```

- `cache_read_price` 和 `cache_write_price` 默认等于 `input_price`
- Images 当前支持安全的按张/参考图 Endpoint 计价；Audio 支持时长和 Unicode 字符 Endpoint 计价，Audio token 及 Image token/megapixel/variant/font/text 暂时 fail closed；Agent Tools 使用固定按次单价。分别见上文对应章节。
- 路由 **`price_override`** 以 **`charged_factor` / `metered_factor`**（及可选分时 **`schedule`**，窗口可带 ISO `days`）相对 Endpoint 标准价计费；嵌套 `metered`/`charged` tiers 忽略。
- 路由级 **`route_group`** 会写入 `api_key_request_logs` 快照。
  - **`standard_cost`（Endpoint 标准价）**：按 chosen verified Endpoint 的权威价目计算，不乘 Route 倍率
  - **`metered_cost`（供应成本）** / **`charged_cost`（用户扣费）**：Endpoint 标准价 × 有效倍率（无 `schedule.mode` 时叠乘；`override` 时窗内用窗口 factor）。Endpoint discount 只进入用户扣费基数；若用户另有计费倍率，只对 Route 算出的用户扣费再乘一次，供应成本与标准价不变。详见 `docs/developers/reference/streaming-billing.md`
- Images 还支持 `per_image` 按张计价，Audio 支持 `per_second` 按时长或 `token` 计价，Agent Tools 使用固定按次单价；分别见上文对应章节。
- 路由 **`price_override`** 以有效期内的 **`provider_factor`** × **`charged_factor` / `metered_factor`**（及可选分时 **`schedule`**，窗口可带 ISO `days`；`schedule.provider` 与另外两侧共用 `mode`）相对官方当刻价计费。`standard_cost` 不乘 `provider_factor`。嵌套 `metered`/`charged` tiers 忽略。
- 路由级 **`route_group`** 会写入 `api_key_request_logs` 快照。
  - **`standard_cost`（官方当刻目录价）**：按当前计费模式从 `models.pricing_profile` 选档后再乘模型官方时段倍率，不乘路由倍率
  - **`metered_cost`（供应成本）** / **`charged_cost`（用户扣费）**：官方当刻价 × 路由有效倍率（无 `schedule.mode` 时叠乘；`override` 时窗内用窗口 factor）。若用户对该目录模型配置了用户计费倍率，再按 `USER_CHARGED_COST_FACTOR_MODE`（`multiply` / `min`）合成最终用户扣费；供应成本与官方当刻价不变。详见 `docs/developers/reference/streaming-billing.md`
- `users.budget_spent` 仅按最终 `charged_cost` 累加

### 使用量追踪

每次请求会记录到 `api_key_request_logs`，主要包括：

- Token 使用量（输入/输出/缓存读取/缓存写入/推理等）
- `metered_cost` / `standard_cost` / `charged_cost`（目录选档 × 官方时段得到 `standard_cost`，再 × 路由倍率；用户扣费再可选乘用户计费倍率；见上）
- `route_group`（请求时选用的路由快照）
- `request_protocol` / `request_operation` 与 `upstream_protocol` / `upstream_operation`
- `model_surface_id`、`route_pool_id`、`route_target_id`、`adapter`、`route_trace`
- 跨模型 fallback 请求在 `route_trace.model_fallback` 中记录 `original_model`、`requested_models`、`final_model`、`fallback_count` 与脱敏 attempts
- 延迟、状态（success/error/incomplete/cancelled 等）
- 原始 usage（`raw_usage`）

### 提供商故障转移

同一 Request Surface 指向一个 Route Pool，Pool 内支持多条 **model_routes** Target（每条指向一个 Provider；**一个 Provider = 一把 `api_key`**）。调度由 `failoverDispatch` + `buildRouteAttemptPlan` 完成；拓扑见 [route-topology.md](../architecture/route-topology.md)，完整分支与场景表见 [proxy-request-lifecycle.md](../architecture/proxy-request-lifecycle.md)。

**排序与 failover**：

- **层**：按 `model_routes.priority` **降序**（数字越大越先试）。
- **同层**：按生效策略排序（默认 **`hash_affinity`**：加权 Rendezvous，利于 prompt cache；另有 `weighted_random` / `weight_priority` / `weighted_round_robin`），权重为 `model_routes.weight`。
- **跳过**：`providers.status = disabled`、无 `api_key`，或处于 **provider 熔断** 的候选不参与本次 attempt。
- **全部不可用**（均熔断）：网关直接返回 **429**，响应体为 `{ "error": { "code": "upstream_capacity_exhausted", ... } }`，并带 `Retry-After`；**不调用上游**。
- **有可试路由时**：按序打上游；可重试失败则换下一 Provider；全部 attempt 失败则返回**最后一次**上游响应。

客户端显式提供 `models` / `fallbacks` 时，完成当前模型内 Provider failover 后可继续尝试下一模型。跨模型切换计入 timing metadata 的 `model_fallback_count`，最终日志与计费归属于实际选中的模型。

**可重试并换 Provider**：上游 `429`、`5xx`、`401`、`403`、网络/`fetch` 失败（524 / fetch 仅同次 failover，不跨请求熔断）。熔断按 **`providers.id`**：429 优先读 `Retry-After` 或递增退避；401/403 约 **5min**；普通 5xx 连续 3 次后约 10s。

**User+model 熔断**（与 provider 熔断独立，按 `userId + modelId`，退避 **20s → 1min → 3min → 5min → 10min**；见 [proxy-request-lifecycle.md](../architecture/proxy-request-lifecycle.md) §2.2）：

- **敏感内容**（上游错误文案命中内容安全关键词）：chat / messages / gemini / images / audio **均**触发；短路 **429** `circuit.sensitive_content`。
- **普通上游 400**：chat / messages / gemini 触发；短路 **400** `circuit.client_error`（回放原文）。**`/v1/images/*`、`/v1/audio/transcriptions` 不记、不短路**普通 400，便于客户端修正尺寸/格式等后立即重试。

**不重试**（立即返回）：`400`、`404` 等请求本身错误；Images 客户端取消 / Gateway 超时合成的 504。

**策略配置**（运维侧，对客户端透明）：Route Pool 可用 `route_pools.strategy` 精确覆盖；其后依次解析 `models.route_policy` 与全局 `system_config.ROUTE_STRATEGY`。解析顺序见 [route-strategies.md](../reference/route-strategies.md)。

用量日志会写入最终选用（或最后失败）的 Surface / Pool / Target，以及 **`provider_key_id`**（= provider id）、**`provider_key_label`**（= provider name）、**`provider_key_fingerprint`**（密钥指纹，不含明文）。

### Route 默认参数合并

<a id="route-默认参数合并"></a>

`model_routes` 支持 route 级默认参数字段 **`custom_params`**（JSON 对象字符串）。落库形状为信封：

```json
{
  "headers": {
    "HTTP-Referer": "https://example.com",
    "X-Title": "My App"
  },
  "body": {
    "thinking": { "type": "enabled", "clear_thinking": false },
    "stream": true
  },
  "force_override": {
    "headers": true,
    "body": true
  }
}
```

- 空配置为列值 `NULL`
- 可只有 `headers`、只有 `body`，或带上 `force_override` 的一侧 / 两侧
- **`force_override` 及其子键仅在为 true 时写入**；缺省 = 该侧客户端同名值优先
- 历史扁平对象（顶层除 `headers` 外即请求体）运行时仍可读，两侧强制覆盖都视为关；下次在管理后台保存时会规范成信封

网关在转发到上游前会进行两层合并。默认优先级从低到高：

1. `custom_params.body`（旧扁平则去掉保留键 `headers` 后的其余键）
2. 用户请求体

信封 **`force_override.body`: true** 后，同名键改为路由覆盖客户端；只在一侧出现的键仍会保留（例如客户端的 `messages`）。**`force_override.headers`** 只作用于路由已配置的 HTTP 头，与请求体开关独立。

合并规则：

- 对象：递归深度合并
- 数组：赢家一侧的数组整体替换
- 标量 / `null`：以赢家为准
- `model` 始终由 route 的 `provider_model_name` 强制覆盖

OpenAI 生图、语音合成和转写入口走转换适配器时，用户请求体先由适配器改写成上游结构，客户端未被入口解析的字段再作为额外字段合并；完整顺序和受保护路径见 [OpenAI 入口的额外字段](../architecture/adapters-and-drivers.md#openai-入口的额外字段)。

示例（`model_routes.custom_params` 列中存放的 JSON 对象；OpenAI 风格信封）：

```json
{
  "headers": {
    "HTTP-Referer": "https://example.com",
    "X-Title": "My App"
  },
  "body": {
    "temperature": 0.7,
    "response_format": { "type": "json_object" },
    "provider_options": { "foo": "bar" }
  }
}
```

如果用户请求：

```json
{
  "model": "gpt-4.1",
  "messages": [{ "role": "user", "content": "hi" }],
  "temperature": 0.2
}
```

则默认情况下最终上游请求中的 `temperature` 为 `0.2`（用户覆盖默认），`provider_options` 会保留。若该路由 `force_override.body` 为 true，则 `temperature` 为 `0.7`，`messages` 仍来自客户端。

**`headers`** 是上游 **HTTP 头**，不是请求体字段：转发前会从 JSON 中剥离，并合并到出站请求头。仅处理路由里配置过的头名：默认客户端同名请求头优先；`force_override.headers` 为 true 后改为路由值优先。未在路由中配置的客户端头不会转发到上游。网关写入的鉴权头（`Authorization` / `x-api-key` / `x-goog-api-key`）、`Content-Type` 与 hop-by-hop 头不可被 `headers` 或客户端覆盖；其余键（如 `HTTP-Referer`、`anthropic-version`）可以追加或覆盖驱动默认值。`headers` 缺省或为 `{}` 时行为与改造前相同。

各厂商 `thinking` / `reasoning` / `reasoning_effort` 等字段的 JSON 形态见 **[渠道模型思考参数配置说明](../reference/provider-thinking-configs.md)**。在 Route 的 `custom_params.body` 中写入默认值后，客户端未传该字段时会合并进上游请求；未开启该侧强制覆盖时，客户端显式传入以客户端为准。

### Provider 级默认参数（可选的下界）

<a id="provider-级默认参数"></a>

`providers` 支持一份可选的 **Provider 级** `custom_params`（JSON 对象字符串），按**上游协议**分组：

```json
{
  "openai": {
    "headers": { "HTTP-Referer": "https://example.com", "X-Title": "My App" },
    "body": { "max_tokens": 4096 }
  },
  "gemini": {
    "body": { "generationConfig": { "maxOutputTokens": 8192 } }
  }
}
```

- 每个分组的 `headers` / `body` 形状与上面 Route 级信封里的同名字段一致（受保护头同样不可配置）。
- Provider 层**没有** `force_override`；强制覆盖仍只能在 Route 上配置。
- 这是该 Provider 下**所有** Route 的默认值下界：Route 不配置同一字段时自动继承 Provider 的值；Route 配置了就覆盖 Provider。每条 Route 只会用到 Provider 配置里与自己 `upstream_protocol` 一致的那个分组，协议不匹配的分组不生效。

合并发生在 Route 的「有效参数」生成阶段，先于本节前面描述的「Route 默认参数合并」，因此下游行为完全一致，只是多了一层更低优先级的默认值：

```text
请求头：协议默认头 < Provider.headers < Route.headers < 客户端头（Route 未开 force_override.headers 时）
请求体：适配器默认 < Provider.body  < Route.body  < 客户端同名字段（Route 未开 force_override.body 时）
```

**`force_override.body` 为 true 时，整份合并后的有效 body（包含其中的 Provider 默认值）一起对客户端生效强制覆盖**，不是只强制 Route 自己配置的那几个键——例如 Provider 配了 `max_tokens: 4096`、Route 只对 `temperature` 打开了 `force_override.body`，客户端传 `max_tokens: 100` 时最终仍是 `4096` 生效。

Provider 未配置 `custom_params`，或某协议分组为空时，行为与改造前完全一致。原生透传入口（DashScope / MiniMax / ElevenLabs / Volcengine 的直连路径）不合并 body 默认值（仍只替换 `model`），但 headers 会按上面的优先级正常合并，因此配置了 Provider 级 headers 后，这些入口的实际上游请求头也会相应变化。
