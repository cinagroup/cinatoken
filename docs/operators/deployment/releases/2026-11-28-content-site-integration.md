# 2026-11-28 CinaToken 内容站整合发布记录

## 当前状态

[PR #24](https://github.com/cinagroup/cinatoken/pull/24) 已合并，Web 与管理后台（Admin）的目录配置已发布。公开页面、接口和全部资源通过生产验收。**管理员会话已过期，模型与供应商导入预览仍待登录后验收，不能据此记录宣布所有批次完成。** 本轮未执行导入写入或数据库迁移。

结构化证据见 [同名 JSON 记录](./2026-11-28-content-site-integration.json)。完整目标仍以 [网站整合验收清单](../../../../packages/docs-site/sync/implementation-plan.md) 为准。

## 内容与来源

- 82 个双语页面，指南覆盖原方案的 30 个主题；包含全文搜索、更新归档、配置参考和同域导航。
- 参考目录包含 206 个模型与 69 个供应商模板；实时可调用目录仍为原有 3 个模型。参考模板不代表已开通模型或已应用到数据库。
- 更新列表区分 3 条 CinaToken 原创记录与 26 条上游历史，保留上游日期和来源身份。
- `OctaFuse/octafuse-website` 的结构调研固定于 `0d3984bad9b40b7091d9d9f56146df6a85a43ad3`。未复制其未声明许可的源码、文章或素材。
- 参考模板来自本仓库已有许可的预设，固定于 `8fbaa084eeab5a0506f32f27da383e8f457836d0`；公开供应商数据已去除部署私有字段。

## 发布版本与冻结产物

| 项目                          | 值                                                                 |
| ----------------------------- | ------------------------------------------------------------------ |
| 已部署 Web 源码               | `172b4a3564da5bbaf0c046f0360323a60b16ebdb`                         |
| Web 版本，100% 流量           | `babf2a84-e388-464e-a8d8-d44154e3bd05`                             |
| Admin 配置版本，100% 流量     | `1a5df2f1-ce7d-40f8-8eed-c329c1983c69`                             |
| 代理服务（Proxy），保持原版本 | `61f176e3-c3d6-414b-beb3-0cf902b15821`                             |
| 冻结发布目录                  | `production-20261128-content-172b4a3564da`                         |
| 发布清单 SHA-256              | `665cf1860a0b314cb562aa02d75116dd78d151504188c768ec7d0c61cab48956` |
| 保留资源                      | 559 个文件，14 天保留窗口，11 个源码归档                           |

产物直接取自精确主分支提交的 CI，再与上一激活产物 `production-20261128-docs-8fbaa084eeab` 合成。全部资源具有完整源码映射；未改写历史归档。

当前搜索索引位于 `/docs-assets/search/4ebfb739966c85bbe787d8c99dc6fcc866e0cb91ccf5cfad9709f18a1fa5c132/`，共 101 个文件。内容摘要覆盖索引所有成员；构建测试已证明后续发布能保留旧索引及其源码归档。本次上一线上版本尚无搜索索引。

Web 的 33 个变量、服务绑定及原有路由均保留；`workers.dev` 与预览访问仍关闭。

## Admin 目录来源

`CATALOG_BASE_URL` 已设置为 `https://cinatoken.com/reference`，同时增加兼容标志 `global_fetch_strictly_public`，使同区域公共请求经过站点路由。原有 29 个绑定、兼容日期、日志和可观测性设置均保留。

本次采用配置版本更新。新旧版本的全部代码模块逐字节相同：`worker.js` 为 22,270,309 字节，SHA-256 为 `3659f6169190c0321c2dd836739975b53e437ffdebddfa76bdadfe6949b82058`。配置更新改变了不透明的脚本 ETag，因此使用实际模块摘要证明代码一致，不使用 ETag 作为证明。

待补充的人工验收：重新完成管理员登录，在模型（Models）与供应商（Providers）的导入界面打开目录预览，分别确认 206 / 69 条内容及加载结果。此步骤只读，不提交导入。

## 已完成的验证

- [精确主分支 Web CI](https://github.com/cinagroup/cinatoken/actions/runs/46181281662)：Web 与 Admin 检查、类型、构建通过；Web 测试 2,307 项通过，零失败。两个 Web Docker 镜像、Nginx HTTP 与隔离公开 SSR 冒烟均通过。
- 本地原生 Nginx 的 38 项检查通过，覆盖文档开关、别名、目录接口、XML MIME 和缓存行为。
- 生产 HTTP 209 项检查通过：82 个页面的 GET/HEAD、canonical/hreflang、CSP、目录与厂商接口、ETag/304、OPTIONS/CORS、类型化 404、旧书签、四语言导航、站点地图和 RSS。XML 解析确认 82 个站点地图条目与 3 条原创更新。
- 559 个生产资源逐个通过 GET/HEAD、字节数、SHA-256 与缓存策略核对，零失败。
- 生产浏览器验收覆盖桌面与 390 × 844 手机视口：中文查询返回 18 项，英文模型查询返回正确条目；快捷键与空结果有效；模型结果定位至第 4/11 页并聚焦对应标题；供应商筛选为 1 条，原创更新筛选为 3 条；无横向溢出，分页按钮对齐，正常流程无控制台警告或错误。
- 本轮临时本地预览服务、测试标签已关闭，视口覆盖已重置；本地 Wrangler 配置已恢复为 D1 预览配置。

## 来源同步治理

[手动来源审阅流程](https://github.com/cinagroup/cinatoken/actions/runs/46181882723) 已在本次主分支提交上成功执行，产出 `website-source-review` 补丁。审阅结果只有 3 处来源提交号更新，模型和供应商内容未变；未应用该无内容变化的补丁。补丁 SHA-256：`93d79d156fe6b4018bb3444b5d6c84b123b9db2198205cfa570404bbc1f242ed`。

该流程只有读取权限，不能创建 PR 或发布价格。实际内容更新仍须显式固定来源、执行漂移检查并经过 [审阅清单](../../../../packages/docs-site/sync/review-checklist.md)。

## CI 的已知限制

不能把本次记录表述为整个仓库 CI 全绿。[代理运行时检查](https://github.com/cinagroup/cinatoken/actions/runs/46181281577) 的两项失败与 [此前主分支基线](https://github.com/cinagroup/cinatoken/actions/runs/46120972581) 相同：

- `dispatch-safety` 的取消观察结果为 `null`，期望 `observed`。
- `native-financial-consumer` 返回 `outcome_unknown`，期望 `run_drained`。

本轮未修改或部署对应代理与财务运行时代码。[Node + Postgres 工作流](https://github.com/cinagroup/cinatoken/actions/runs/46181281451) 的容器冒烟任务成功；辅助 Admin 检查任务在 lint 步骤被取消，不能计作通过。精确主分支的独立 Web CI 中 Admin 类型、契约与构建已通过。

## 回退顺序

完整回退到本次目录接口上线之前，必须先恢复 Admin 目录来源，再回退 Web，以免 Admin 指向已不存在的接口：

1. 将 `cinatoken-admin` 恢复为 `01d289a9-f518-499a-a2f2-f2b882c42111` 的 100% 流量。
2. 确认旧目录来源及后台正常，再将 `cinatoken-web` 恢复为 `2a789976-171b-4a9a-a5d2-3df30a4a8f87` 的 100% 流量。
3. 复查路由、原有变量、服务绑定、登录、实时模型目录与资源交付。

仅关闭 `CINATOKEN_WEB_DOCS_ENABLED` 会停用文档页面，参考目录接口及既有资源仍保留，不能替代完整版本回退。不要删除冻结资源和源码归档来回退。
