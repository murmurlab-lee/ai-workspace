# Atelier AI Workspace

**面向设计工作室的轻量、可自部署 AI 工作台。** 用项目空间组织任务与成果，通过 Skill Registry 连接真实 Worker，并提供成员权限、Provider、本地存储和团队额度管理。

[![正式版本](https://img.shields.io/github/v/release/murmurlab-lee/ai-workspace?display_name=tag&label=Release)](https://github.com/murmurlab-lee/ai-workspace/releases/latest)
[![CI](https://github.com/murmurlab-lee/ai-workspace/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/murmurlab-lee/ai-workspace/actions/workflows/ci.yml)
[![许可证](https://img.shields.io/badge/License-AGPL--3.0--only-green)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-24%2B-339933?logo=node.js&logoColor=white)](#快速启动)

**[下载 v3.0.0](https://github.com/murmurlab-lee/ai-workspace/releases/tag/v3.0.0) · [产品总览](#产品总览) · [快速启动](#快速启动) · [系统结构](#系统结构) · [发布说明](RELEASE_V3.md)**

## 主要能力

- **项目协作**：项目空间、成员授权、任务、成果、提醒与团队额度。
- **Skill Registry**：版本化 Manifest 驱动 Skill 列表、动态表单、任务流程和成果声明，不再是硬编码三选一。
- **真实 Worker**：任务由服务端持久化，内置 Worker 可跨浏览器会话执行并恢复。
- **两种运行模式**：Demo 无需登录即可体验；Team 提供服务端账号、项目权限与 SQLite 业务数据。
- **可自部署**：默认本地文件存储，无需单独安装数据库；支持 Provider 配置、备份恢复和独立 Worker。
- **发布可验证**：全量测试、生产构建、依赖审计、SBOM 和 GitHub Actions 均已接入。

## 产品总览

核心使用链路是：**创建或进入项目 → 选择 Skill 并提交任务 → Worker 执行与回报进度 → 成果入库 → 按项目权限查看和下载**。

| 维度 | 当前实现 |
| --- | --- |
| 使用入口 | 工作台、任务中心、成果库、Detail Atlas、个人工作站，以及成员、Skill、API、存储和额度管理。 |
| 协作方式 | 管理员创建项目并授权成员；成员只能查看和操作自己被授权的项目。 |
| 任务执行 | Manifest 定义动态表单、确认步骤、进度和成果声明；Team 任务由服务端队列与 Worker 执行。 |
| 内置 Skill | 排期、Swiss Style 卡片、轻量化照明顾问、PDF 转 HTML、节点详图转 Rhino／GH。 |
| 数据与成果 | Team 业务数据保存在 SQLite，文件默认保存在服务端本地目录；Demo 使用浏览器演示数据。 |
| 管理边界 | 超级管理员负责成员与管理配置，管理员管理项目和日常资源，普通成员使用授权项目。 |

## 系统结构

```mermaid
flowchart TB
  USER["管理员 / 成员"] --> UI["React 浏览器工作台"]
  UI --> MODE{"运行模式"}
  MODE -->|"Demo"| DEMO["浏览器演示数据<br/>本地 Registry"]
  MODE -->|"Team"| API["Node.js HTTP 服务"]

  subgraph SERVER["Team 服务端"]
    API --> AUTH["账号、角色与项目授权"]
    API --> REG["Skill Registry<br/>版本化 Manifest"]
    API --> QUEUE["SQLite 任务队列"]
    API --> STORE["本地文件存储"]
    API --> DB[("SQLite<br/>项目 / 任务 / 成果 / 额度")]
    QUEUE --> WORKER["内置或独立 Worker"]
  end

  WORKER --> ADAPTER["Skill Adapters<br/>排期 / Swiss / PDF / 节点 / 照明"]
  ADAPTER --> STORE
  ADAPTER -->|"按需"| PROVIDER["外部模型 Provider"]
```

- **前端**：`src/` 提供各业务视图、动态表单与运行模式加载。
- **服务端**：`server/` 提供鉴权、项目、Registry、队列、存储、Provider 与 Worker 协议。
- **共享契约**：`packages/skill-sdk/` 定义 Manifest、Adapter、进度和成果协议。
- **Skill 实现**：`skills/` 保存各 Skill 的 Manifest、运行依赖与适配代码。

完整目录说明见[目录结构](#目录结构)，部署与数据边界见[当前边界](#当前边界)。

## 快速启动

### 方式一：下载正式版（推荐）

1. 安装 **Node.js 24 或更高版本**。
2. 打开 **[v3.0.0 Release](https://github.com/murmurlab-lee/ai-workspace/releases/tag/v3.0.0)**，下载 `Atelier-AI-Workbench-v3.0.0.zip` 并解压。可使用附带的 `SHA256SUMS.txt` 核对文件完整性。
3. 在包含 `package.json` 的目录打开终端，执行：

   ```bash
   npm ci
   npm run dev
   ```

4. 打开终端输出的本地地址，默认进入 **Demo**。

Demo 不需要 Python、API Key、OSS 或数据库服务。需要团队协作时，点击左下角绿色 **“点击启动工作台”**，按页面提示创建超级管理员并进入 Team。

> Demo 用于本机体验。对外提供团队访问时，请按下方生产部署说明配置 Team 和 HTTPS，不要直接把 Demo 暴露到公网。

### 方式二：克隆源码

```bash
git clone https://github.com/murmurlab-lee/ai-workspace.git
cd ai-workspace
npm ci
npm run dev
```

### 按需安装真实 Worker 环境

仅浏览 Demo 不需要额外依赖。运行真实 Skill 前再安装：

- [Swiss Style 卡片：Node、Playwright 与 Chromium](#swiss-style-卡片运行环境按需安装)
- [PDF、节点详图与照明：Python 3.11／3.12 及锁定依赖](#真实-worker-环境按需安装)
- [独立 Worker 进程与鉴权配置](#可选独立-worker-进程)

## 下载与文档

| 内容 | 入口 |
| --- | --- |
| 正式源码包与 SHA-256 | [v3.0.0 Release](https://github.com/murmurlab-lee/ai-workspace/releases/tag/v3.0.0) |
| 本版功能、验证结果与已知边界 | [发布说明](RELEASE_V3.md) |
| 开源审校与第三方组件说明 | [OPEN_SOURCE_REVIEW.md](OPEN_SOURCE_REVIEW.md) |
| 第三方许可证与 SBOM | [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) · [sbom.cdx.json](sbom.cdx.json) |
| 运行与部署问题 | [GitHub Issues](https://github.com/murmurlab-lee/ai-workspace/issues) |

---

## 详细运行与配置

要求 **Node.js 24 或更高版本**。默认 Demo 不需要 Python、OSS、数据库服务或 API Key；SQLite 由 Node.js 内置能力自动初始化。

```bash
npm ci
npm run dev
```

如需修改运行模式或端口，先复制 `.env.example` 为 `.env`。`.env` 已被 `.gitignore` 排除，不应提交。

### 从 Demo 一键启动 Team

默认打开的是无登录 Demo。通过 `npm run dev` 或 `npm start` 的受控启动器运行时，左下角会显示绿色“点击启动工作台”卡片；确认后，后台会写入 `APP_MODE=team`、自动重启，并进入超级管理员安装页。安装时填写的设计公司名称会替换左上角品牌名，并持久化到 Team SQLite，供后续侧栏和登录页使用。

- Team 默认使用独立的 `.data/team` 目录。首次启动不会迁入 Demo 的虚拟成员、项目、任务、成果、活动、提醒、Provider 或 API／Skill 绑定，只播种五个内置 Skill。
- 原 `.data` 中的 Demo 数据不会删除或覆盖；已有 `.data/team` 真实团队数据也不会被清空，重复进入时继续复用。
- 返回 Demo 不提供前端入口。需要时由运维在后台调用需管理员鉴权的 `/api/server/activate-demo`，或直接调整服务端配置并重启；Team 数据继续保留，普通成员和未登录请求不能调用后台切换接口。
- 一键切换只接受本机、同源 POST 请求。开发 Vite 服务使用自身重启能力，因此 Kimi Work 的直接 Vite 预览也可用；生产直接运行 `node server/index.ts` 没有受控父进程，页面不会显示可用入口，手动调用会返回 503。`vite preview` 不提供此能力。
- 受控启动器或开发 Vite 服务会为本次 `.env` 修改保留受限权限的回滚备份；Team 启动后稳定运行约 10 秒即清理备份，若启动立即失败则尝试恢复原配置。
- 对外部署或不需要此功能时设置 `ATELIER_ENABLE_DEMO_TEAM_SWITCH=false`。该功能不是远程环境配置接口，不能接收浏览器传入的命令、路径或任意环境变量。

开发服务器默认使用 Vite 地址。需要指定监听地址或端口时：

```bash
npm run dev -- --host 0.0.0.0 --port 7100
```

其他命令：

```bash
npm run lint
npm run doctor
npm run test:p0
npm run test:usage
npm run test:p1
npm run test:p2
npm run test:s0
npm run test:s1
npm run test:s2
npm run test:s3
npm run test:s4
npm run test:s5
npm run test:s6
npm run test:s7
npm run test:all
npm run supply-chain
npm run supply-chain:check
npm run backup
npm run restore -- --input 备份目录 --yes
npm run test:worker
npm run test:swiss-card
npm run test:swiss-card:real
npm run build
npm run preview
```

## 独立生产服务

```bash
npm ci
npm run build
npm start
```

生产服务默认监听 `127.0.0.1:7100`，由同一个 Node.js 进程托管前端、`/api` 和自动初始化的 SQLite。首次启动自动创建 `.data/atelier.sqlite` 并执行 migrations，不需要单独安装数据库。如需对外提供访问，应在受信任的 HTTPS 反向代理后再显式调整监听地址，不要直接把 Demo 暴露到公网。可复制 `.env.example` 为 `.env` 修改运行配置：

- `APP_MODE=demo|team`：Demo 保留成员切换和浏览器演示回退；Team 启用账号登录、服务端项目权限，队列异常时停止操作，不静默使用浏览器数据。
- `ATELIER_STORAGE_DRIVER=local`：开源版默认且仅内置服务端本地存储，无需配置 OSS；其他对象存储通过 `StorageAdapter` 扩展。
- `ATELIER_STORAGE_DIR`：可选的本机文件存储绝对路径，默认 `${ATELIER_DATA_DIR}/files`。已有文件或待完成上传时禁止直接换目录，当前不自动迁移。手工配置可直接填写普通路径；界面保存时使用 `base64url:` 内部编码并在启动时自动解码，避免 Windows 路径中的反斜杠被环境文件解析器误转义。
- `ATELIER_STORAGE_ROOT`：「管理 → 存储管理」允许选择的专用根目录，默认 `${cwd}/storage`，不能设为文件系统根目录。页面中的目标目录必须位于其内部，服务端会在创建前检查真实路径并拒绝符号链接逃逸。例如设置为 `D:\AtelierData` 后，可在页面选择 `D:\AtelierData\files`。
- `ATELIER_STORAGE_MAX_BYTES`：ready 成果与待上传会话的本地存储总容量，默认 `2147483648` 字节（2 GiB）；预登记和完成时均在 SQLite 事务中检查，超限返回 507。
- `ATELIER_DATA_DIR`：SQLite（含任务队列）、上传文件和 Provider 加密主密钥的统一数据目录，默认 `.data`；从 Demo 一键切换后使用独立的 `.data/team`。
- `ATELIER_ENABLE_DEMO_TEAM_SWITCH=false`：关闭本机 Demo 启动 Team 入口和后台返回 Demo 接口；对外部署建议显式关闭。
- `ATELIER_HOST`、`ATELIER_PORT`：监听地址与端口，默认分别为 `127.0.0.1` 和 `7100`。
- `ATELIER_COOKIE_SECURE=true`：HTTPS 部署时启用 Secure 登录 Cookie；本地 HTTP 开发不要开启。
- `ATELIER_ALLOW_PRIVATE_NETWORK=true`：仅用于连接受信任的本地测试 Provider。默认阻止 Provider 外联访问本机、内网、保留与组播地址，公网部署不要开启。

### 可选：独立 Worker 进程

Team 默认启用内置 Worker，快速上手不需要额外进程或 Token。需要将执行进程与应用分开时，先生成至少 32 字符的随机凭据，例如：

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

应用与 Worker 的 `.env` 都设置同一个 `ATELIER_WORKER_TOKEN`，应用侧增加：

```dotenv
APP_MODE=team
ATELIER_EMBEDDED_WORKER=false
ATELIER_WORKER_TOKEN=replace-with-a-random-worker-token
```

Worker 侧增加工作台 API 地址，然后在另一个终端或主机运行：

```dotenv
APP_MODE=team
ATELIER_API_URL=https://work.example.com/api
ATELIER_WORKER_TOKEN=replace-with-a-random-worker-token
ATELIER_DATA_DIR=.data-worker
```

```bash
npm run worker
```

本机回环地址可使用 `http://127.0.0.1:7100/api`；跨主机必须使用 HTTPS，因为任务级 Provider 凭据会经该通道下发给已鉴权 Worker。`/api/worker/*` 只接受 Worker Bearer Token，普通成员或管理员 Cookie 不能代替；原 `/api/queue/*` 仍要求管理员会话。Worker 只能下载当前租约任务声明的输入、上传归属于该任务的过程／成果文件，并取得该任务 manifest 声明的 Provider。最终文件归属、成果和额度仍在服务端同一 SQLite 事务中校验与提交。

Token 不会进入公开运行配置或前端响应。轮换时同时更新应用与 Worker 环境并重启，旧 Token 会返回 401；当前不提供自动过期、多个 Worker 账号或按队列分配 Token 的管理界面。SQLite 继续提供租约互斥和过期接管，但本功能不等于多应用实例高可用。

### Team 首次启动

1. 推荐从 Demo 左下角点击“启动工作台”自动完成配置与重启；也可以手动在 `.env` 设置 `APP_MODE=team`，构建并启动服务。
2. 打开工作台，在一次性安装页填写设计公司名称并创建超级管理员；公司名称会持久化为工作区品牌，安装入口随后关闭。
3. 超级管理员可创建管理员或普通成员，普通管理员只能创建普通成员。
4. 管理员创建项目并授权普通成员；成员登录后只能读取已授权项目的任务、成果和提醒。
5. 成员通过各自账号登录，Team 模式不提供前端“切换成员”和演示数据重置。

账号、会话、成员、项目授权、成果、额度、提醒和活动保存在 SQLite。密码使用带随机盐的 scrypt 哈希，随机会话保存在 HttpOnly、SameSite=Lax Cookie 中，数据库只保存会话令牌哈希。`npm run test:p1` 验证安装登录、角色边界、伪造任务归属、跨项目访问、成果权限和重启持久化。

### 存储管理

管理员在「管理 → 存储管理」可以查看文件目录、SQLite 数据库位置、文件数、已用空间、容量上限与目录读写状态，并复制完整路径。完整服务器路径只通过管理员接口返回，不进入公开运行配置；普通成员访问管理接口返回 403。

- **Team**：显示真实服务端配置和专用存储根目录。检测或修改前，需要从启动工作台的终端复制“本机控制台授权码”；授权码每次启动随机生成，不进入公开配置、前端持久化或 API 响应。远程管理员 Cookie、回环代理来源都不能代替它。目标必须是 `ATELIER_STORAGE_ROOT` 内的绝对路径，服务端在创建前校验真实路径并拒绝符号链接逃逸。保存不同目录会二次确认。开发入口由 Vite 执行真实重启，`npm start` 由受控启动器重启；浏览器自动刷新后会明确显示完成或错误。文件目录使用独立的 `ATELIER_STORAGE_DIR`，不会因 Demo／Team 切换被统一数据目录覆盖，SQLite 仍留在原数据目录。
- **已有文件保护**：只要存在 ready 成果或待完成上传，服务端就拒绝直接换目录。请先备份并迁移文件，当前版本不会自动迁移文件或改写数据库记录；保存相同路径不会重启。
- **Demo**：展示完全相同的页面与模拟路径，可体验检测和保存反馈，但不会创建目录、修改 `.env`、写入真实文件或重启服务。
- **OSS**：按钮只打开接入说明，列明 Adapter、Bucket／地域／凭据、签名上传、对象校验、授权下载、Worker、迁移与备份等代码改造，不连接 OSS、不上传文件，也不表示功能已经启用。

自定义文件目录的备份会同时保存该目录、SQLite 和 Provider 主密钥；恢复时按照当前配置的真实 `ATELIER_STORAGE_DIR` 落盘，不会把文件静默写入默认目录。

## Swiss Style 卡片运行环境（按需安装）

仅浏览 Demo 时不需要本节。该 Skill 来自 `op7418/guizang-social-card-skill`，上游许可证已保留。真实执行使用 Node Worker、Playwright 和 Chromium，不需要 Python，也不调用外部模型 API：

```bash
npm ci --prefix skills/guizang-social-card-skill
node skills/guizang-social-card-skill/node_modules/playwright/cli.js install chromium
```

Chromium 不随源码包附带。若机器已经安装 Chrome／Chromium，可在 Worker 环境设置 `GUIZANG_CHROMIUM_EXECUTABLE` 为浏览器可执行文件路径，跳过浏览器下载；不要把这个本机路径提交到开源仓库。首次渲染会尝试下载并缓存模板实际使用的字体子集，后续可复用 Worker 数据目录中的字体缓存；下载超过 30 秒会回退到模板已声明的本机字体，避免离线或弱网环境无限等待。每个渲染／校验脚本另有 120 秒执行上限。`npm run doctor` 会检查卡片 Node 依赖和所选浏览器。

## 真实 Worker 环境（按需安装）

仅浏览 Demo 时不需要本节。运行 PDF、节点或照明真实 Worker 前，推荐准备 **64 位 Python 3.11 或 3.12** 和项目内虚拟环境：

```bash
# macOS / Linux
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements-lock.txt

# Windows PowerShell
py -3.12 -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements-lock.txt
```

`requirements-lock.txt` 固定完整的 22 个直接与传递依赖，推荐用于可复现安装和发布验收。只开发其中一条链路时，也可以只安装对应的 `requirements*.txt` 范围清单，但这不等同于锁定环境。随后在 `.env` 设置解释器：

```dotenv
# Windows
ATELIER_PYTHON=.venv/Scripts/python.exe
# macOS / Linux 请改为：ATELIER_PYTHON=.venv/bin/python
```

运行 `npm run doctor` 会分别检查 Node、Swiss 卡片渲染环境及三个 Python Worker 的导入与依赖版本；缺少 Python 解释器或包时会给出对应的 `pip install -r` 修复命令。`dotnet` SDK 仅用于可选的 GH 模拟编译检查，缺失时明确跳过，不影响 Rhino、GHX 与 PNG 生成。

- PDF 与节点由本地 Python Worker 执行，**不强制外部模型 API**；页面中的“需接入真实 API”指工作台服务端任务接口与 Worker。
- 照明除 Python／Radiance 外，还需在管理页配置视觉理解与夜景生图 Provider。
- Demo 的这三条链路只支持查看内置示例项目，运行表单会在提交前说明接入要求并禁用新建提交，不生成模拟成果。服务端也按 manifest 的 `demo.allow_new_tasks=false` 拒绝创建、确认、重试、重新入队与 Worker 领取，不依赖界面隐藏按钮。真实生成请在完成服务端配置后使用 Team。
- `skills/cad-detail-to-rhino-gh/requirements-optional.txt` 只用于独立运行原仓库的 OSS 入库脚本；工作台默认本地存储，不需要安装或配置 OSS。

## P0 运行底座

- `packages/skill-sdk/` 定义共享 Manifest、Worker Adapter、执行输入、进度、成果与 Provider 契约，并提供最小示例 Adapter。
- `server/db/` 使用 Node.js 内置 SQLite，提供自动建库、WAL、外键、事务和幂等 migrations。
- `server/config.ts` 统一校验运行模式、路径、端口和本地存储配置；公开状态不包含敏感配置或服务器文件路径。
- `server/app.ts` 与 `server/index.ts` 提供独立生产 HTTP 服务，复用现有连接检测、GitHub 导入和任务队列 API。
- `src/app/runtime-config.ts` 与 `src/app/load-application.ts` 在页面启动时确认运行模式；首次配置失败或无效会显示阻塞错误且不加载业务 App，未知模式与 Team 模式均禁止浏览器队列回退。
- `npm run test:p0` 依次验证 SDK、SQLite、配置、独立服务、运行模式和既有队列状态机。

## P1 登录与服务端工作区

- `server/auth/` 提供一次性安装、登录、退出、改密、会话恢复、登录限流和同源写入检查。
- `server/workspace/` 提供项目、成员、成果、额度、提醒和活动的 SQLite Repository 与 HTTP 接口。
- 普通成员的项目过滤和任务／成果读取权限在服务端执行；任务提交人从当前会话取得，浏览器不能伪造 owner。
- 成果、活动和提醒先在 SQL 中按可见项目过滤，再稳定排序和限量，避免无权项目数据挤占有权记录；任务列表和活动租约也按可见项目统计。
- 活动 action 使用运行时白名单，客户端只能写三类协作活动且必须匹配真实任务项目。手动 @ 提醒只提交任务 ID、收件人 ID 和提醒类型等最小字段，标题与项目由服务端任务事实重建；完成提醒只由服务端完成事务生成。
- 任务完成时，服务端在同一事务中幂等登记成果并结算成员用量，浏览器不再负责 Team 成果和扣点。
- 「timetable排期」「Swiss Style 卡片」「轻量化照明顾问」「PDF转HTML汇报文件」和「节点详图转 Rhino / GH」由 Team 服务端 Worker 自动领取和执行，不依赖浏览器在线；没有真实 Adapter 的 Skill 不能在 Team 中提交模拟任务。普通成员可提交、确认和跟进自己的授权项目任务，不获得队列管理接口。
- Demo 模式继续使用内置成员切换和浏览器演示数据，不要求登录。

## P2 本地文件与 Provider 配置

- `server/storage/` 提供真实本地上传会话、流式内容写入、完成确认和授权下载；先鉴权再读取内容，单文件硬上限 100 MB，会话 15 分钟有效。实际写入字节必须与预登记大小一致，不信任 Content-Length，也不在内存拼接整个文件。
- 每个成员最多保留 8 个待上传会话、合计 200 MB，同时最多执行 2 个流式上传；过期会话及其临时文件在后续存储操作时清理。同一上传不能并发写入，完成接口保持幂等。
- ready 成果与待上传会话合计默认最多 2 GiB，可通过 `ATELIER_STORAGE_MAX_BYTES` 调整；预登记会预留容量，完成时在事务中再次检查 ready 总量，超额完成不会改变文件状态。
- 后续存储操作会清理无数据库引用且超过 24 小时宽限期的 `.blob`／临时上传文件；有效记录、活跃上传、近期文件和其他文件不会被误删。
- 文件以随机 ID 保存，不向浏览器暴露服务器路径；成果下载继续受项目权限保护。
- `server/integrations/` 提供 Provider、Skill 绑定和连接检测接口，仅 Team 管理员可访问。普通成员提交任务时，服务端根据 Skill 绑定重新确定队列路由，忽略浏览器伪造的路由。
- API Key 可直接在管理页填写，也可继续引用 `*_API_KEY` 服务端环境变量。直接填写的 Key 使用 AES-256-GCM 加密；主密钥自动保存在 `.data/provider-secret.key`，与 SQLite 分离。
- 编辑 Provider 时 API Key 留空会在同 Origin 配置下保留原密钥；健康检查或执行 Origin 变化时必须重新输入，避免把旧密钥发往新服务。
- 外联只接受无内嵌凭据的 HTTP／HTTPS 地址，禁止重定向，并检查 hostname、IP 和 DNS 的全部解析结果；Provider 返回的图片下载地址会再次校验，且下载请求不携带 API Key。旧版浏览器自选 URL／环境变量的检测接口已关闭。
- 备份或迁移 Team 数据时必须一起保存 `.data/atelier.sqlite`、`.data/provider-secret.key` 和 `.data/files/`。缺少主密钥将无法解密已保存的 API Key。
- `npm run test:p2` 通过服务层与真实 HTTP 请求验证密钥不回传、角色权限、伪造路由纠正、跨项目文件隔离和重启恢复。

## S2 独立 Worker 与身份鉴权

- `server/workers/gateway.ts` 统一本地／远程 Worker 协议；`runtime.ts` 和现有 Adapter 不再依赖进程内 Auth、Workspace、Storage 或 SQLite 服务。
- `server/workers/index.ts` 提供独立进程入口；`RemoteSkillWorkerGateway` 通过鉴权 HTTP 接口领取任务、续租、推进、保存执行状态、读取输入、上传成果和完成／失败。
- Worker Token 经 SHA-256 摘要后做恒定时间比较，并映射为稳定的服务端 Worker 身份；请求体中的 `workerId` 不作为身份依据。Token 只存在服务端环境，公开配置不包含它。
- 文件上传增加 `job_id` 归属迁移；最终成果必须是 manifest 声明的输出，且文件属于当前任务、项目和提交成员。跨任务文件引用会在完成事务前被拒绝。
- 独立 Worker 崩溃后，未过期租约不会被重复领取；过期后由其他 Worker 接管，旧租约写入返回 409。完成接口保持幂等。
- `npm run test:s2` 覆盖配置、真实独立子进程、错误／轮换 Token、Cookie 隔离、跨任务成果拒绝、过期接管、重复完成，以及照明远程全链路合成测试。

## S3 服务端 Skill Registry 与版本管理

- `server/db/migrations/007_skill-registry.sql` 新增 `skills` 和 `skill_versions`；五个内置 Skill 启动时只播种缺失记录，不覆盖管理员改名、当前发布版本或停用状态。
- Team 使用 `server/registry/` 的服务端 Registry，Demo 继续使用本地 Registry。Team 接口异常时不会静默回退到 localStorage；普通成员只能读取，新建版本、改名、发布、停用和删除仅管理员可操作。
- Skill 分别展示草稿、已发布、已停用，以及 Manifest 校验、Adapter 就绪和适配测试状态；同时记录 GitHub 地址、commit、入口文件与许可证等来源，未登记的信息明确标为“未登记”。
- 已发布版本的 Manifest、来源和创建信息由 SQLite 触发器保护，不能改写或删除。改名只改变 Skill 当前展示名，不影响历史 Manifest；重复版本会被拒绝。
- 发布新版本后，旧任务仍绑定原 `skill_version_id` 和 Manifest 快照；旧版本不能用于新任务。界面中的“卸载”对应停用，只阻止同事新建任务，不删除历史任务、版本快照或成果；“重新加载”恢复卸载前的发布版本与 API 绑定，无需重新导入或审核。
- “删除”是仅管理员可执行的永久删除，必须输入完整 Skill ID 确认。服务端在同一事务中再次检查任务与成果引用；有引用时返回 409，只能卸载。未使用 Skill 的 Registry 版本和 API 绑定会一并删除，`009_skill-lifecycle.sql` 记录删除标记，内置 Skill 重启后不会自动恢复。
- Demo 同样显示卸载、重新加载与删除入口，但生命周期状态只保存于当前浏览器的 localStorage：卸载后禁止新建本地演示任务，重新加载即可恢复；删除后从本地 Registry 列表移除且不保留恢复入口。这些操作不会修改 Team 服务端数据。
- `server/workers/routes.ts` 独立维护真实 Worker Adapter 白名单。Manifest 自己声明 Adapter、执行路由或“测试通过”不会获得执行权限；源码导入和 Manifest 生成不等于任意 Skill 已可真实执行。
- `npm run test:s3` 覆盖未登录／越权、损坏 Manifest、重复版本、数据库不可变约束、新旧版本隔离、停用策略、重启恢复和 GitHub 导入路由兼容性。

## S4 源码导入、人工审核与发布闭环

- `server/db/migrations/008_skill-import-review.sql` 为版本增加审核状态、审核人、审核时间、意见和服务端结构适配报告。新草稿默认待审核；既有已发布内置版本迁移为审核通过，已发布版本的审核记录与报告不可改写。
- GitHub／ZIP 文本源码 Bundle 由服务端重新读取和校验：1–120 个文件、单文件不超过 200 KB、合计不超过 4 MB；拒绝绝对路径、盘符、重复路径和 `..` 路径穿越。GitHub 来源继续保存 commit 与许可证信息。
- 服务端重新生成 Manifest 草案并丢弃浏览器提交的 `extensions.execution`，输出结构适配检查、警告和源码 SHA-256。该过程只分析文本，不执行第三方源码。
- 管理员可在版本列表查看报告并通过或退回草稿；退回必须填写意见。只有结构报告通过且审核通过的版本才能首次发布，未审核、退回或结构失败均不能发布。既有已发布版本可重新发布用于回滚。
- 结构适配与真实执行仍是两条独立边界：只有 `server/workers/routes.ts` 白名单中的 Adapter 才能执行真实任务，浏览器声明 Adapter 或“测试通过”不会获得权限。
- `npm run test:s4` 覆盖伪造 Adapter／测试状态、路径穿越、未审核发布、退回意见、成员越权、审核后发布、数据库不可变约束和重启恢复。

## S5 运行防护与可恢复性

- 每个 Adapter 的整个执行过程默认最多运行 45 分钟，可用 `ATELIER_JOB_TIMEOUT_MS` 调整；超时以 `WORKER_TIMEOUT` 回写失败，不会无限等待。
- Python／Node 子进程不使用 shell、不接受交互输入，并限制标准输出与错误输出。超时或取消会终止进程树：Windows 使用 `taskkill /T /F`，POSIX 使用独立进程组。
- 子进程只继承必要系统变量、字体／Radiance／Chromium 路径等白名单环境，不继承 API Key、Worker Token、密码或任意业务变量。Worker 错误和服务端日志会脱敏并截断。
- API 按实际 socket 对端地址执行三级固定窗口限流：全部 API 默认 600 次／分钟、写入 API 180 次／分钟、GitHub 导入 12 次／小时，分别通过 `ATELIER_API_RATE_LIMIT`、`ATELIER_API_WRITE_RATE_LIMIT` 和 `ATELIER_SOURCE_IMPORT_RATE_LIMIT` 调整。超限返回 429 与 `Retry-After`；不信任客户端提供的 `X-Forwarded-For`。
- Worker 自动定位普通 Node 或 Electron 桌面宿主中的 Node 执行能力；特殊环境可用 `ATELIER_NODE_EXECUTABLE` 指定真实 Node 可执行文件，无需修改源码。
- 这些措施属于**进程加固，不是完整操作系统沙箱**。当前没有隔离操作系统用户、文件系统或网络；不可信第三方 Worker 仍应放在独立低权限运行环境，不能把源码导入或人工审核理解为任意源码已可安全自动执行。

### 备份与恢复

备份可在应用运行时执行，使用 SQLite 在线备份，不需要单独安装数据库工具：

```bash
npm run backup
# 或指定输出目录
npm run backup -- --output 备份目录
```

默认备份目录位于数据目录旁的 `atelier-backups/`。每份备份包含 `atelier.sqlite`、Provider 主密钥、成果文件和记录大小、SHA-256 及源存储布局的 `manifest.json`。请将整个备份目录保存在访问受控的位置；`.env` 中的环境变量密钥和 Worker 临时目录不在备份内，需要另行安全保管。

**恢复前必须先停止应用和所有 Worker。** 恢复会替换当前数据目录，必须显式确认：

```bash
npm run restore -- --input 备份目录 --yes
```

恢复命令会先校验 manifest、全部文件哈希和 SQLite 完整性，在临时目录完成准备后再替换数据目录和当前配置的文件目录；恢复前的数据与外部自定义文件目录会分别保留为回滚副本。确认成员登录、项目和成果下载正常后再启动 Worker。数据库仅支持默认布局 `ATELIER_DATA_DIR/atelier.sqlite`；文件目录支持默认、数据目录内部或独立外部自定义布局，拒绝数据目录与文件目录危险重叠的配置。

`npm run test:s5` 覆盖真实 HTTP 429、伪造代理头、子进程超时与输出脱敏、Adapter 总超时、备份篡改拒绝、干净目录恢复后启动和登录。备份与恢复 CLI 也已进行实际恢复演练。

## S6 供应链与持续集成

- 两份 npm 锁文件覆盖工作台和 Swiss Worker；`requirements-lock.txt` 固定 22 个 Python 直接与传递依赖。修改范围清单后，必须在干净环境重新解析、安装和测试，并同步更新锁文件与许可证元数据。
- `npm run supply-chain` 生成 `THIRD_PARTY_LICENSES.md` 和 CycloneDX 1.6 `sbom.cdx.json`。当前包含 565 个去重 npm 组件、22 个 Python 组件和 4 个随包 Skill 源码组件，共 591 个 SBOM 组件。
- 许可证来自锁文件、Python 包元数据和经核对的上游许可文件。任何未补充核对的缺失 npm 许可证都会使生成失败；Matplotlib、Radiance、PyMuPDF 商业路径与 Swiss 元数据冲突均明确记录，不静默掩盖。
- `npm run supply-chain:check` 不修改文件，只检查生成结果是否与锁文件一致。`npm run build` 自动执行该检查，并把 LICENSE、第三方说明、完整清单和 SBOM 复制到 `dist/`。
- `.github/workflows/ci.yml` 在 Node.js 24 上执行两份 `npm ci`、供应链同步检查、lint、全量测试、构建、发布审计和两边 npm 漏洞审计；另一个 Python 3.12 任务验证锁文件可在干净解析器中解析。Dependabot 分别跟踪 npm、pip 和 GitHub Actions 更新。
- `THIRD_PARTY_NOTICES.md` 记录四个随包 Skill 的来源、许可处理、Swiss 9 张 WebP 背景和运行时字体／Chromium 边界。自动清单不构成法律意见，也不能替代二进制 wheel、字体或实际发布镜像内的完整许可正文。
- `npm run test:s6` 验证清单完整性、Python 锁定覆盖、SBOM 应用许可与源码 commit、自定义许可名称、CI 命令和发布审计约束。

## S7 版本二发布候选

- 应用启动先确认运行配置，再加载根组件；Team 深链不会在配置尚未返回时被 Demo 首屏状态重定向。Team 表单隐藏“使用示例文件”，真实 Worker 必须取得实际上传文件。
- 首页和额度页使用“累计任务／累计静态点数”口径，不声称月度账单或次月重置；AI 点仅用于团队预算，不是实际 Token 或供应商费用。
- CSV 导出对 Excel／WPS 公式前缀做中和处理；包名、版本、描述、Node engines 和 AGPL-3.0-only 元数据已整理。
- 干净 Python 3.12.16 环境已完整安装 22 个锁定包，`pip check` 与 Worker 必需模块导入通过；PDF、CAD、Swiss 和照明真实 Worker 链路以及独立备份／恢复 CLI 已复验。
- `npm run test:s7` 覆盖 CSV、安全统计口径和运行配置；全量 79 项测试通过。详细数字、真实成果大小和保留边界见 `OPEN_SOURCE_REVIEW.md`。
- 版本二当时只完成本地 RC 验收；其后的第二轮外部审校意见及 v3 回复见 `REVIEW_V2_TO_V3.md`。远端 GitHub Actions 首次运行仍待正式仓库验证，不应将当前候选描述为已通过全部发布审查。

## 真实 Worker 链路

Team 模式的「设计项目排期表」已接入最小真实服务端 Worker：普通成员提交有效的开始日期与 1–365 天设计周期后，任务进入独立的 `worker:design-timetable` 队列，由服务端自动执行，不需要管理员打开页面或领取任务。

- 生成真实 `.xlsx`，包含 `排期总览`、`日历`、`节假日` 三张工作表、13 个里程碑，以及 `NETWORKDAYS`／`WEEKDAY` 公式和预计算值。
- 通过 `LocalFileStorageService` 写入成果文件并登记成果库，完成时结算 1 AI 点；成果详情只对真实本地文件显示授权下载入口。
- 项目权限同时约束成果读取和文件下载；服务重启后任务、成果、文件与成员额度恢复。
- 节假日表目前提供元旦、劳动节和 10 月 1–3 日的固定日期提示；调休和农历节假日需按官方通知维护，不代表完整法定放假日历。
- `npm run test:worker` 验证 XLSX 内容、无效输入、服务端队列、真实入库、额度结算、跨项目拒绝、文件下载与重启恢复。

### 照明顾问（第二条真实 Worker 链路）

Team 模式的「照明顾问」已接入源码仓库中的真实三阶段标注台和 Python 执行链，不再由浏览器模拟任务代替：

- 强制上传白天效果图和平面图，并填写面积、色温、层高；文件通过本地存储接口保存并受项目权限保护。
- 工作流为 `prepare → camera → camera_fit → boundary → fixtures → night_generate → night_review → radiance → deliver`，每次确认、执行数据和中间文件引用均保存在服务端，失败重试从失败阶段继续。
- 相机、空间边界和灯具沿用原 Skill 标注交互，页面通过 `postMessage` 直接提交服务端确认，不再需要下载后手动传回 JSON。
- 夜景必须经人工验收；每次生成记录实际文件 SHA-256、任务 attempt 和递增 generation，验收由服务端绑定当前中间文件 ID，退回后旧验收不能沿用。Radiance 与最终交付前都会复验候选身份和文件哈希；最终仅登记 Worker 实际写出的夜景、照度图、灯具分析图和灯具表，Provider 空响应、文件缺失或验收后文件变化会明确失败，不使用预置图片或模拟成功。
- 灯具或面光源无法落位、壁灯反投影失败、灯带缺少严格起终点配对时会终止计算并指出具体灯具，不再打印 `skipped` 后继续交付。可移动落地灯默认不参与照度计算是独立产品规则，会记录为明确排除，设置 `calc: true` 可计入。
- Skill 管理分别绑定“视觉理解 API”和“夜景生图 API”。服务端从 Provider 配置读取基地址、模型和加密密钥，前端及任务状态不保存密钥。
- Python 默认使用 `python`，可通过 `ATELIER_PYTHON` 指定解释器。完整依赖见 `skills/lighting-consultant/requirements.txt`（含 SciPy 相机精拟合）；可通过 `ATELIER_CJK_FONT`、`ATELIER_CJK_FONT_BOLD`、`ATELIER_RADIANCE_BIN`、`PYRADIANCE_LIB` 指定字体和 Radiance 路径。
- `npm run test:worker` 使用合成文件、假 Python Runner 和 Provider 测试替身验证完整状态机、双用途路由、三次确认、夜景候选与验收绑定、四项成果、权限、额度和重启恢复，不访问真实模型服务。另可用 `python -m unittest discover -s skills/lighting-consultant/tests -v` 运行 6 项灯具落位行为测试，不需要 Radiance 或外部模型。

已使用实际项目图片、平面 PDF 和过程 JSON 验证 Team 队列、三次人工确认、Python／Radiance 计算、四项成果入库及鉴权下载，并修复 Windows 中文工作区路径下的 Radiance 函数库与配光文件读取问题。OpenAI 兼容的视觉与图像编辑请求代码已接入，但具体外部模型兼容性和夜景视觉质量仍需在配置真实 Provider 后单独验收。Team 会拒绝未接入真实 Worker 的 Skill；新增源码或生成 manifest 不等于自动获得真实执行能力。

### 真实素材一键回归

`npm run test:lighting:real` 会启动独立的临时 Team 工作区，使用真实上传、服务端队列、三次确认、Python／Radiance 和鉴权下载接口完成回归。测试复用已确认的过程 JSON 和已验收夜景，不调用外部模型，也不会重新消耗生图额度；每次结果写入新的时间戳目录，不覆盖既有任务。

默认从本地忽略目录 `test-inputs/home-living-room/` 读取以下私有素材，开源仓库不附带这些文件：

- `home.jpg`：原始日景图。
- `平面图-home.pdf`：真实平面图。
- `灯光标注_home客厅_2.7m.json`：已确认的过程数据。
- `plan_model_home.json`：经人工核对的米制平面模型。
- `kimi-night.png`：已生成并验收的夜景。

可通过 `ATELIER_LIGHTING_FIXTURE_DIR` 指定素材目录，通过 `ATELIER_PYTHON` 指定已安装上述依赖的解释器。结果保存在 `test-outputs/lighting-real-regression/<时间戳>/`，其中 `acceptance-report.json` 记录检查项、文件大小和 SHA-256，`deliverables/` 保存四项真实下载成果。该命令验证的是实际 Worker 与 Radiance 链路，不代表外部视觉／生图 API 已完成验收。

### PDF 转 HTML（第三条真实 Worker 链路）

Team 模式的「PDF 转 HTML」复用原仓库的 PyMuPDF 提取、8 类模板和页面构建代码：

- 上传 PDF 后真实提取页面、文字与图片，在工作台内逐页选择模板并确认，不再下载／上传中间 JSON。确认接口只采用每页模板选择，正文、图片、摘要和元数据始终从服务端提取结果重建，Worker 构建前再次校验。依赖见 `skills/pdf-to-html-slides-v3/requirements.txt`。
- 最终只交付一个自包含 HTML，页面数据、脚本、样式与图片全部内嵌，无 Google Fonts 或本地资源外链。
- `npm run test:pdf-html:real` 验证真实 PDF 提取、模板修改、非法模板拒绝、预览鉴权、目录穿越防护、成果入库与下载；默认验收不调用外部模型。

### 节点详图转 Rhino／GH（第四条真实 Worker 链路）

Team 模式的「节点详图转 Rhino / GH」已接入原仓库参数化能力：

- 当前真实适配范围仅为仓库已验证的**隐形铺装井盖模板**。PDF 会真实栅格化供人工参照，但不声称自动理解任意节点图或自动抄录尺寸；其他节点需要新增几何模板。
- 成员在确认页核对并修改 13 项尺寸，服务端拒绝模板结构篡改和越界数值，确认后才生成真实 Rhino 7、GHX 与轴测 PNG。
- 模型由 `rhino3dm` 写出并回读；交付前检查 60 个构件、10 个图层和非白名单碰撞清零，GHX 执行五重结构校验。
- 三项成果真实入库并可鉴权下载，Atlas 使用节点名称、分类与本次确认参数。工作台默认项目本地存储，`library_add.py` 的 OSS 入库不会被 Worker 调用，也不需要 OSS 配置。
- Python 依赖见 `skills/cad-detail-to-rhino-gh/requirements.txt`。若安装了 `dotnet` SDK，会额外执行模拟 GH 包装编译；没有时明确记录为未执行。结构校验不等同于 Rhino／Grasshopper 本机打开验收，后者仍需用户侧完成。
- `npm run test:cad-detail:real` 使用本地生成的技术图 PDF 跑完整 Team 链路，不调用外部模型，也不访问 OSS；报告和三项下载成果写入 `test-outputs/cad-detail-real-regression/<时间戳>/`。

### Swiss Style 卡片（第五条真实 Worker 链路）

Team 模式的「Swiss Style 卡片」将上游开源 Skill 收敛为无中间确认的文字到图片流程：

- 输入项目、1–32 字符标题、1–360 字符正文和 IKB／Lemon／Lemon Green／Safety Orange 主题；当前只生成一张 1080 × 1440 的 3:4 PNG。
- Adapter 复用上游 Swiss 种子模板、`scripts/render.mjs` 和 `validate-social-deck.mjs`，依次完成文字校验与转义、真实 Playwright 渲染、排版检查和 PNG 尺寸校验。第三方渲染子进程不会继承工作台 Token、Provider API Key 或密码等环境凭据。
- 独立队列 `worker:guizang-social-card-skill` 同时支持内置和远程 Worker；成果进入统一成果库，声明 `preview=image` 的真实 PNG 会直接在成果详情中显示，并可鉴权下载。
- 不调用外部模型，不自动搜图，不宣称已接入上游 Live Photo、公众号封面对或多页智能拆文能力。这些扩展仍需分别适配。
- `npm run test:swiss-card` 验证 Manifest、无确认门、输入安全、脚本契约和错误尺寸拒绝；`npm run test:swiss-card:real` 使用独立 Node 子进程跑完整 Team 链路，真实成果与报告写入 `test-outputs/swiss-card-real-regression/<时间戳>/`。

## S0 安全修复与验证

- PDF 动态数据使用安全序列化，业务脚本外置，HTML 采用严格 CSP 与无同源权限的 iframe sandbox；父子页面只接受正确的任务消息和 opaque origin。
- 照明确认数据由服务端按当前阶段重建，严格校验灯具编号、几何、材质、坐标和功率；Radiance 不接受行首内联命令。标注台使用外置脚本和安全 DOM 节点，不拼接动态 HTML。
- Provider 外联、DNS、重定向和密钥 Origin 边界由服务端统一检查。此防护不能替代独立 Worker 沙箱，也不声称解决所有 DNS rebinding 或多实例部署问题。
- 上传内容先鉴权，再流式写入临时文件；超限、大小不符、过期和并发上传均有回归测试。
- Demo 示例状态与执行策略一致，`A-1035` 为已完成只读示例；服务端按本地 Registry 的真实 manifest 判断权限，忽略浏览器伪造的 `allow_new_tasks`，真实 Skill 不会因接口绕过而在 Demo 中执行。
- `npm run test:s0` 运行上述安全回归。PDF、节点和照明的真实验收分别使用 `test:pdf-html:real`、`test:cad-detail:real` 和 `test:lighting:real`，默认不调用外部模型。

## 当前实现

- Demo 的本地 Skill Registry 自动发现 `src/registry/manifests/*.json`；Team 使用 SQLite 服务端 Registry，统一提供 Skill 列表、版本历史、发布状态、来源和 Adapter 就绪信息，页面不再硬编码 Skill。
- 普通输入表单由 `input_schema` 生成，支持文本、多行文本、日期、数字、布尔、枚举和文件元数据。
- 任务绑定不可变 `skill_version_id`，同时保存 `manifestSnapshot` 与 `inputSnapshot`。
- 统一记录任务阶段、进度、确认门、成果和额度结算；Team 的真实排期／Swiss 卡片／照明／PDF／节点 Worker 与 Demo 的只读示例共用任务、成果和额度协议。
- 新建任务、人工确认后继续和失败重试统一进入 API 队列，按提交时保存的路由进行 FIFO 调度。
- 每个 API 可配置最大并发数与每分钟启动上限；提交任务时预占成员额度，完成后结算。
- 所有任务产物统一进入成果库，并保留来源任务、Skill 版本、成员和项目关联。
- Detail Atlas 只接收声明 `extensions.atlas` 的 CAD 成果，是 CAD Skill 的专用视图，不是通用数据层。
- PDF 与 CAD 仅保留各自需要的人工确认交互，其余流程使用通用任务协议。
- 项目空间、角色权限与完成后 @ 提醒已串联；Demo 使用成员切换，Team 使用真实账号会话和服务端项目授权。
- Team 的成员、项目、任务、队列、成果、额度、提醒和活动保存在 SQLite，服务重启后恢复；任务完成、成果登记和扣点在同一事务提交。
- Team 创建任务只按 `skillVersionId` 使用服务端已发布 Manifest，并匹配真实服务端 Worker Adapter；浏览器上传的 Manifest、执行声明和路由不会被信任。
- Team 的任务输入文件可真实上传、完成登记并按项目权限下载，默认保存到 `.data/files/`；Demo 仍只登记文件元数据。
- Provider 与 Skill 绑定保存在 SQLite；直接填写的 API Key 由服务端加密保存，管理接口只返回“是否已配置”，不返回 Key 或密文。
- `StorageAdapter` 与 OSS 文件引用契约保留为扩展点，但开源版不要求配置 OSS。

## 目录结构

```text
server/
├── auth/                   # 安装、登录、会话、密码与角色鉴权
├── workspace/              # 成员、项目、成果、额度、提醒与活动 Repository
├── registry/               # 服务端 Skill、不可变版本、发布／停用与权限 API
├── integrations/           # Provider 持久化、密钥加密、Skill 绑定与检测
├── storage/                # 本地文件上传、完成与项目授权下载
├── workers/                # Adapter、进程防护、Provider 网关与端到端测试
├── db/                     # SQLite 连接、事务与自动 migrations
├── backup.ts               # SQLite、主密钥与成果文件备份恢复
├── rate-limit.ts           # API、写入与源码导入固定窗口限流
├── log.ts                  # 服务端日志脱敏与长度限制
├── connection-check.ts     # 本地服务端 API 连接检测
├── job-queue.ts            # 任务与队列 HTTP 接口
├── job-store.ts            # SQLite 原子事务、容量调度与租约状态机
└── job-store.test.ts       # 并发、迁移、续租、过期、幂等与恢复测试
src/
├── api/                    # HTTP API 客户端与请求错误协议
├── app/                    # 应用级导航和共享类型
├── components/
│   ├── common/             # 弹窗、状态、头像、进度等通用组件
│   └── layout/             # 侧栏和顶栏
├── data/                   # 初始演示数据
├── features/
│   ├── artifacts/          # 统一成果、成果详情和 Atlas 专用详情
│   ├── auth/               # 安装、登录与会话恢复
│   ├── collaboration/      # 评论、留言、@提及的未来契约
│   ├── integrations/       # API 服务商、连接检测、路由与容量配置
│   ├── jobs/               # 任务协议、本地／服务端仓库、Worker 和队列调度
│   ├── members/            # 成员与角色契约
│   └── projects/           # 项目空间、服务端 Repository 与工作区状态
├── lib/                    # 日期、用量、CSV、本地状态等工具
├── pages/                  # 业务页面与详情视图
├── registry/
│   ├── manifests/          # 内置版本化 Skill manifest
│   ├── local.ts            # Demo 本地 Registry Adapter
│   ├── server-repository.ts # Team 服务端 Registry Repository
│   ├── useRegistry.ts      # 按运行模式选择 Registry，不在 Team 静默回退
│   ├── repository.ts       # Registry 仓储接口
│   └── types.ts            # manifest、输入、流程、输出和扩展协议
└── storage/                # 本地存储实现与 OSS 扩展契约
```

## API 任务队列

本地服务端按 API 路由分队列，而不是把所有任务全局串行。首次连接时会把当前浏览器任务一次性导入服务端，之后以服务端任务状态为准；接口不可用时才回退到浏览器本地模式：

1. 新建任务、人工确认后继续和失败重试先写入 `queued`。
2. 服务端在 `leaseNext` 事务中按 `queuedAt` 与任务 ID 排序，在每个 API 内按 FIFO 原子签发 Worker 租约。
3. 领取任务时同时检查运行并发数和最近 60 秒启动次数；未获名额的任务继续等待。
4. 新任务保存提交时的 API 路由快照，之后修改 Skill 的 API 绑定不会改变已排队任务的路由。
5. 排队、运行和待确认任务预占预计额度，任务完成后再结算实际演示用量。

`src/features/jobs/queue-service.ts` 定义队列契约：`enqueue`、`leaseNext`、`heartbeat`、`progress`、`complete` 和 `fail`。`server/job-store.ts` 是单机实现，使用 `BEGIN IMMEDIATE`、条件状态校验和 SQLite 事务原子完成任务领取、续租、重试、完成与失败；任务调度字段、租约、启动频率、幂等结果和路由分别存入结构化数据表，动态任务快照保留为 JSON 字段。`server/job-queue.ts` 将同一状态机暴露为 `/api/jobs` 与 `/api/queue/*` 接口。

任务与成员、成果、额度共用 `.data/atelier.sqlite`。真实 Worker 的“任务完成、成果登记、额度结算”在同一事务中提交；任一步失败都会整体回滚。首次启动若发现旧版 `ATELIER_JOB_STORE_PATH`（默认 `.data/atelier-jobs.json`），会在事务中导入一次，成功后保留为 `.migrated` 备份；即使旧路径重新出现 JSON，也不会再次导入或覆盖 SQLite。损坏的旧文件会阻止启动且不被修改，便于人工修复。

运行 `npm run test:s1` 可在独立临时目录验证跨 Store 并发领取、重复请求、心跳续租、过期回收、旧 Worker 拒绝写入、完成幂等、旧 JSON 迁移和原子结算回滚，不会修改演示数据。运行 `npm run test:s2` 验证独立 Worker 进程、Bearer Token 鉴权、任务级文件与 Provider 边界、过期租约接管和 Token 轮换。

## 新增或升级 Skill

1. Demo 可在 `src/registry/manifests/` 新增 JSON manifest，或复制现有 manifest 后升级 `version`；Team 由管理员在 Skill 管理中通过 GitHub／ZIP 源码或 Manifest 创建 Skill 和草稿版本。
2. 填写唯一 `name`、展示信息、`status`、`job_title_template`、`input_schema`、`workflow`、`outputs` 和 `resources.estimated_quota`，并补充可核验的源码与许可证信息。
3. 只有需要进入 Detail Atlas 的节点建模 Skill 才声明 `extensions.atlas`，并指定分类字段与参数字段。
4. 真实执行还需要实现并在服务端注册 Worker Adapter。`extensions.execution` 中的声明只描述适配需求，不能替代 `server/workers/routes.ts` 的白名单；外部 Provider 在 `providers` 声明。
5. `extensions.execution.demo` 统一向 Skill 选择卡片和运行表单提供 Demo 提示与提交策略，避免在页面组件中硬编码 Skill 名称。
6. Demo 重新启动或构建前端后会加载本地 manifest；Team 的新草稿必须先通过服务端结构检查和管理员人工审核，再发布用于新任务，无需重建前端。审核退回时需填写意见并修改后创建新版本。

任务已经保存的 Manifest 快照不会因后续改名、发布新版本或停用而改变。Team 提供完整历史版本、源码指纹、服务端结构适配报告、审核意见和发布／停用管理，但 GitHub 源码导入、Manifest 校验、结构适配通过与人工审核通过仍不等于任意 Skill 已自动具备真实执行能力。

## 未来接入位置

- **更多真实 API 与 Worker**：沿用排期、Swiss 卡片、照明、PDF 和节点链路的 Manifest、任务、存储与成果契约，为其他 Skill 分别实现 Adapter 和 Provider 调用；不把任意源码导入视为已经具备真实执行能力。
- **真实 OSS**：实现 `StorageAdapter` 的签名上传、完成确认和下载地址签发；任务与成果只保存 `FileRef`／`ossKey`，不依赖本地文件路径。
- **协作扩展**：在现有项目、成员和提醒契约上扩展评论等能力，避免把协作状态塞回任务组件。
- **生产队列扩展**：保留 `JobQueueService` 与 SQLite 事务契约，将更多 Skill 接入独立服务端 Worker；当前已支持单应用与独立 Worker 分离及 Token 鉴权。如需多应用实例、多 Worker 账号或高可用部署，仍需另行设计和验收。真实执行按任务绑定的 Skill 版本与输入快照运行。

## 当前边界

当前是可持续保存数据的本地全栈 Demo，公网部署仍需完成 HTTPS、安全审计和以下接入：

- Team 模式的账号、成员、项目授权、成果、额度、提醒和活动保存在 SQLite，并在服务端执行登录与项目级权限；Demo 模式仍使用浏览器演示数据和成员切换，不用于真实权限隔离。
- 任务、队列路由、租约、启动频率记录和幂等结果已迁入服务端 `.data/atelier.sqlite`；旧 JSON 仅用于首次导入并保留备份。
- Team 的任务输入文件会真实上传并受项目权限保护；Demo 的示例文件只登记名称、类型和大小等元数据。Team 表单已隐藏“使用示例文件”入口，真实 Worker 需要上传实际输入文件。
- 排期、Swiss 卡片、照明、PDF 转 HTML 和节点建模在 Team 模式生成真实文件；Team 不接受没有真实 Adapter 的模拟任务。照明的模型兼容性与视觉质量、节点的 Rhino／GH 本机打开效果仍需按实际环境验收；Swiss 卡片当前仅覆盖单张文字排版，不包含上游全部能力。
- 多标签页由服务端租约互斥。五条真实任务链路由服务端 Worker 执行，关闭页面也会继续；Team 不再接受没有真实服务端 Adapter 的模拟任务。默认使用单应用内置 Worker，也可关闭内置 Worker 并用 `npm run worker` 独立启动。独立 Worker 通过任务级 HTTP 接口访问文件与 Provider，不直接连接应用 SQLite；当前仍不声称支持多应用实例或高可用。
- 真实 OSS、ZIP 发布和更多 Skill 的模型执行尚未接入；节点当前只支持隐形井盖模板，不声称任意 PDF 自动建模。PostgreSQL 与 Redis 不是当前单机版本的必需组件。
- PDF 提取事实与夜景候选验收已绑定服务端记录和文件哈希，坏灯具会明确失败；这不等于 PDF 内容理解、夜景视觉质量或专业计算结果已经自动校核。PDF 预解析预算尚未完成，极端文件仍需在受控 Worker 环境中处理。
- 工作区成果、活动和提醒已按可见项目过滤后限量，活动与手动提醒使用服务端校验和任务事实；当前快照仍是固定数量窗口而非完整游标分页。团队／项目独立长期配额与队列行级存储尚未完成，不按公网不可信多租户服务发布。

Demo 模式的“重置演示数据”会同时重置 SQLite 中的服务端任务队列和浏览器演示数据。只清除浏览器存储不会删除服务端队列；如需完全清除运行数据，请备份后删除 `.data/atelier.sqlite` 与文件目录。Team 模式不提供此重置入口。

## 开源发布前审校（版本二）

- `OPEN_SOURCE_REVIEW.md` 记录版本二 RC 的 R1／R2、S0–S7 改动、实际验证、真实 Worker 边界和仍需外部审查的事项。
- `REVIEW_V1_TO_V2.md` 逐项对照第一版外部审查意见，明确区分“已落实”“部分落实”和“未按建议实施及原因”；它是维护者说明，不是第二轮外部审查结论。
- 项目代码与文档采用 **AGPL-3.0-only**，完整文本见根目录 `LICENSE`，`package.json` 使用相同 SPDX 标识。网络部署修改版本时需提供对应源码；第三方素材和依赖仍按各自许可证处理。
- `THIRD_PARTY_NOTICES.md`、`THIRD_PARTY_LICENSES.md` 和 `sbom.cdx.json` 记录引入 Skill、完整锁定依赖与素材授权注意事项。新增依赖、字体、真实截图或二进制发布时仍需重新核查并更新报告。
- 运行 `npm run audit:release` 检查常见密钥、本机绝对路径、运行数据库、私有测试素材和临时产物。打包副本可执行 `node scripts/release-audit.mjs --packed`，额外确认禁止目录不存在。
- 自动审计不替代人工安全、法律与真实模型质量审查。
