# Atelier AI 工作台 v2 审校意见回复（v3 发布候选）

回复版本：**版本三／`0.3.0-rc.0`**  
回复日期：2026-12-25  
对应审校：《Atelier AI 工作台 v2：发布前复核与优化建议》  
原始实施对照：`docs/review-v2-remediation-plan.md`

感谢对 v2 的逐项复核。本说明按“已实现、部分实现、风险接受并披露”区分处理结果，不把文档回复代替代码验证，也不把局部加固描述成完整多租户或操作系统沙箱。v3 的当前本地验收结果见 `RELEASE_V3.md`。

## 一、结论摘要

- **16 项功能或安全问题已实现并通过相应专项回归**：包括 P1-1～P1-3、P2-1～P2-6、P2-8～P2-13、F-01 中列出的已实现项。
- **P2-7 为部分实现**：公开前所需的总存储容量与孤儿文件清理已落地；PDF 预解析预算、队列行级存储与写放大仍未完成。
- **H-04、H-05 为风险接受并显著披露**：当前定位仍是可信小团队的单机自部署工作台，不作为公网不可信多租户服务发布。
- v3 另外补齐了 Demo → Team 初始化、成员分享与密码重置、项目／成员／Provider 删除闭环、存储管理、部署检测和关于说明，具体见第四部分。

## 二、发布门禁逐条回复

| 编号 | 审校意见 | v3 回复与实现位置 | 验证依据 | 状态 |
| --- | --- | --- | --- | --- |
| P1-1 | 服务端没有额度校验与预占 | 创建任务在 SQLite `BEGIN IMMEDIATE` 事务中检查已用、其他活跃预占和本次点数；失败按重试策略释放或保留，手动重试重新预占，完成只结算一次。管理员调额不能低于已用加预占。实现位于 `server/job-store.ts`、`server/job-completion-transaction.ts`。 | `server/quota-reservation.test.ts`、`server/job-completion-transaction.test.ts` 覆盖串行／并发超额、重启恢复、失败释放、重试与完成幂等。 | 已实现 |
| P1-2 | Provider 存在 DNS rebinding 与任意环境变量密钥绑定风险 | 使用 Undici 安全请求层，在连接级固定首次校验 IP；重定向逐跳重新校验，跨 Origin 删除凭据。自定义密钥环境变量必须进入 `ATELIER_PROVIDER_SECRET_NAMES` 白名单。图片下载复用同一安全层。实现位于 `server/provider-fetch.ts`、`server/network-safety.ts`、`server/integrations/secret-policy.ts`。 | `server/provider-fetch.test.ts`、`server/network-safety.test.ts`、`server/integrations/integrations.test.ts`。 | 已实现 |
| P1-3 | 限流器满桶后可能永久锁死 | 新键达到容量时先清理过期桶，仍满则淘汰最旧桶，避免永久拒绝和无限增长；继续按直接连接地址计数，不自动信任代理头。实现位于 `server/rate-limit.ts`。 | `server/rate-limit-http.test.ts` 覆盖 10,000 桶过期恢复、活跃桶淘汰与真实 HTTP 429。 | 已实现 |
| P2-1 | Worker 超时、停止与进程树终止不完整 | AbortSignal 覆盖远程请求、上传、保存与完成；整个 Adapter 受总截止约束，`stop()` 中止当前执行；子进程等待关闭并在必要时强杀进程组。实现位于 `server/workers/runtime.ts`、`remote-gateway.ts`、`process-runner.ts`。 | `server/workers/runtime.test.ts`、`remote-worker.test.ts`、`process-runner.test.ts`。 | 已实现 |
| P2-4 | Registry 数值类型与状态机存在缺口 | Manifest 点数和工作流进度要求安全整数，拒绝未知 runtime；Registry 与 Worker 统一 Adapter 判定；卸载后只能通过受控重新加载恢复。实现位于 `server/registry/manifest.ts`、`service.ts` 和 `server/workers/routes.ts`。 | `server/registry/registry.test.ts`、`tests/skill-execution.test.ts`。 | 已实现 |
| P2-5 | 旧管理员队列入口可绕过必交成果 | Team 旧完成入口关闭，只能由真实 Worker 在成果校验后完成；失败时任务与租约保持有效。 | `server/phase2-security.test.ts`、`server/job-completion-transaction.test.ts`。 | 已实现 |
| P2-9 | 登录限流有并发窗口，安装与禁用生命周期不完整 | 安装入口在密码哈希前拒绝重复安装；登录尝试同步预占；禁用成员立即撤销全部会话，恢复后可重新登录。实现位于 `server/auth/`。 | `server/auth/auth.test.ts`、`server/phase2-security.test.ts`。 | 已实现 |
| P2-10 | 完成提醒依赖浏览器回调 | 完成提醒由服务端完成事务生成，浏览器只刷新读取；异常整体回滚，幂等重试不重复。 | `server/job-completion-transaction.test.ts`、`server/workspace/workspace.test.ts`。 | 已实现 |
| P2-11 | 幂等缓存可撤权重放并存在空串碰撞 | 创建键按成员隔离，命中后按实际任务重新授权；操作绑定任务／租约指纹；Worker 请求隔离；空白键拒绝，记录执行 24 小时 TTL 与 1,000 条上限。实现位于 `server/job-store.ts`。 | `server/phase2-security.test.ts`、`server/workers/remote-worker.test.ts`。 | 已实现 |
| F-01 | Skill 只有新增和停用，缺少卸载／删除闭环 | 卸载即停用并保留历史；只有无任务／成果引用的 Skill 才允许永久删除；删除需完整 ID，重启不会意外恢复。实现位于 `server/registry/service.ts`。 | `server/registry/registry.test.ts` 覆盖成员 403、未登录 401、引用保护、停用与重启状态。 | 已实现 |

## 三、公开前问题与风险回复

| 编号 | 审校意见 | v3 回复与实现位置 | 验证依据 | 状态 |
| --- | --- | --- | --- | --- |
| P2-2 | Provider 响应无上限，错误体可能回显密钥 | 普通响应、健康检查、图片和夜景响应分别执行硬字节上限；超限中断读取，网络错误及 Provider 错误体统一脱敏。实现位于 `server/provider-fetch.ts`、`server/log.ts`。 | `server/provider-fetch.test.ts`、`server/workers/lighting-provider-gateway.test.ts`。 | 已实现 |
| P2-3 | 不可信备份可借 storage key 读取目录外文件 | 运行时强制 storage key containment；恢复先校验数据库外键、ready 文件实体及大小，任一失败均在替换目标前终止。实现位于 `server/storage/`、`server/backup.ts`。 | `server/storage/storage.test.ts`、`server/backup.test.ts`。 | 已实现 |
| P2-6 | 移动任务不同步文件归属，成员可改展示项目名 | 任务、输入文件、成果和提醒在同一事务移动；旧项目成员立即失去下载权限；项目显示名只取服务端项目记录。实现位于 `server/job-store.ts`、`server/workspace/service.ts`。 | `server/job-move.test.ts`。 | 已实现 |
| P2-7 | ready 文件无长期配额，PDF 预解析与队列写放大需治理 | ready 成果与待上传会话默认合计最多 2 GiB，可配置；准备和完成事务双重检查；超龄孤儿文件清理由服务端执行。**PDF 预解析预算、队列行级存储与写放大尚未完成。** | `server/storage/storage.test.ts`、`server/phase2-security.test.ts` 覆盖容量和孤儿清理；未实现部分继续披露。 | 部分实现 |
| P2-8／M-02 | PDF／夜景确认未绑定不可变事实，坏灯具可能静默省略 | PDF 仅合并逐页模板选择，其余内容从服务端提取结果重建；夜景确认绑定文件 ID、SHA-256、attempt 和 generation；灯具无法落位或灯带端点不配对时直接失败。实现位于 `server/workers/pdf-html-confirmation.ts`、`lighting-night-confirmation.ts` 及照明 Skill。 | `server/workers/pdf-html-confirmation.test.ts`、`lighting-validation.test.ts`、`lighting-worker-http.test.ts` 和照明 Python 专项。 | 已实现 |
| P2-12／M-08 | 查询饥饿，活动与通知内容可伪造 | 成果、活动和提醒先在 SQL 中按可见项目过滤，再稳定排序和限量；活动 action 使用白名单；手动提醒只接收任务 ID、收件人和类型，标题、项目与发送人由服务端事实重建。 | `server/workspace/workspace.test.ts`、`server/job-store.test.ts`。 | 已实现 |
| P2-13／M-05 | 运行配置失败可能进入混合状态 | 启动配置失败或无效时显示阻塞错误页，不加载业务 App；重启等待覆盖运行配置和业务模块加载，主脚本未执行时由独立恢复逻辑处理。实现位于 `src/main.tsx`、`src/app/load-application.ts`、`startup-retry.ts`。 | `tests/runtime-config.test.ts`、`tests/startup-retry.test.ts`、`tests/team-activation.test.ts`。 | 已实现 |
| H-04 | 没有完整操作系统沙箱 | 接受该边界并在 README、关于说明和发布文档中披露。当前是进程加固；不可信第三方 Worker 必须放到独立低权限环境，不能声称已安全自动执行任意源码。 | 文档披露与进程防护测试并存；不以测试替代操作系统隔离。 | 风险接受并披露 |
| H-05 | 长期存储不是完整多租户资源治理 | 接受该边界。当前只作为可信小团队单机自部署工作台发布，不声称多实例、高可用或公网不可信多租户能力。 | `RELEASE_V3.md` 与 `OPEN_SOURCE_REVIEW.md` 保留限制。 | 风险接受并披露 |

## 四、v3 对产品与管理闭环的补充

这些改动不改变上述审校项状态，用于把 v2 的技术底座整理为可从头体验的发布候选：

1. **Demo → Team 初始化**：绿色入口写入独立 Team 配置并受控重启；首次安装填写公司名与超级管理员，Demo 虚拟数据不迁入 Team。
2. **角色与项目权限**：保留超级管理员、管理员、普通成员边界；普通成员只看到授权项目，创建任务前必须具备项目空间。
3. **成员账号交付**：新增“复制分享”、成员首次登录资料设置、超级管理员重置其他成员密码；重置后撤销旧会话，保留角色和项目权限。Demo 可新增并持久化虚拟成员，但不保存密码或创建真实账号。
4. **删除与停用闭环**：超级管理员可删除符合条件的成员、停用／删除 Provider；管理员可删除无活动任务的项目，业务历史与额度账按约束保护。
5. **存储管理**：Team 显示真实路径、容量与读写状态，允许在空存储条件下修改本机文件目录并重启；Demo 使用模拟反馈；OSS 仅展示接入说明。
6. **部署与运行说明**：仅超级管理员看到部署入口和检测；关于弹窗说明浏览器、服务端、SQLite、文件目录、Provider、Worker 与队列的实际职责。
7. **体验修正**：修复全局搜索提交、GHX 成果图标、空项目提示、成员操作按钮排版和模式切换等待反馈；新建任务选择器随 Registry 新增、卸载、删除与重新加载同步，Team 打开时重新读取服务端状态。

## 五、仍需在正式发布前完成或持续披露

1. 上传正式仓库后观察 GitHub Actions 首次真实运行；本地等效命令不记作远端 CI 通过。
2. 对干净发布副本执行安装、测试、构建与发布审计，并核对发布包 SHA-256。
3. 保留 PDF 预解析预算、队列行级存储／写放大、游标分页和操作系统沙箱等限制，不在发布文案中省略。
4. Rhino／Grasshopper、各类真实 PDF 的视觉质量、外部生图 Provider 兼容性及不同操作系统仍需按发布目标单独验收。
5. 公开分发时继续履行 AGPL-3.0-only、PyMuPDF 与 Swiss 上游许可义务；新增截图、字体或二进制素材需重新核查授权。
