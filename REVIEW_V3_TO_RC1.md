# Atelier AI 工作台第三轮复核意见回复

回复版本：**v3／`0.3.0-rc.1`**  
回复日期：2026-12-25  
对应审校：《Atelier AI 工作台 v3.0.0-rc.0 发布前复核建议》  
复核对象：原 `0.3.0-rc.0` 候选包（原 ZIP SHA-256：`462C35D4AF00A74C5A1EC8629A1BBDF702E0887AAD081B8072CF0109F2291890`）

感谢对 `rc.0` 的逐项复核。本次针对报告中的 **5 项 P1 与 3 项 P2** 修改了服务端实现并补充回归测试，没有仅以前端提示、延长宽限期或文档披露代替修复。以下“已修复”均指**当前候选包的本地实现与自动化验证已完成，仍待外部复核确认**，不表示外部审校、远端 CI 或正式稳定版发布已经通过。

## 一、结论摘要

| 等级 | 数量 | 当前处理结果 |
| --- | ---: | --- |
| P1 | 5 | 均已修改实现并增加专项回归；本地已修复，待外部复核 |
| P2 | 3 | 均已修改实现并增加专项回归；本地已修复，待外部复核 |
| P0 | 0 | 原报告未发现；本轮没有据此声称完成新的渗透测试 |

当前版本升级为 `0.3.0-rc.1`。Demo 保留虚拟示例；本地 Team 数据库、账号、项目、任务、Provider 配置、会话与激活状态均已清空，下一次进入 Team 应重新出现首次安装页。发布 ZIP 不包含任何 Team 运行数据或本机密钥。

## 二、P1 逐项回复

### P1-1 普通管理员可将部署方环境变量密钥发送到任意外部地址

**状态：本地已修复，待外部复核。**

- 环境变量凭据明确视为部署方资源。普通管理员不能新建引用环境变量密钥的 Provider，也不能通过修改 `base_url` 或 `health_url` 扩大其目标 Origin。
- 已授权 Origin 上仍可由管理员执行连接检测；超级管理员变更环境变量凭据的目标时必须重新确认凭据，不能沿用旧绑定把密钥带到新地址。
- 原有 DNS 解析固定、逐跳重定向校验、跨 Origin 删除凭据和响应大小限制继续保留。
- 主要实现：`server/integrations/service.ts`、`server/integrations/secret-policy.ts`、`server/provider-fetch.ts`。
- 回归依据：`server/integrations/integrations.test.ts` 使用哨兵密钥覆盖普通管理员新建、修改地址与检测连接；断言请求只发往已授权 Origin，外部攻击地址收不到 Authorization。

### P1-2 密码重置／禁用与旧密码登录存在竞态

**状态：本地已修复，待外部复核。**

- 账号增加单调递增的 `auth_version`。密码重置、禁用等撤销事件在事务中递增世代并撤销会话。
- 异步密码验证完成后，登录在写事务内重读账号，核对密码哈希、禁用状态和认证世代，再插入会话；验证期间发生撤销时，待完成登录失败。
- 重置标志、会话撤销和世代递增保持一致，不允许旧密码请求在重置后留下有效会话。
- 主要实现：`server/auth/service.ts`、`server/workspace/service.ts`、`server/db/index.ts`。
- 回归依据：`server/auth/auth-race.test.ts` 使用可控验证屏障分别复现“旧密码验证暂停 → 重置／禁用提交 → 放行登录”，断言请求被拒绝、旧会话失效且没有新会话残留。

### P1-3 删除项目后任务编号复用导致额度绕过

**状态：本地已修复，待外部复核。**

- 任务展示编号改由 SQLite 持久化的单调序列分配，删除项目或任务不会回退序列；迁移时为已有最大编号保留安全起点。
- 账本冲突不再被静默视为同一任务的幂等完成。数据库会核对业务身份，不一致时回滚并报错，成果交付与额度结算仍处在同一事务中。
- 主要实现：`server/job-store.ts`、`server/job-completion-transaction.ts`、`server/db/index.ts`。
- 回归依据：`server/job-completion-transaction.test.ts` 覆盖“完成并结算 → 删除项目 → 新建并完成”，断言新编号不同且正常扣点；同一任务同次尝试重复完成仍只记一笔账、只扣一次。

### P1-4 孤儿清理仅凭后缀删除非本实例文件

**状态：本地已修复，待外部复核。**

- 新上传和文件对象建立持久所有权记录，垃圾清理只处理能够证明属于当前实例、且已经失去业务引用的对象。
- 不再通过 `readdir + .blob／.upload 后缀` 推断主权。旧目录中的陌生文件即使名称匹配且超过宽限期，也予以保留。
- 项目删除后的零宽限期清理使用相同所有权约束；备份恢复同步处理可信所有权信息，不把目录中偶然同后缀的文件纳入删除范围。
- 主要实现：`server/storage/service.ts`、`server/backup.ts`、`server/db/index.ts`。
- 回归依据：`server/storage/storage.test.ts` 覆盖普通孤儿清理和项目删除后的立即清理，预先放入陌生 `.blob`、`.upload` 并断言全部保留；`server/backup.test.ts` 覆盖备份恢复后陌生文件仍保留。

### P1-5 Windows 路径经环境文件读写后发生转义

**状态：本地已修复，待外部复核。**

- 界面保存路径时使用 `base64url:` 配置编码，不再手写“双引号包原始反斜杠”的环境值；启动时由配置加载器解码，手工填写的普通路径继续兼容。
- 保存前通过真实配置加载路径验证往返一致性，失败时保留旧 `.env`，不写激活状态、不触发重启。
- 主要实现：`server/team-activation.ts`、`server/config.ts`、`server/storage/settings.ts`。
- 回归依据：`server/storage/settings.test.ts` 在真实 Node 子进程中调用 `process.loadEnvFile()`，覆盖 `newstore`、`node`、`temp`、空格、中文、单双引号、`#`、`%`，并验证错误路径不会留下配置或激活状态。

## 三、P2 逐项回复

### P2-1 自定义目录备份成功，但恢复到错误位置

**状态：本地已修复，待外部复核。**

- 备份清单记录本地存储驱动、原目录和相对数据目录的布局信息；恢复以当前真实 `ATELIER_STORAGE_DIR` 为目标，不再固定写入 `${ATELIER_DATA_DIR}/files`。
- 数据目录和外部文件目录分别使用暂存区；替换前验证数据库完整性、外键、文件实体、大小和 SHA-256。替换失败时执行回滚，拒绝文件系统根目录及危险重叠布局。
- 主要实现：`server/backup.ts`、`scripts/backup.mjs`、`scripts/restore.mjs`。
- 回归依据：`server/backup.test.ts` 的自定义目录完整恢复用例验证文件落到当前真实存储目录，并通过真实 HTTP 下载接口读到恢复内容；哈希损坏、危险路径及引用不一致继续拒绝。

### P2-2 本机存储管理可被同机反向代理远程触达

**状态：本地已修复，待外部复核。**

- 每次启动生成高强度随机的“本机控制台授权码”，仅在启动终端显示。目录检测和保存必须同时满足管理员身份与 `X-Atelier-Console-Key` 授权；授权码不写入浏览器存储。
- 回环 TCP 来源、代理头和有效管理员 Cookie 均不能代替控制台授权，远程反代会话因此不能仅凭登录状态修改本机目录。
- 新增 `ATELIER_STORAGE_ROOT`，默认是项目下 `storage`；页面目标必须位于专用根内部，创建前后检查真实路径，拒绝文件系统根目录和符号链接逃逸。
- 主要实现：`server/local-console.ts`、`server/config.ts`、`server/storage/routes.ts`、`server/storage/settings.ts`、`src/pages/StorageManagementPage.tsx`。
- 回归依据：`server/storage/settings.test.ts` 通过真实 HTTP 组合“回环连接 + `X-Forwarded-For` + 有效管理员 Cookie”，断言无授权码或授权码错误均返回 403，且不写 `.env`、不创建目标目录、不重启；另覆盖专用根与符号链接逃逸。

### P2-3 重启绕过优雅停止，正常停止又永久判失败

**状态：本地已修复，待外部复核。**

- Demo／Team 切换和存储目录切换在执行前检查 `queued`、`running` 任务；存在活动任务时返回 409，不写配置、不创建目标目录、不重启。`waiting_confirmation` 不被误计为 Worker 活动任务。
- 生产重启先执行 `application.close()`，停止接收新任务、中止并等待 Worker 收尾，再关闭 HTTP／SQLite 后按受控启动协议退出；关闭失败使用非零退出，不再直接延时 `process.exit(78)`。
- Worker 运维停止统一回写 `WORKER_STOPPED`、`retryable: true`、`retryAfterMs: 0`，任务重新排队而不是永久失败；Adapter 有界等待收尾，子进程停止继续沿用进程组终止逻辑。
- 主要实现：`server/restart-guard.ts`、`server/team-activation.ts`、`server/storage/routes.ts`、`server/app.ts`、`server/workers/runtime.ts`。
- 回归依据：`server/team-activation.test.ts`、`server/storage/settings.test.ts` 覆盖活动任务 409 屏障；`server/workers/runtime.test.ts` 使用真实 Store、Workspace 和 Worker 状态机验证“运行中停止 → 重新排队 → 新 Worker 接管 → 完成”，最终成果一个、额度账一笔、扣点一次、活动租约为零。

## 四、本地发布门禁

`0.3.0-rc.1` 当前本地结果：

| 检查 | 结果 |
| --- | --- |
| Node 全量测试 | **181 项通过，0 失败** |
| TypeScript | 通过，0 错误 |
| ESLint | 通过，0 错误 |
| 生产构建 | 通过，**1810 个模块** |
| 供应链与 SBOM | 通过，**591 个唯一组件**与锁文件同步 |
| 发布源码审计 | 通过；ZIP 另进行解包后敏感文件与版本一致性检查 |

复现命令：

```bash
npm ci
npm run lint -- --quiet
node ./node_modules/typescript/bin/tsc --noEmit
node --test
node ./scripts/build.mjs
npm run audit:release
```

## 五、验证边界与保留事项

1. 本回复只代表本地修复与自动化回归，**不替代第三轮审校方的外部复核**。
2. P2-2 已用真实 HTTP 模拟回环代理来源与代理头，但未声称完成公网反向代理部署验收；P2-3 已验证真实 Store／Workspace／Worker 接管状态机，但未声称覆盖所有操作系统、所有第三方 Worker 或生产长任务故障组合。
3. 本轮未调用外部付费 Provider，也未重新验收真实 PDF 视觉质量、Rhino／Grasshopper 本机打开效果或外部生图兼容性。
4. PDF 预解析预算、队列行级存储／写放大和完整游标分页仍未完成；当前进程加固不等于完整操作系统沙箱。
5. 当前仍定位为可信小团队的单机自部署工作台，不声称多实例、高可用、公网不可信多租户或完整 OSS Adapter。
6. 上传正式仓库后的 GitHub Actions、预发布标签和公开发布仍需另行完成，本地命令通过不记作远端 CI 通过。
