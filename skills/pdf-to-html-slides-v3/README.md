# PDF to HTML Slides v3 · Atelier Worker

将建筑设计汇报 PDF 转为可独立打开的单文件 HTML。保留原仓库的 PyMuPDF 提取、8 类模板、确定性中英词典和前端资源，并增加 Atelier 工作台适配层。

## 工作台链路

1. 服务端接收受项目权限保护的 PDF。
2. `scripts/atelier_worker.py` 调用原提取与预览代码。
3. 成员在工作台逐页确认或调整模板。
4. Worker 生成内嵌图片、脚本、样式与页面数据的 HTML，成果入库后可鉴权下载。

不强制调用外部模型 API。Demo 仅查看内置示例；真实生成需要服务端 API、Team 项目文件与 Python Worker。

## Python 环境

推荐 64 位 Python 3.11／3.12：

```bash
python -m pip install -r skills/pdf-to-html-slides-v3/requirements.txt
npm run doctor
npm run test:pdf-html:real
```

真实回归使用本地生成的 PDF，不依赖 `test-inputs/` 私有素材，不调用外部模型。结果写入已忽略的 `test-outputs/`。

## 目录

- `scripts/atelier_worker.py`：Atelier 任务协议与 doctor／prepare／build 入口。
- `scripts/extract_pdf.py`：PDF 页面、文字与图片提取。
- `scripts/generate_config.py`：模板匹配。
- `scripts/build_preview.py`、`scripts/build_site.py`：预览与最终单文件构建。
- `assets/frontend/`：工作台预览和独立 HTML 使用的前端资源。
- `references/`：模板和匹配规则。

## 边界

- 单任务最多 200 页；实际模板效果需用目标 PDF 验收。
- 中英翻译使用确定性建筑词典，未识别中文不会伪装成英文。
- PyMuPDF 的许可证为 AGPL-3.0 或商业许可；发布与部署前需完成许可证评估。
