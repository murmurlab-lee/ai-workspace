# CAD Detail to Rhino / GH · Atelier Worker

原仓库来源：`murmurlab-lee/cad-detail-to-rhino-gh`。当前 Atelier 适配只开放原仓库已验证的**隐形铺装井盖参数模板**，不代表任意 PDF／DWG 自动建模。

## 当前真实链路

1. PDF 由 PyMuPDF 栅格化，作为人工核对图面的参照；不会声称自动读取任意尺寸。
2. 成员在确认页核对并修改 13 项参数，服务端校验模板结构、数值范围和整数约束。
3. `rhino3dm` 生成并回读 Rhino 7 `.3dm`，同时生成 `.ghx` 和轴测 `.png`。
4. 交付前检查 60 个构件、10 个图层、非白名单碰撞和 GHX 五重结构；三项成果鉴权下载，并登记项目本地 Detail Atlas。

不强制外部模型 API，也不要求 OSS。Demo 仅支持查看隐形铺装井盖示例，不创建模拟 Rhino／GHX 成果。

## Python 环境

推荐 64 位 Python 3.11／3.12：

```bash
python -m pip install -r skills/cad-detail-to-rhino-gh/requirements.txt
npm run doctor
npm run test:cad-detail:real
```

真实回归使用本地生成的技术图 PDF，不访问外部模型或 OSS，报告与三项下载成果写入已忽略的 `test-outputs/`。

安装 `dotnet` SDK 时会额外执行 GH 包装模拟编译；未安装则明确记录为跳过。结构校验不等同于 Rhino／Grasshopper 本机打开验收，后者仍需在实际设计环境完成。

## OSS 扩展边界

`scripts/library_add.py` 保留原独立 Skill 的可选 OSS 入库能力，Atelier Worker 不调用它。只有独立运行该脚本时才需要：

```bash
python -m pip install -r skills/cad-detail-to-rhino-gh/requirements-optional.txt
```

凭据必须通过使用者的环境配置提供；开源仓库不包含 AccessKey、Bucket 配置或 `library_oss.json`。

## 目录

- `scripts/atelier_worker.py`：Atelier 适配与真实三成果生成。
- `scripts/rhino3dm_helpers.py`：Rhino 文件和图层写入。
- `scripts/ghx_gen.py`、`scripts/validate_ghx.py`：GHX 生成与结构校验。
- `scripts/check_intersections.py`：构件碰撞检查。
- `scripts/compile_check/`：可选 dotnet 模拟编译。
- `assets/`、`references/`：模板、脚本体与原始工作流说明。
