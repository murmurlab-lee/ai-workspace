# Lighting Consultant · Atelier Worker

室内照明顾问：三阶段标注、AI 夜景、Radiance 照度计算、面光源与灯具表。保留原 Skill 工作流，并通过 `scripts/atelier_worker.py` 接入服务端任务、项目文件和成果协议。

## 运行要求

- 64 位 Python 3.11／3.12。
- `requirements.txt` 中的 NumPy、OpenCV、Matplotlib、PyMuPDF、Shapely、Pillow、PyRadiance 与 SciPy。
- 在 API 管理中配置视觉理解与夜景生图 Provider，并完成 Skill 绑定与连接检测。
- Demo 仅查看内置示例；真实生成需要服务端 API、Team 项目文件和上述运行环境。

```bash
python -m pip install -r skills/lighting-consultant/requirements.txt
npm run doctor
npm run test:lighting:real
```

`ATELIER_PYTHON` 指定解释器。字体与 Radiance 路径可通过 `ATELIER_CJK_FONT`、`ATELIER_CJK_FONT_BOLD`、`ATELIER_RADIANCE_BIN`、`PYRADIANCE_LIB` 覆盖。

## 验收边界

真实回归复用本地私有素材与已确认夜景，不调用外部模型；素材不进入开源仓库，可用 `ATELIER_LIGHTING_FIXTURE_DIR` 指定。OpenAI 兼容请求代码已接入，但具体 Provider 兼容性和夜景视觉质量仍需在配置真实服务后单独验收。
