# 第三方来源与许可证注意事项

本文件不构成法律意见。维护者已选择 **AGPL-3.0-only**，完整许可证见根目录 `LICENSE`，`package.json` 使用相同 SPDX 标识。第三方代码、字体、模板、示例图、IES 与其他素材仍分别遵循其上游授权，不因本项目选择 AGPL 而改变。

完整的依赖许可证清单见 `THIRD_PARTY_LICENSES.md`，机器可读的 CycloneDX 1.6 清单见 `sbom.cdx.json`。两者由 `npm run supply-chain` 生成，CI 使用 `npm run supply-chain:check` 检查它们是否与锁文件同步。

## 随包 Skill 源码

| 目录 | 来源 | 本整合发布中的许可处理 |
| --- | --- | --- |
| `skills/lighting-consultant/` | https://github.com/murmurlab-lee/lighting-consultant | 维护者自有源码，作为工作台整体按根目录 AGPL-3.0-only 发布。截至 2026-12-24，原仓库未单独提供 `LICENSE`；这里的整合授权不表示原仓库已经补充许可证。 |
| `skills/pdf-to-html-slides-v3/` | https://github.com/murmurlab-lee/pdf-to-html-slides-v3 | 维护者自有源码，按根目录 AGPL-3.0-only 发布；同时遵守 PyMuPDF 等依赖的许可义务。原仓库许可证状态同上。 |
| `skills/cad-detail-to-rhino-gh/` | https://github.com/murmurlab-lee/cad-detail-to-rhino-gh | 维护者自有源码，按根目录 AGPL-3.0-only 发布；同时遵守 PyMuPDF、rhino3dm 等依赖的许可义务。原仓库许可证状态同上。 |
| `skills/guizang-social-card-skill/` | https://github.com/op7418/guizang-social-card-skill | 第三方源码；接入基线为 commit `64d02d435fb092d3b403455a875e842fc8f29b8b`。上游根目录 `LICENSE` 与 README 标注 AGPL-3.0，已保留完整许可证、来源与署名。上游 `package.json` 仍写 ISC，与上述文本不一致；本次按上游 LICENSE 处理，并明确保留该冲突记录，建议上游修正元数据。 |

工作台适配只启用 Swiss 的文字到单张 PNG 子集，不因此获得上游其他能力的再分发授权。使用或再次分发这些目录时，应保留相应来源、版权和许可证文件。

## 随包素材清点

- 三个维护者自有 Skill 的 `assets/` 与 `references/` 当前为代码、HTML、JSON、Markdown 和参数模板，不包含外部照片、字体文件或 IES 实测文件。
- Swiss 上游包含 9 张 WebP 材质背景，位于 `skills/guizang-social-card-skill/assets/screenshot-backgrounds/`；它们随上游源码保留，按上述上游 LICENSE 处理，不单独宣称为无版权素材。
- 工作台成果库与 Atlas 的演示视觉由项目代码绘制，不使用外部照片。后续替换为真实项目截图时，必须重新核对客户资料、隐私与公开授权。
- Swiss 首次渲染可能从上游指定的 Google Fonts／google/fonts 来源下载并缓存字体子集，失败时回退到本机字体。字体不随源码包附带，下载后仍遵循各字体许可证；发布包含这些字体的二进制或镜像时需另外保留其许可正文。
- Chromium 由 Playwright 单独下载，或复用使用者已有的 Chrome／Chromium，不随开源源码包分发。

## Python 依赖与锁定

`requirements-lock.txt` 固定 22 个直接和传递依赖版本，`scripts/python-packages.json` 记录对应版本、许可证和项目地址。安装命令：

```bash
python -m pip install -r requirements-lock.txt
```

- **PyMuPDF**：锁定版本元数据声明 GNU AGPL 3.0 或 Artifex Commercial 双许可路径。公开分发或提供网络服务前，必须评估并履行相应 copyleft 义务，或取得商业许可；不能仅因主项目采用 AGPL 就忽略其他条款。
- **PyRadiance／Radiance**：随包许可为 Radiance Software License 2.0，报告中使用 `LicenseRef-Radiance-2.0`，完整正文以安装包许可文件为准。
- **Matplotlib**：使用其自有许可协议，报告中使用 `LicenseRef-Matplotlib`；安装包还包含 bundled 组件的许可说明。
- **NumPy、OpenCV、SciPy 等 wheel**：可能包含具有独立许可的 bundled 组件。发布二进制环境、容器或安装包时，必须保留 wheel 内的全部许可正文，不能只复制本仓库的汇总表。
- `requirements-optional.txt` 只用于独立运行可选 OSS 构造库脚本；工作台默认本地存储不需要它。其传递依赖仍包含在完整锁文件中。

## JavaScript 依赖

根目录 `package-lock.json` 与 `skills/guizang-social-card-skill/package-lock.json` 共同锁定全部 npm 依赖。当前报告覆盖 586 条 npm 锁文件记录，按包名和版本去重后为 565 个组件。

Playwright、Playwright Core 和 fsevents 的部分锁文件条目没有 `license` 字段；`scripts/supply-chain-lib.mjs` 中按上游包或许可证文件补充为 Apache-2.0、Apache-2.0 和 MIT。任何其他缺失许可证都会导致生成或 CI 失败，不会静默标成“已确认”。

## 更新与发布检查

1. 修改 npm 依赖时使用对应锁文件安装，并提交更新后的 lockfile；Python 依赖则重新在干净环境解析、安装、测试并更新 `requirements-lock.txt` 与许可证元数据。
2. 运行 `npm run supply-chain` 重新生成报告，再运行 `npm run test:s6` 和 `npm run supply-chain:check`。
3. 运行 `npm audit` 与 `npm audit --prefix skills/guizang-social-card-skill`；漏洞扫描不能替代许可证审查。
4. `npm run build` 会先检查报告同步状态，并把 `LICENSE`、本文件、完整清单和 SBOM 复制到 `dist/`。
5. 公开分发或网络部署修改版本时，履行 AGPL-3.0-only 的对应源码提供与许可声明义务；第三方素材和二进制依赖仍需分别处理。
