# Atelier AI 工作台第四轮复核意见回复

回复版本：**v3.0.0／`0.3.0`**  
回复日期：2026-12-25  
对应审校：《Atelier AI 工作台 v3.0.0-rc.1 发布前复核建议》  
复核对象：`0.3.0-rc.1` 候选包，ZIP SHA-256：`00511FD23385AD490B36FD809DCDD60014D13263D97523A8B5EF1E61A3B3B6AA`

本次针对报告中的 **4 项 P1 与 1 项 P2** 修改了服务端实现，并把关键故障时序固化到默认测试。没有通过放宽恢复校验、保留旧步骤、延长无限等待或仅增加页面提示代替修复。以下“已修复”均指当前源码的本地实现与自动化回归已完成；第四轮审校方尚未复核本正式版，远端 CI 也未因此记作通过。

## 一、结论摘要

| 等级 | 数量 | 处理结果 |
| --- | ---: | --- |
| P1 | 4 | 已修改实现并增加专项回归，本地门禁通过 |
| P2 | 1 | 已修改实现并增加慢流、删除、清理与重启回归 |
| P0 | 0 | 原报告未发现；本轮没有据此声称完成新的渗透测试 |

版本统一升级为 `0.3.0`。发布 ZIP 不包含 Team 数据库、账号、项目、任务、Provider 配置、会话、上传成果、密钥或复现证据。Demo 保留产品预置的虚拟示例。

## 二、P1 逐项回复

### P1-1 在线备份可能返回成功，但产物不可恢复

**状态：本地已修复。**

- 备份在固定 SQLite 快照之前取得跨进程短租约，保护覆盖快照、文件枚举与复制、清单校验直到返回；默认租约 60 秒，每 15 秒续期，进程崩溃后自动过期。
- 项目逻辑删除仍可执行，但当前存储目录存在有效备份保护时，孤儿清理延迟物理回收，避免抽走快照引用的唯一文件副本。
- 成功契约改为由**快照数据库中的 ready 引用**决定：备份返回前逐项检查文件存在、大小、路径与复制后散列；任何缺失或校验失败都会删除半成品并明确报错。
- 没有放宽恢复端校验。恢复仍在替换目标前检查数据库完整性、外键、文件引用、大小和 SHA-256。
- 主要实现：`server/backup-protection.ts`、`server/db/migrations/017_backup-protection.sql`、`server/backup.ts`、`server/storage/service.ts`。
- 回归依据：`server/backup.test.ts` 在真实备份流程中交错执行项目删除与清理，断言保护期间回收为 0、源文件仍可用、清单包含 ready 文件，并在干净目标完整恢复和读取相同内容；保护结束后恢复正常回收。

### P1-2 可重试失败保留旧步骤，与从头执行的 Adapter 冲突

**状态：本地已修复。**

- Adapter 明确声明 `resumeStrategy: 'restart' | 'checkpoint'`，缺省保持检查点语义。Swiss 卡片和设计排期声明从头执行；已有可恢复 Adapter 不被强制重置。
- 从头执行的 Adapter 发生可重试失败时，队列在同一事务中重置步骤索引、进度、费用显示、待确认状态和执行中间态，再重新排队。
- 每次执行传入唯一 `executionId`（租约 ID），Swiss 工作目录按执行代次隔离，避免重跑复用旧目录。既有租约 fencing 未放宽，旧 Worker 的迟到进度或完成仍由 `assertLease` 拒绝。
- 主要实现：`packages/skill-sdk/execution.ts`、`server/job-store.ts`、`server/workers/runtime.ts`、`server/workers/swiss-card-adapter.ts`、`server/workers/design-timetable-adapter.ts`。
- 回归依据：`server/workers/runtime.test.ts` 使用真实 Swiss manifest、Adapter、本地 Gateway、SQLite、Workspace 和存储，在 compose 后的 render 边界停止；断言重排后步骤和进度归零，新 Worker 使用不同执行 ID 从头完成，最终成果一个、额度账一笔、扣点一次，且没有 compose／render 阶段错位。

### P1-3 远程 Worker 在租约响应返回前停止，仍继续执行并完成

**状态：本地已修复。**

- `leaseNext()` 接收 `AbortSignal`，远程 HTTP 请求可被停止取消；运行时在等待租约期间也登记独立的取消控制器。
- 即使 Gateway 不协作、迟到响应仍返回，停止竞态也不会进入 Adapter。租约已交付但停止已开始时，会在输入下载、Provider 获取和业务 Adapter 之前进入可重试停止路径。
- `stop()` 同时取消在途租约和当前执行，并以默认 5 秒宽限有界返回；独立 Worker 的 SIGINT／SIGTERM 在收尾后明确退出。响应未交付、无法得知 leaseId 的租约由服务端过期机制收尾，不伪造归还成功。
- 运维停止继续使用 `WORKER_STOPPED`、`retryable: true`、`retryAfterMs: 0`；已有完成幂等和租约校验保持有效。
- 主要实现：`server/workers/runtime.ts`、`server/workers/gateway.ts`、`server/workers/remote-gateway.ts`、`server/workers/index.ts`。
- 回归依据：`server/workers/runtime.test.ts` 覆盖延迟租约响应期间停止，断言 Adapter、complete、fail 均未调用且停止有界；另直接验证真实 `RemoteSkillWorkerGateway` 的请求收到停止 AbortSignal。原有真实独立 Worker HTTP 测试继续覆盖鉴权、崩溃接管、旧租约拒绝和完成幂等。

### P1-4 一次心跳抖动直接把健康任务永久判失败

**状态：本地已修复。**

- 心跳不再因单次 rejection 立即中止 Adapter。运行时跟踪单条在途心跳和最新租约到期时间，后续成功心跳会更新期限并继续任务。
- 只有进入租约到期前的安全边界（默认 10 秒）仍无法续租时，才取消本地执行；持续失败分类为 `WORKER_LEASE_LOST`，可重试并带 1 秒退避，不再伪装成永久业务失败。
- 用户停止和本地执行超时优先，不被心跳宽限延长；普通业务异常和既有超时策略保持原语义。
- 主要实现：`server/workers/runtime.ts`、`server/workers/remote-gateway.ts`。
- 回归依据：默认测试分别覆盖“第一次心跳失败、第二次恢复”与“持续失败直到安全边界”。前者 Adapter 不中止、只完成一次且无失败回写；后者只按可重试租约丢失重排。既有停止、超时和成果上传超时测试继续通过。

## 三、P2 逐项回复

### P2-1 上传途中删除项目，留下无记录、无归属实体

**状态：本地已修复。**

- 活动上传保护集合同时包含 `.id.upload` 和 `id.blob`，清理不能在最终提交前移除任一对象的所有权。
- 流式与同步写入在 rename 后执行条件更新并检查影响行数。项目或会话已删除导致 0 行时，删除本次固定 UUID 对应的临时文件和最终 blob、清理残留 ownership，并返回明确 409；不再正常返回成功。
- 回滚只使用本次会话已登记的精确路径，不凭后缀扫描或删除陌生文件。正常上传与删除无关项目的行为保持不变。
- 主要实现：`server/storage/service.ts`。
- 回归依据：`server/storage/storage.test.ts` 用可控慢流覆盖“上传中删除项目 → 清理 → 放行上传”，断言 409、临时与最终实体均不存在、数据库行和 ownership 均无残留；随后清理和服务重启后仍无孤儿。用例还覆盖删除无关项目及正常上传下载。

## 四、本地发布门禁

当前 `0.3.0` 源码门禁结果：

| 检查 | 结果 |
| --- | --- |
| Node 全量测试 | **188 项通过，0 失败，0 跳过** |
| TypeScript／生产构建 | 通过，**1810 个模块** |
| ESLint | 通过，0 错误 |
| 供应链与 SBOM | **591 个唯一组件**，与锁文件同步 |
| 发布源码审计 | 检查必需文件、常见密钥、本机路径、运行数据库和禁止产物 |
| 外部付费 API | 本轮修复与默认回归调用 **0 次** |

复现命令：

```bash
npm ci
npm run lint -- --quiet
node ./scripts/run.mjs ./node_modules/typescript/bin/tsc --noEmit
node --test
node ./scripts/build.mjs
npm run audit:release
```

最终 ZIP 另在独立解包副本执行干净安装与上述门禁；最终哈希见随附 `SHA256SUMS.txt`。

## 五、验证边界与保留事项

1. 本回复只代表本地修复和自动化验证，**不替代第四轮审校方的外部复核**。
2. 新增 Swiss 回归在真实 Adapter 和状态机中使用受控渲染边界及符合尺寸要求的测试 PNG；没有把它表述为真实 Playwright 视觉质量验收。
3. 停止、断网和删除回归覆盖确定的关键时序，不代表所有操作系统、第三方 Provider、不可取消外部调用或生产长任务故障组合均已穷尽。
4. 本轮未调用外部付费 Provider，也未重新验收真实 PDF 视觉质量、Rhino／Grasshopper 本机打开效果或外部生图兼容性。
5. PDF 预解析预算、队列行级存储／写放大和完整游标分页仍未完成；当前进程加固不等于完整操作系统沙箱。
6. 当前仍定位为可信小团队的单机自部署工作台，不声称多实例、高可用、公网不可信多租户或完整 OSS Adapter。
7. 上传正式仓库后的 GitHub Actions、版本标签和公开发布仍需另行完成，本地命令通过不记作远端 CI 通过。
