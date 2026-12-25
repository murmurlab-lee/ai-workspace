# Atelier AI 工作台：开源自部署 MVP 改造清单

> 规划基线：2026-12-22。目标是让其他设计团队可以下载、自部署并安全使用，而不只是运行浏览器交互 Demo。
>
> 进度更新：2026-12-25 已整理版本三正式版 `0.3.0`。第四轮复核的 4 项 P1 与 1 项 P2 已完成本地修复和专项回归，逐条回复见 `REVIEW_RC1_TO_V3.md`；第三轮回复见 `REVIEW_V3_TO_RC1.md`，仍不替代外部复核。v3 保留 Demo → Team 初始化、成员分享与密码重置、删除与停用管理、存储管理和部署说明。当前验收与保留边界见 `RELEASE_V3.md`。PDF 预解析预算、队列行级存储和完整操作系统沙箱仍未完成；GitHub Actions 远端运行、正式仓库标签与公开发布不提前记作完成。本文件保留原始规划，S3 及后续发布路线见第 15 节。

## 1. 产品目标

### 1.1 本版要做到

- 保留现有 UI、Skill Registry、动态表单、项目空间、任务中心、成果库和 API 队列体验。
- 默认只依赖一个 Node.js 服务和一个 SQLite 文件，不强制安装 PostgreSQL、Redis 或 OSS。
- 支持初始超级管理员设置、成员登录、管理员与成员两角色、项目级访问控制。
- 任务、队列、成员、项目、成果、提醒和活动均以服务端数据为准。
- 默认使用本地磁盘保存文件，通过 `StorageAdapter` 可选接入 OSS／S3。
- 保留模拟 Worker 作为演示能力，同时提供独立 Worker 启动方式。
- 数据库迁移、开源自动化测试、备份恢复命令及干净目录恢复演练已落地。

### 1.2 本版明确不做

- 微服务、多区域、多实例调度和 Kubernetes。
- 企业 SSO、复杂组织架构和自定义角色。
- 强制 PostgreSQL／Redis 才能运行。
- 完整聊天、评论流和复杂审批系统。
- 宣称模拟模型执行是真实生成能力。

## 2. 推荐架构基线

- **运行环境**：Node.js 24。
- **前端**：保留 React＋Vite，生产环境由同一服务托管前端与 `/api`。
- **数据库**：SQLite，启用外键、WAL 和事务；使用参数化 SQL，禁止拼接用户输入。
- **认证**：用户名／密码登录，随机会话令牌，HttpOnly Cookie。
- **授权**：服务端中间件统一校验用户、角色、项目成员关系和 Worker 权限。
- **文件**：默认本地私有目录，不直接暴露为静态目录；下载前必须鉴权。
- **队列**：保留 `JobQueueService` 的入队、租约、心跳、推进、完成和失败协议，将 JSON 仓储替换为 SQLite 事务实现。
- **Worker**：演示模式可使用模拟工作流；团队模式使用 `npm run worker` 启动独立进程。
- **配置模式**：`APP_MODE=demo|team`。Demo 用于体验，Team 用于私有部署；Team 模式禁止静默回退到浏览器数据。

## 3. 现有数据迁移映射

| 当前位置 | 当前数据 | MVP 服务端归属 |
| --- | --- | --- |
| `atelier-demo-members-v5` | 成员、角色、额度 | `users`、`usage_ledger` |
| `atelier-demo-projects-v2` | 项目与项目成员 | `projects`、`project_members` |
| `.data/atelier-jobs.json` | 任务、事件、租约、频率、幂等 | `jobs`、`job_events`、`queue_leases`、`queue_starts`、`idempotency_keys` |
| `atelier-demo-artifacts-v3` | 成果与文件元数据 | `artifacts`＋本地存储／OSS |
| 浏览器通知数据 | @ 提醒 | `notifications` |
| 浏览器活动数据 | 项目与成员活动 | `activities` |
| 本地 Registry／客户端 manifest | Skill 版本与任务快照 | `skill_versions`，由服务端解析 |
| 浏览器 API 配置 | Provider、Skill 路由、容量 | `api_providers`、`api_integrations` |
| 前端 Worker ID | 浏览器模拟 Worker | 独立 Worker＋环境变量 `ATELIER_WORKER_TOKEN`；多 Worker 账号表留作后续扩展 |

## 4. SQLite 数据表清单

所有时间统一保存 ISO 8601 UTC 字符串；ID 使用不可预测的 UUID。数据库只保存密码哈希和会话令牌哈希，不保存可逆密码或明文会话令牌。

### 4.1 系统与认证

- [ ] `schema_migrations`
  - `version`、`applied_at`。
  - 每次启动按顺序执行未应用迁移，禁止手动修改历史迁移。

- [ ] `users`
  - `id`、`username_normalized`（唯一）、`display_name`、`initials`、`job_title`。
  - `password_hash`、`access_role`（`admin|member`）、`is_super_admin`。
  - `quota_limit`、`created_at`、`updated_at`、`disabled_at`。
  - 只允许一个初始超级管理员由安装流程创建；后续可转让。

- [ ] `sessions`
  - `id`、`user_id`、`token_hash`（唯一）、`created_at`、`last_seen_at`、`expires_at`。
  - 登录成功轮换会话，退出或禁用用户时撤销会话。

- [ ] `invites`
  - `id`、`token_hash`、`invited_by`、`display_name`、`access_role`、`expires_at`、`used_at`。
  - 一次性邀请链接只展示一次；过期或被使用后不可再次设置密码。

### 4.2 项目与协作

- [ ] `projects`
  - `id`、`name`、`description`、`created_by`、`created_at`、`updated_at`、`archived_at`。
  - 项目归档不删除任务和成果。

- [ ] `project_members`
  - `project_id`、`user_id`、`created_at`。
  - 主键 `(project_id, user_id)`；全局管理员自动拥有项目访问权，无需重复写入。

- [ ] `notifications`
  - `id`、`recipient_id`、`sender_id`、`job_id`、`project_id`、`trigger`、`created_at`、`read_at`。
  - 接收人必须是管理员或该项目成员。

- [ ] `activities`
  - `id`、`actor_id`、`action`、`project_id`、`job_id`、`message`、`metadata_json`、`created_at`。
  - 安全敏感日志不得记录密码、会话、Worker Token 或 API Key。

### 4.3 Registry 与 API 配置

- [x] `skills`（S3 已落地）
  - 当前展示名、状态、当前发布版本和来源摘要；内置 Skill 只播种缺失记录，不覆盖管理员修改。
  - 草稿、已发布、已停用与 Manifest 校验、Adapter 就绪、适配测试状态分别管理。

- [x] `skill_versions`（S3 已落地）
  - `id`、`skill_id`、`version`、`status`、`manifest_json`、`published_at`、`created_by`，并保存 GitHub 地址、commit、入口文件和许可证等来源。
  - `(skill_id, version)` 唯一；已发布版本的 Manifest、来源和创建信息由触发器保护，不可改写或删除。
  - 创建任务时由服务端按版本 ID 读取 manifest，不能信任客户端上传的完整 manifest；真实 Adapter 由服务端白名单独立判定。

- [ ] `api_providers`
  - `id`、`name`、`service`、`model`、`health_url`、`endpoint`、`credential_env`。
  - `max_concurrent`、`requests_per_minute`、`status`、`last_checked_at`、`status_message`。
  - 密钥仅引用服务端环境变量或加密秘密引用，不把密钥值写入数据库和浏览器。

- [ ] `api_integrations`
  - `id`、`skill_id`、`provider_id`、`capability`、`updated_at`。
  - `skill_id` 唯一；Provider 可挂载多个 Skill。

### 4.4 任务与队列

- [ ] `jobs`
  - 保留当前 `Job` 的身份、所有者、项目、状态、进度、阶段、尝试次数和快照。
  - `manifest_snapshot_json`、`input_snapshot_json` 由服务端写入。
  - `owner_id` 来自登录会话，不能来自客户端指定。
  - `queue_key`、`queue_provider_name`、`queued_at`、`available_at`、`started_at`。
  - `estimated_cost`、`actual_cost`、`created_at`、`updated_at`。

- [ ] `job_events`
  - `id`、`job_id`、`event`、`step_id`、`progress`、`message`、`time`。
  - 使用追加写入，不覆盖历史事件。

- [ ] `queue_leases`
  - `job_id`（唯一）、`lease_id`（唯一）、`worker_id`、`queue_key`、`attempt`。
  - `leased_at`、`expires_at`、`request_id`。
  - 租约领取、容量检查和任务状态更新必须处于同一 SQLite 事务。

- [ ] `queue_starts`
  - `job_id`、`queue_key`、`started_at`、`lease_id`。
  - 用于跨重启计算 RPM，不依赖任务当前唯一的 `startedAt`。

- [ ] `idempotency_keys`
  - `scope`、`key`、`response_json`、`created_at`。
  - `(scope, key)` 唯一；创建、完成、失败和租约请求分别使用不同 scope。

- [ ] `worker_tokens`（后续多 Worker 账号扩展，当前未建表）
  - 未来字段：`id`、`name`、`token_hash`、`queue_keys_json`、`created_at`、`last_used_at`、`revoked_at`。
  - 当前 S2 使用单个环境变量 `ATELIER_WORKER_TOKEN`（32–512 字符），不建立数据库 Worker 账号，也不支持按队列分别授权。
  - Worker 只能使用 `Authorization: Bearer …`，不能使用普通成员或管理员会话领取任务；Token 摘要恒定时间比较，服务端覆盖请求体中的 `workerId`。

### 4.5 成果、文件与额度

- [ ] `artifacts`
  - `id`、`job_id`、`project_id`、`owner_id`、`skill_version_id`。
  - `name`、`type`、`extension`、`preview`、`description`、`created_at`。
  - `mime_type`、`byte_size`、`storage_driver`、`storage_key`。
  - `storage_key` 是服务端生成的对象键，不接受客户端构造路径。

- [ ] `upload_sessions`
  - `id`、`artifact_id`、`created_by`、`driver`、`storage_key`、`byte_size`、`expires_at`、`completed_at`。
  - 上传完成时校验大小、会话归属和过期时间。

- [ ] `usage_ledger`
  - `id`、`user_id`、`job_id`、`attempt`、`points`、`created_at`。
  - `(job_id, attempt)` 唯一，作为只结算一次的数据库约束。
  - 排队预占按服务端未完成任务计算，完成扣点写入账本，失败释放预占但不写完成扣点。

## 5. 登录与会话安全清单

- [ ] 第一次启动且 `users` 为空时开放 `/setup`；创建初始超级管理员后立即关闭安装入口。
- [ ] 密码使用带随机盐的 `scrypt` 或 Argon2id 哈希，禁止 SHA-256 直接哈希密码。
- [ ] 会话令牌至少 256 位随机值；Cookie 只携带令牌，数据库只保存令牌哈希。
- [ ] Cookie 设置 `HttpOnly`、`SameSite=Lax`、`Path=/`；HTTPS 部署必须加 `Secure`。
- [ ] 登录、退出、修改密码后轮换或撤销会话，防止会话固定。
- [ ] 登录接口做频率限制，错误信息不区分“用户不存在”和“密码错误”。
- [ ] 所有写请求校验同源 `Origin`；如未来支持跨站 Cookie，再增加显式 CSRF Token。
- [ ] API 返回统一错误：未登录 `401`、已登录但无权限 `403`、状态冲突 `409`、请求无效 `400`。
- [ ] 对不希望暴露存在性的跨项目资源，可统一返回 `404`。
- [ ] 默认安全响应头：禁止 MIME 猜测、合理 CSP、frame 限制；日志默认脱敏。

## 6. 权限矩阵

保留“管理员／成员”两角色；超级管理员是管理员上的特殊标记，不是第四种业务角色。

| 操作 | 超级管理员 | 管理员 | 成员 | Worker |
| --- | --- | --- | --- | --- |
| 创建初始管理员 | 仅安装流程 | 否 | 否 | 否 |
| 创建／邀请成员 | 是 | 是 | 否 | 否 |
| 调整管理员身份 | 是 | 否 | 否 | 否 |
| 禁用成员 | 是 | 是，不能操作超级管理员 | 否 | 否 |
| 新建、编辑、归档项目 | 是 | 是 | 否 | 否 |
| 管理项目成员 | 是 | 是 | 否 | 否 |
| 管理 Skill 与 API | 是 | 是 | 否 | 否 |
| 查看项目、任务和成果 | 全部 | 全部 | 仅已授权项目 | 仅执行所需任务 |
| 在项目中创建任务 | 是 | 是 | 已授权项目 | 否 |
| 确认、重试任务 | 是 | 是 | 已授权项目内允许 | 否 |
| 移动任务到其他项目 | 是 | 是，目标项目也需可管理 | 否 | 否 |
| @ 项目成员 | 是 | 是 | 同一项目成员 | 否 |
| 下载成果 | 是 | 是 | 仅已授权项目 | 仅登记成果所需 |
| 领取、心跳、完成、失败 | 否 | 否 | 否 | 仅 Token 允许的队列 |

### 每个请求都必须执行的检查

- [ ] 从会话获得用户，不读取客户端传入的 `ownerId`。
- [ ] 根据项目 ID 查询权限，不只检查按钮是否显示。
- [ ] 对任务和成果先取得其真实 `project_id`，再检查项目访问权。
- [ ] 修改 Skill 绑定时不影响已保存的任务快照。
- [ ] 管理员的“全部项目”权限与成员的项目授权使用同一套服务端权限函数。
- [ ] 禁用用户后，已有会话立即失效。

## 7. HTTP API 改造清单

### 7.1 安装与认证

- `GET /api/auth/status`：返回模式、是否需要安装、当前登录状态。
- `POST /api/auth/setup`：仅数据库无用户时可用。
- `POST /api/auth/login`：登录并设置会话 Cookie。
- `POST /api/auth/logout`：撤销当前会话。
- `GET /api/auth/me`：返回当前用户和可见权限摘要。
- `POST /api/auth/change-password`：验证旧密码并撤销其他会话。

### 7.2 工作区、项目与成员

- `GET /api/workspace`：只返回当前用户可见的项目、成员、提醒和必要活动。
- `GET/POST /api/projects`。
- `GET/PATCH /api/projects/:id`。
- `PUT /api/projects/:id/archive`。
- `PUT /api/projects/:id/members`。
- `GET/POST /api/members`。
- `PATCH /api/members/:id/role`：仅超级管理员可调整管理员身份。
- `PUT /api/members/:id/projects`。
- `POST /api/members/:id/disable`。
- `GET /api/notifications`、`PUT /api/notifications/:id/read`。
- `GET /api/activities?projectId=…&jobId=…`。

### 7.3 Registry、Provider 与额度

- [x] `GET /api/skills`、`GET /api/skills/:id/versions`。
- [x] `POST /api/skills`、`POST /api/skills/:id/versions`：管理员。
- [x] `PATCH /api/skills/:id`、`POST /api/skills/:id/publish`、`POST /api/skills/:id/disable`：管理员；改名不改写历史 Manifest，停用保留历史任务与成果。
- `GET/POST /api/providers`、`PATCH /api/providers/:id`：管理员。
- `POST /api/providers/:id/test`：管理员，服务端发起真实检测。
- `PUT /api/skills/:id/provider`：管理员。
- `GET /api/usage`：管理员看团队，成员只看自己的摘要。

### 7.4 任务

- `GET /api/jobs`：服务端按权限过滤，不支持通过参数查看其他项目。
- `POST /api/jobs`：从会话确定 owner，从 Registry 取得 manifest，检查项目与额度。
- `GET /api/jobs/:id`：检查任务所属项目。
- `POST /api/jobs/:id/confirm`。
- `POST /api/jobs/:id/retry`。
- `PATCH /api/jobs/:id`：仅允许提醒、项目移动等白名单字段。
- `POST /api/jobs/rename-project`：服务端校验并同步任务和成果项目归属。
- `GET /api/jobs/:id/events`。

### 7.5 成果与文件

- `GET /api/artifacts`、`GET /api/artifacts/:id`。
- `POST /api/artifacts/:id/uploads`：创建本地或 OSS 上传会话。
- `POST /api/storage/uploads/:uploadId/complete`。
- `GET /api/artifacts/:id/download`：本地文件鉴权下载。
- `POST /api/storage/files/:fileId/download-url`：OSS 短时签名地址。
- 成果列表不再从浏览器任务快照临时生成；Worker 完成事务同时写入成果元数据和用量账本。

### 7.6 Worker

独立 Worker 使用 `/api/worker/*` 和 Bearer Token；普通用户或管理员 Cookie 不能替代。原 `/api/queue/*` 保留为管理员会话接口。

- `POST /api/worker/queue/lease-next`。
- `POST /api/worker/queue/heartbeat`。
- `POST /api/worker/queue/progress`。
- `POST /api/worker/queue/execution`。
- `POST /api/worker/queue/complete`。
- `POST /api/worker/queue/fail`。
- `POST /api/worker/jobs/:id/providers`：仅下发当前任务 manifest 声明的 Provider 角色。
- `POST /api/worker/jobs/:id/input-files/:fileId/content`：仅下载当前任务声明的输入文件。
- `POST /api/worker/jobs/:id/uploads`、`PUT /api/worker/jobs/:id/uploads/:uploadId/content`、`POST /api/worker/jobs/:id/uploads/:uploadId/complete`：上传归属当前任务与有效租约的过程／成果文件。

## 8. 前端改造清单

- [ ] 新增 `features/auth`：安装页、登录页、会话恢复和修改密码。
- [ ] `useWorkspace` 改为服务端 Repository；保留本地 Repository 仅供 Demo。
- [ ] 团队模式移除“切换成员”演示入口；Demo 模式可以保留。
- [ ] `ApiClient` 统一处理 `401`，跳转登录并保留原目标地址。
- [ ] `403` 显示无权限，不自动退出登录。
- [ ] Team 模式服务端异常时显示错误，绝不静默写入 localStorage。
- [ ] 任务提交只发送 `skillVersionId`、业务输入和项目 ID，不发送 owner 或完整 manifest。
- [ ] 成果库、个人工作站、项目详情和搜索统一使用服务端成果与任务数据。
- [ ] 移除浏览器完成扣点逻辑，避免与服务端 `usage_ledger` 重复结算。
- [ ] 文件下载通过授权 URL，不保存永久公开地址。
- [ ] API 配置和 Worker Token 不进入 localStorage。

## 9. 建议目录演进

```text
server/
├── config.ts
├── db/
│   ├── index.ts
│   └── migrations/
├── auth/
│   ├── routes.ts
│   ├── service.ts
│   ├── password.ts
│   └── middleware.ts
├── workspace/
│   ├── routes.ts
│   ├── repository.ts
│   └── permissions.ts
├── jobs/
│   ├── routes.ts
│   └── sqlite-store.ts
├── artifacts/
│   ├── routes.ts
│   └── repository.ts
├── storage/
│   ├── local.ts
│   └── oss.ts
├── worker.ts
└── tests/
src/
├── features/auth/
├── features/jobs/
├── features/projects/
└── features/artifacts/
docs/
scripts/
└── backup-restore.ts
```

不需要一次把所有文件拆完；每迁移一个领域，先建立接口和测试，再替换实现。

## 10. 分阶段实施清单

### 阶段 A：数据库与配置基础

- [ ] 增加 SQLite 连接、事务、外键、WAL 和 migration runner。
- [ ] 增加统一配置校验和 `.env.example`。
- [ ] 建立 `APP_MODE`，区分 Demo 与 Team。
- [ ] 保留现有 JSON 队列，先让数据库基础测试通过。
- **完成条件**：空数据库可自动迁移；重启不丢数据；错误配置会明确阻止 Team 模式启动。

### 阶段 B：登录、成员与项目权限

- [ ] 实现安装、登录、退出、会话和邀请。
- [ ] 实现 `users`、`sessions`、`projects`、`project_members`。
- [ ] 建立统一 `requireUser`、`requireAdmin`、`requireProjectAccess`、`requireSuperAdmin`。
- [ ] 将 `useWorkspace` 切换到服务端。
- **完成条件**：成员只能看到授权项目；修改请求 ID 也无法越权；管理员身份只能由超级管理员调整。

### 阶段 C：任务与队列迁移

- [ ] 将 `JobQueueStore` 状态机迁移到 SQLite 事务。
- [ ] 保留现有 FIFO、并发、RPM、心跳、过期和幂等语义。
- [ ] 任务 owner、manifest 和额度检查改为服务端权威。
- [ ] 完成时写入 `usage_ledger`，删除浏览器扣点。
- **完成条件**：现有 5 项队列测试全部通过，并新增重启恢复、额度幂等和越权任务测试。

### 阶段 D：成果与文件持久化

- [ ] 成果元数据进入 `artifacts`，与任务完成处于同一事务。
- [ ] 默认本地私有文件存储，实现上传、完成和授权下载。
- [ ] 接入现有 OSS Adapter，签名 URL 短时有效。
- [ ] 前端成果库和项目详情切换到服务端。
- **完成条件**：重启后成果仍存在；其他项目成员无法下载；同一任务不会重复登记成果。

### 阶段 E：独立 Worker 与安全加固

- [x] 提供 `npm run worker`，Worker Token 只通过服务端环境变量读取。
- [x] Team 模式关闭浏览器模拟 Worker，关闭浏览器后任务仍可继续。
- [x] 增加登录限流、Origin 检查、安全响应头、上传限制和日志脱敏。
- [x] 增加备份与恢复命令，备份 SQLite、Provider 加密主密钥与文件目录。
- [x] **Worker 验收**：真实独立子进程启动成功；过期租约可接管，旧租约写入返回 409；伪造或轮换前的 Token 被拒绝，重复完成不重复扣点。
- [x] **备份验收**：备份已恢复到干净目录，并通过恢复后启动与登录验证。

### 阶段 F：开源发布

- [ ] README 快速开始、功能边界、架构图、截图和配置说明。
- [ ] LICENSE、SECURITY、贡献指南和 Issue 模板。
- [ ] CI 运行 lint、类型检查、队列测试、鉴权测试和构建。
- [ ] Docker Compose 作为可选部署方式。
- [ ] 示例文件、截图和演示项目全部脱敏并确认可公开。
- [ ] 检查当前文件与 Git 历史中的密钥、私有数据和真实客户资料。

## 11. 旧数据迁移策略

- [ ] 提供显式 CLI 导入命令，不在 Team 模式自动接受任意浏览器数据。
- [x] 支持从 `.data/atelier-jobs.json` 导入任务、事件、路由和幂等记录（首次启动自动导入 SQLite）。
- [ ] Demo 的 localStorage 数据只允许导入 Demo 数据库。
- [ ] 导入前自动备份，支持 dry-run 和错误报告。
- [x] 保留原任务、项目、成果 ID，重复导入不产生重复记录。
- [ ] 不导入旧浏览器角色作为 Team 权限；Team 初始管理员必须通过安装流程创建。
- [x] 迁移完成后保留原始 JSON 备份，不自动删除。

## 12. 必过验收测试

### 认证与授权

- [ ] 空数据库可安装，非空数据库不能再次调用安装接口。
- [ ] 正确登录、错误密码、退出、会话过期、禁用用户均符合预期。
- [ ] 未登录返回 401，普通成员访问管理接口返回 403。
- [ ] 成员不能通过猜测 ID 读取其他项目、任务、事件、活动或成果。
- [ ] 成员不能伪造 `ownerId`、项目 ID、角色或额度。
- [ ] 普通管理员不能提升、降级或禁用超级管理员。
- [ ] 普通用户会话不能调用 Worker 接口，伪造 Worker Token 被拒绝。

### 任务与队列

- [ ] 多 Worker 并发领取仍只有一个租约成功。
- [ ] 心跳、过期回收、旧 Worker 拒绝写入、完成幂等全部通过。
- [ ] 重启 SQLite 服务后，任务、租约、RPM 和重试时间仍正确。
- [ ] 客户端伪造 manifest 不会改变任务流程、额度或成果声明。
- [ ] 同一任务尝试只扣点一次；失败重试不会重复结算。
- [ ] 项目权限变化后，任务执行权限和页面可见性同步生效。

### 成果与文件

- [ ] 完成事务同时生成任务状态、成果元数据和用量账本。
- [ ] 上传大小、类型、过期时间和上传归属均经过校验。
- [ ] 本地文件不能通过 `../` 或伪造 storage key 越权读取。
- [ ] OSS 签名 URL 只在授权后签发，过期后不能使用。
- [ ] 其他项目成员无法通过直接 URL 下载文件。

### 前端与发布

- [ ] 登录过期后返回登录页，登录成功可回到原页面。
- [ ] Team 模式 API 故障时不会写入本地回退数据。
- [ ] 项目、任务、成果和成员在刷新、重启及不同浏览器间一致。
- [ ] 干净环境按 README 操作可以完成安装、登录、创建项目和提交任务。
- [ ] CI 的 lint、测试和构建全部通过。

## 13. 默认决策，避免实施时反复摇摆

1. 默认 SQLite，不同时维护 PostgreSQL。
2. 默认同源 Cookie，不做跨域独立 API 部署。
3. 默认用户名／密码，不在 MVP 引入 OAuth。
4. 默认管理员／成员两角色，超级管理员用布尔标记。
5. 默认本地文件存储，OSS 是可选 Adapter。
6. 默认单应用服务＋单 Worker，不承诺多实例。
7. 默认 Team 模式不自动导入浏览器数据，不静默本地回退。
8. 默认保留现有 UI，先完成数据与权限迁移，再讨论新功能。

## 14. 推荐实施顺序

**阶段 A → B → C → D → E → F，按阶段提交可验证版本。** 不建议先重写所有前端页面，也不建议同时引入 SQLite、PostgreSQL、Redis、OSS 和多个 Worker 实现。每阶段都必须保持现有 Demo 可运行，并留下自动化测试。

## 15. S3 后的发布路线

### S3：服务端 Skill Registry（已完成）

- [x] `skills`、`skill_versions`、自动迁移和五个内置 Skill 幂等播种。
- [x] 草稿、已发布、已停用，以及 Manifest 校验、Adapter 就绪和适配测试状态。
- [x] 管理员创建版本、改名、发布和停用；成员写入返回 403，未登录返回 401。
- [x] 已发布 Manifest、来源和创建信息不可变；改名不影响历史版本。
- [x] 新旧任务版本隔离，卸载（停用）后历史任务和成果可读，重启后状态恢复。
- [x] 管理员可永久删除未使用 Skill；必须确认完整 ID，有任务／成果引用时返回 409，删除内置 Skill 后重启不会重新播种。
- [x] 真实 Adapter 由服务端白名单独立判定，Manifest 不能自行授予执行权限。

### S4：导入、审核与发布闭环（已完成）

- [x] GitHub／ZIP 文本源码 Bundle 的服务端大小、数量、路径安全校验，以及 Manifest 草案、结构适配报告和源码 SHA-256。
- [x] 新草稿人工审核、退回意见与发布约束；结构失败、待审核或退回版本不能发布，已发布审核记录不可变。
- [x] 明确区分“源码已导入”“Manifest 有效”“结构适配通过”“人工审核通过”和“Adapter 已接入”。
- [x] 浏览器伪造 Adapter 或测试状态不会授予执行权限；不承诺任意第三方 Skill 无需 Adapter 开发即可真实执行。
- [x] 专项权限与发布回归、61 项全量测试、TypeScript、ESLint、生产构建及浏览器网络检查通过。

### S5：运行防护与可恢复性（已完成）

- [x] Adapter 总超时、子进程超时与进程树终止、环境变量白名单、三级限流和日志脱敏。
- [x] SQLite、Provider 主密钥与文件目录备份命令，包含大小和 SHA-256 完整性清单。
- [x] 在干净目录完成恢复、启动与登录演练，并验证篡改备份会被拒绝。
- [x] 16 项 S5 专项测试、72 项全量测试、TypeScript、ESLint、生产构建与真实 Swiss Worker 回归通过。
- 当前是进程加固，不是完整操作系统沙箱；操作系统用户、文件系统和网络隔离不在当前内置范围，不可信第三方 Worker 仍需独立低权限运行环境。

### S6：供应链与持续集成（已完成）

- [x] 第三方 Skill、依赖和素材授权核查，生成完整许可证清单与 590 组件的 CycloneDX 1.6 SBOM；Swiss 许可元数据冲突和二进制组件注意事项明确保留。
- [x] 两份 npm 锁文件与 22 个 Python 锁定包；CI 配置干净安装、lint、类型检查、测试、构建、发布审计、漏洞扫描和 Python 联合解析，Dependabot 跟踪依赖更新。
- [x] 5 项 S6 专项测试、77 项全量测试、干净 Node 安装与构建、两边 npm 0 漏洞及发布审计通过；Python 锁文件与四个 Skill 范围清单联合 dry-run 解析成功。
- [x] 生产构建携带 LICENSE、第三方声明、完整许可证清单和 SBOM。
- S6 当时尚未完成完整干净 Python 下载安装，该事项已在 S7 完成并通过实际 Worker 验收；GitHub Actions 配置已提交到项目，但远端首次运行仍需上传后观察，不记作已通过。

### S7：发布候选（本地 RC 验收已完成）

- [x] 在干净 Python 3.12.16 环境完整下载并安装 `requirements-lock.txt` 的 22 个锁定包，`pip check` 与全部 Worker 必需模块导入通过，不再以 dry-run 或旧环境代替安装验收。
- [x] 完成本地依赖安装、登录与项目权限回归、四条真实 Worker、独立备份恢复 CLI 和数据库迁移验收；79 项全量测试通过。
- [x] 修正 Team 深链启动顺序、Team 示例文件入口、累计点数口径、CSV 公式注入与发布包元数据；S7 专项 5 项测试通过。
- [x] 核对示例数据、占位图与功能边界，形成版本二 `0.2.0-rc.0`；公开截图留到正式发布阶段。
- [ ] 上传正式仓库后观察 GitHub Actions 首次真实运行并处理失败项，此项不属于已通过的本地验收。

### S8 前交叉外部检查与正式发布

- [x] 使用版本二审校包进行第二轮交叉外部检查；发布门禁问题已修复并回归，逐项回复见 `REVIEW_V2_TO_V3.md`，保留项继续披露。
- [ ] 完成公开文档与截图、远端 CI、版本标签、发布包和最终干净安装验证后发布。
