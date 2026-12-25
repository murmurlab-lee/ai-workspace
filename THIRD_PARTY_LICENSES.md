# 第三方依赖许可证清单

> 本文件由 `npm run supply-chain` 根据两份 npm 锁文件、`requirements-lock.txt` 和经核对的 Python 许可证元数据生成。请勿手工编辑。
> 许可证标识来自上游包元数据或对上游许可文件的核对；本清单不构成法律意见，也不替代依赖包内的完整许可证正文。

## 汇总

- npm 锁文件记录：586 项；按名称与版本去重后：565 个组件。
- Python 锁定组件：22 个。
- SBOM：根目录 `sbom.cdx.json`，CycloneDX 1.6，共 591 个组件（含 4 个随包 Skill 源码组件）。
- `development` 表示 npm 锁文件中的开发依赖；`optional` 表示可选平台依赖。

## 随包 Skill 源码

| 目录 | 版本／commit | 许可证／许可名称 | 来源说明 |
| --- | --- | --- | --- |
| `skills/lighting-consultant` | 1.0.0 | AGPL-3.0-only | 维护者自有源码；本整合发布按根目录许可证授权 |
| `skills/pdf-to-html-slides-v3` | 3.1.0 | AGPL-3.0-only | 维护者自有源码；本整合发布按根目录许可证授权 |
| `skills/cad-detail-to-rhino-gh` | 1.4.0 | AGPL-3.0-only | 维护者自有源码；本整合发布按根目录许可证授权 |
| `skills/guizang-social-card-skill` | 64d02d435fb092d3b403455a875e842fc8f29b8b | LicenseRef-Guizang-AGPL-3.0 | 第三方上游源码；保留 LICENSE、署名、来源与接入 commit |

## 许可证分布

| 许可证／许可名称 | 组件数 |
| --- | ---: |
| (MIT AND Zlib) | 1 |
| 0BSD | 1 |
| AGPL-3.0-only OR LicenseRef-Artifex-Commercial | 1 |
| Apache-2.0 | 34 |
| Apache-2.0 AND BSD-3-Clause | 1 |
| Apache-2.0 OR BSD-2-Clause | 1 |
| BlueOak-1.0.0 | 2 |
| BSD-2-Clause | 7 |
| BSD-3-Clause | 13 |
| BSD-3-Clause AND 0BSD AND MIT AND Zlib AND CC0-1.0 | 1 |
| CC-BY-4.0 | 1 |
| ISC | 27 |
| LicenseRef-Matplotlib | 1 |
| LicenseRef-Radiance-2.0 | 1 |
| MIT | 491 |
| MIT AND ISC | 1 |
| MIT-CMU | 1 |
| MPL-2.0 | 1 |
| Python-2.0 | 1 |

## 全部组件

| 生态 | 包名 | 版本 | 许可证／许可名称 | 来源 | 开发依赖 | 可选依赖 |
| --- | --- | --- | --- | --- | --- | --- |
| npm | `@alloc/quick-lru` | 5.2.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/code-frame` | 7.29.20 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/compat-data` | 7.29.17 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/core` | 7.29.21 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/generator` | 7.29.21 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/helper-annotate-as-pure` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/helper-compilation-targets` | 7.29.17 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/helper-create-class-features-plugin` | 7.29.12 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/helper-create-regexp-features-plugin` | 7.29.10 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/helper-define-polyfill-provider` | 0.6.8 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/helper-globals` | 7.29.17 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/helper-member-expression-to-functions` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/helper-module-imports` | 7.29.17 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/helper-module-transforms` | 7.29.20 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/helper-optimise-call-expression` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/helper-plugin-utils` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/helper-remap-async-to-generator` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/helper-replace-supers` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/helper-skip-transparent-expression-wrappers` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/helper-string-parser` | 7.29.20 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/helper-validator-identifier` | 7.29.20 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/helper-validator-option` | 7.29.17 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/helper-wrap-function` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/helpers` | 7.29.20 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/parser` | 7.29.21 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-bugfix-firefox-class-in-computed-class-key` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-bugfix-safari-class-field-initializer-scope` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-bugfix-safari-id-destructuring-collision-in-function-expression` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-bugfix-safari-rest-destructuring-rhs-array` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-bugfix-v8-spread-parameters-in-optional-chaining` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-bugfix-v8-static-class-fields-redefine-readonly` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-proposal-decorators` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-proposal-private-property-in-object` | 7.21.0-placeholder-for-preset-env.2 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-syntax-decorators` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-syntax-import-assertions` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-syntax-import-attributes` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-syntax-jsx` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-syntax-typescript` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-syntax-unicode-sets-regex` | 7.18.6 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-arrow-functions` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-async-generator-functions` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-async-to-generator` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-block-scoped-functions` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-block-scoping` | 7.29.12 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-class-properties` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-class-static-block` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-classes` | 7.29.11 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-computed-properties` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-destructuring` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-dotall-regex` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-duplicate-keys` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-duplicate-named-capturing-groups-regex` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-dynamic-import` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-explicit-resource-management` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-exponentiation-operator` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-export-namespace-from` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-for-of` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-function-name` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-json-strings` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-literals` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-logical-assignment-operators` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-member-expression-literals` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-modules-amd` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-modules-commonjs` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-modules-systemjs` | 7.29.8 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-modules-umd` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-named-capturing-groups-regex` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-new-target` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-nullish-coalescing-operator` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-numeric-separator` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-object-rest-spread` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-object-super` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-optional-catch-binding` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-optional-chaining` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-parameters` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-private-methods` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-private-property-in-object` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-property-literals` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-react-display-name` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-react-jsx-development` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-react-jsx-self` | 7.27.1 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-react-jsx-source` | 7.27.1 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-react-jsx` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-react-pure-annotations` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-regenerator` | 7.29.8 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-regexp-modifiers` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-reserved-words` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-shorthand-properties` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-spread` | 7.29.11 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-sticky-regex` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-template-literals` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-typeof-symbol` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-typescript` | 7.29.9 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-unicode-escapes` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-unicode-property-regex` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-unicode-regex` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/plugin-transform-unicode-sets-regex` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/preset-env` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/preset-modules` | 0.1.6-no-external-plugins | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/preset-react` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/preset-typescript` | 7.29.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/runtime` | 7.28.4 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@babel/template` | 7.29.17 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/traverse` | 7.29.20 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@babel/types` | 7.29.20 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@date-fns/tz` | 1.4.1 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@esbuild/aix-ppc64` | 0.27.2 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@esbuild/android-arm` | 0.27.2 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@esbuild/android-arm64` | 0.27.2 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@esbuild/android-x64` | 0.27.2 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@esbuild/darwin-arm64` | 0.27.2 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@esbuild/darwin-x64` | 0.27.2 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@esbuild/freebsd-arm64` | 0.27.2 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@esbuild/freebsd-x64` | 0.27.2 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@esbuild/linux-arm` | 0.27.2 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@esbuild/linux-arm64` | 0.27.2 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@esbuild/linux-ia32` | 0.27.2 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@esbuild/linux-loong64` | 0.27.2 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@esbuild/linux-mips64el` | 0.27.2 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@esbuild/linux-ppc64` | 0.27.2 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@esbuild/linux-riscv64` | 0.27.2 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@esbuild/linux-s390x` | 0.27.2 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@esbuild/linux-x64` | 0.27.2 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@esbuild/netbsd-arm64` | 0.27.2 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@esbuild/netbsd-x64` | 0.27.2 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@esbuild/openbsd-arm64` | 0.27.2 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@esbuild/openbsd-x64` | 0.27.2 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@esbuild/openharmony-arm64` | 0.27.2 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@esbuild/sunos-x64` | 0.27.2 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@esbuild/win32-arm64` | 0.27.2 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@esbuild/win32-ia32` | 0.27.2 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@esbuild/win32-x64` | 0.27.2 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@eslint-community/eslint-utils` | 4.9.1 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@eslint-community/regexpp` | 4.12.2 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@eslint/config-array` | 0.21.1 | Apache-2.0 | 工作台根项目 | 是 | 否 |
| npm | `@eslint/config-helpers` | 0.4.2 | Apache-2.0 | 工作台根项目 | 是 | 否 |
| npm | `@eslint/core` | 0.17.0 | Apache-2.0 | 工作台根项目 | 是 | 否 |
| npm | `@eslint/eslintrc` | 3.3.3 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@eslint/js` | 9.39.2 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@eslint/object-schema` | 2.1.7 | Apache-2.0 | 工作台根项目 | 是 | 否 |
| npm | `@eslint/plugin-kit` | 0.4.1 | Apache-2.0 | 工作台根项目 | 是 | 否 |
| npm | `@floating-ui/core` | 1.7.3 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@floating-ui/dom` | 1.7.4 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@floating-ui/react-dom` | 2.1.6 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@floating-ui/utils` | 0.2.10 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@hookform/resolvers` | 5.2.2 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@humanfs/core` | 0.19.2 | Apache-2.0 | 工作台根项目 | 是 | 否 |
| npm | `@humanfs/node` | 0.16.8 | Apache-2.0 | 工作台根项目 | 是 | 否 |
| npm | `@humanfs/types` | 0.15.0 | Apache-2.0 | 工作台根项目 | 是 | 否 |
| npm | `@humanwhocodes/module-importer` | 1.0.1 | Apache-2.0 | 工作台根项目 | 是 | 否 |
| npm | `@humanwhocodes/retry` | 0.4.3 | Apache-2.0 | 工作台根项目 | 是 | 否 |
| npm | `@isaacs/nonrecursive-glob-match` | 1.1.10 | BlueOak-1.0.0 | 工作台根项目 | 否 | 否 |
| npm | `@jridgewell/gen-mapping` | 0.3.13 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@jridgewell/remapping` | 2.3.5 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@jridgewell/resolve-uri` | 3.1.2 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@jridgewell/sourcemap-codec` | 1.5.5 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@jridgewell/trace-mapping` | 0.3.31 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@nodelib/fs.scandir` | 2.1.5 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@nodelib/fs.stat` | 2.0.5 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@nodelib/fs.walk` | 1.2.8 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@radix-ui/number` | 1.1.1 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/primitive` | 1.1.3 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-accordion` | 1.2.12 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-alert-dialog` | 1.1.15 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-arrow` | 1.1.7 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-aspect-ratio` | 1.1.8 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-avatar` | 1.1.11 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-checkbox` | 1.3.3 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-collapsible` | 1.1.12 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-collection` | 1.1.7 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-compose-refs` | 1.1.2 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-context-menu` | 2.2.16 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-context` | 1.1.2 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-context` | 1.1.3 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-dialog` | 1.1.15 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-direction` | 1.1.1 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-dismissable-layer` | 1.1.11 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-dropdown-menu` | 2.1.16 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-focus-guards` | 1.1.3 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-focus-scope` | 1.1.7 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-hover-card` | 1.1.15 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-id` | 1.1.1 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-label` | 2.1.8 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-menu` | 2.1.16 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-menubar` | 1.1.16 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-navigation-menu` | 1.2.14 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-popover` | 1.1.15 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-popper` | 1.2.8 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-portal` | 1.1.9 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-presence` | 1.1.5 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-primitive` | 2.1.3 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-primitive` | 2.1.4 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-progress` | 1.1.8 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-radio-group` | 1.3.8 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-roving-focus` | 1.1.11 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-scroll-area` | 1.2.10 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-select` | 2.2.6 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-separator` | 1.1.8 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-slider` | 1.3.6 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-slot` | 1.2.3 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-slot` | 1.2.4 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-switch` | 1.2.6 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-tabs` | 1.1.13 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-toggle-group` | 1.1.11 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-toggle` | 1.1.10 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-tooltip` | 1.2.8 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-use-callback-ref` | 1.1.1 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-use-controllable-state` | 1.2.2 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-use-effect-event` | 0.0.2 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-use-escape-keydown` | 1.1.1 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-use-is-hydrated` | 0.1.0 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-use-layout-effect` | 1.1.1 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-use-previous` | 1.1.1 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-use-rect` | 1.1.1 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-use-size` | 1.1.1 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/react-visually-hidden` | 1.2.3 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@radix-ui/rect` | 1.1.1 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@rolldown/pluginutils` | 1.0.0-beta.53 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@rollup/rollup-android-arm-eabi` | 4.71.1 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@rollup/rollup-android-arm64` | 4.71.1 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@rollup/rollup-android-x64` | 4.71.1 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@rollup/rollup-darwin-arm64` | 4.71.1 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@rollup/rollup-darwin-x64` | 4.71.1 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@rollup/rollup-freebsd-arm64` | 4.71.1 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@rollup/rollup-freebsd-x64` | 4.71.1 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@rollup/rollup-linux-arm-gnueabihf` | 4.71.1 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@rollup/rollup-linux-arm-musleabihf` | 4.71.1 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@rollup/rollup-linux-arm64-gnu` | 4.71.1 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@rollup/rollup-linux-arm64-musl` | 4.71.1 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@rollup/rollup-linux-loong64-gnu` | 4.71.1 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@rollup/rollup-linux-loong64-musl` | 4.71.1 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@rollup/rollup-linux-ppc64-gnu` | 4.71.1 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@rollup/rollup-linux-ppc64-musl` | 4.71.1 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@rollup/rollup-linux-riscv64-gnu` | 4.71.1 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@rollup/rollup-linux-riscv64-musl` | 4.71.1 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@rollup/rollup-linux-s390x-gnu` | 4.71.1 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@rollup/rollup-linux-x64-gnu` | 4.71.1 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@rollup/rollup-linux-x64-musl` | 4.71.1 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@rollup/rollup-openbsd-x64` | 4.71.1 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@rollup/rollup-openharmony-arm64` | 4.71.1 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@rollup/rollup-win32-arm64-msvc` | 4.71.1 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@rollup/rollup-win32-ia32-msvc` | 4.71.1 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@rollup/rollup-win32-x64-gnu` | 4.71.1 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@rollup/rollup-win32-x64-msvc` | 4.71.1 | MIT | 工作台根项目 | 是 | 是 |
| npm | `@standard-schema/utils` | 0.3.0 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@types/babel__core` | 7.20.5 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@types/babel__generator` | 7.27.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@types/babel__template` | 7.4.4 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@types/babel__traverse` | 7.28.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@types/d3-array` | 3.2.2 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@types/d3-color` | 3.1.3 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@types/d3-ease` | 3.0.2 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@types/d3-interpolate` | 3.0.4 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@types/d3-path` | 3.1.1 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@types/d3-scale` | 4.0.9 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@types/d3-shape` | 3.1.7 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@types/d3-time` | 3.0.4 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@types/d3-timer` | 3.0.2 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@types/estree` | 1.0.11 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@types/json-schema` | 7.0.15 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@types/node` | 24.10.4 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@types/react-dom` | 19.2.3 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@types/react` | 19.2.7 | MIT | 工作台根项目 | 否 | 否 |
| npm | `@typescript-eslint/eslint-plugin` | 8.77.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@typescript-eslint/parser` | 8.77.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@typescript-eslint/project-service` | 8.77.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@typescript-eslint/scope-manager` | 8.77.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@typescript-eslint/tsconfig-utils` | 8.77.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@typescript-eslint/type-utils` | 8.77.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@typescript-eslint/types` | 8.77.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@typescript-eslint/typescript-estree` | 8.77.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@typescript-eslint/utils` | 8.77.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@typescript-eslint/visitor-keys` | 8.77.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `@vitejs/plugin-react` | 5.1.2 | MIT | 工作台根项目 | 是 | 否 |
| npm | `abort-controller` | 3.0.0 | MIT | 工作台根项目 | 否 | 否 |
| npm | `acorn-jsx` | 5.3.2 | MIT | 工作台根项目 | 是 | 否 |
| npm | `acorn` | 8.15.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `ajv` | 6.15.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `ansi-styles` | 4.3.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `any-promise` | 1.3.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `anymatch` | 3.1.3 | ISC | 工作台根项目 | 是 | 否 |
| npm | `archiver-node` | 9.0.1 | MIT | 工作台根项目 | 否 | 否 |
| npm | `arg` | 5.0.2 | MIT | 工作台根项目 | 是 | 否 |
| npm | `argparse` | 2.0.1 | Python-2.0 | Swiss 卡片 Worker、工作台根项目 | 否 | 否 |
| npm | `aria-hidden` | 1.2.6 | MIT | 工作台根项目 | 否 | 否 |
| npm | `async` | 3.2.6 | MIT | 工作台根项目 | 否 | 否 |
| npm | `autoprefixer` | 10.4.23 | MIT | 工作台根项目 | 是 | 否 |
| npm | `b4a` | 1.9.1 | Apache-2.0 | 工作台根项目 | 否 | 否 |
| npm | `babel-plugin-polyfill-corejs2` | 0.4.17 | MIT | 工作台根项目 | 是 | 否 |
| npm | `babel-plugin-polyfill-corejs3` | 0.14.2 | MIT | 工作台根项目 | 是 | 否 |
| npm | `babel-plugin-polyfill-regenerator` | 0.6.8 | MIT | 工作台根项目 | 是 | 否 |
| npm | `balanced-match` | 1.0.2 | MIT | 工作台根项目 | 是 | 否 |
| npm | `balanced-match` | 4.0.4 | MIT | 工作台根项目 | 否 | 否 |
| npm | `bare-buffer` | 3.7.4 | Apache-2.0 | 工作台根项目 | 否 | 否 |
| npm | `bare-events` | 2.10.3 | Apache-2.0 | 工作台根项目 | 否 | 否 |
| npm | `bare-fs` | 4.10.0 | Apache-2.0 | 工作台根项目 | 否 | 否 |
| npm | `bare-path` | 3.1.3 | Apache-2.0 | 工作台根项目 | 否 | 否 |
| npm | `bare-stream` | 2.13.4 | Apache-2.0 | 工作台根项目 | 否 | 否 |
| npm | `bare-url` | 2.7.0 | Apache-2.0 | 工作台根项目 | 否 | 否 |
| npm | `base64-js` | 1.5.1 | MIT | 工作台根项目 | 否 | 否 |
| npm | `baseline-browser-mapping` | 2.11.35 | Apache-2.0 | 工作台根项目 | 是 | 否 |
| npm | `binary-extensions` | 2.3.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `brace-expansion` | 1.1.22 | MIT | 工作台根项目 | 是 | 否 |
| npm | `brace-expansion` | 5.1.6 | MIT | 工作台根项目 | 否 | 否 |
| npm | `braces` | 3.0.3 | MIT | 工作台根项目 | 是 | 否 |
| npm | `browserslist` | 4.29.5 | MIT | 工作台根项目 | 是 | 否 |
| npm | `buffer-crc32` | 1.0.0 | MIT | 工作台根项目 | 否 | 否 |
| npm | `buffer` | 6.0.3 | MIT | 工作台根项目 | 否 | 否 |
| npm | `callsites` | 3.1.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `camelcase-css` | 2.0.1 | MIT | 工作台根项目 | 是 | 否 |
| npm | `caniuse-lite` | 1.0.30001820 | CC-BY-4.0 | 工作台根项目 | 是 | 否 |
| npm | `chalk` | 4.1.2 | MIT | 工作台根项目 | 是 | 否 |
| npm | `chokidar` | 3.6.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `class-variance-authority` | 0.7.1 | Apache-2.0 | 工作台根项目 | 否 | 否 |
| npm | `clsx` | 2.1.1 | MIT | 工作台根项目 | 否 | 否 |
| npm | `cmdk` | 1.1.1 | MIT | 工作台根项目 | 否 | 否 |
| npm | `color-convert` | 2.0.1 | MIT | 工作台根项目 | 是 | 否 |
| npm | `color-name` | 1.1.4 | MIT | 工作台根项目 | 是 | 否 |
| npm | `commander` | 4.1.1 | MIT | 工作台根项目 | 是 | 否 |
| npm | `compress-commons` | 7.0.1 | MIT | 工作台根项目 | 否 | 否 |
| npm | `concat-map` | 0.0.1 | MIT | 工作台根项目 | 是 | 否 |
| npm | `convert-source-map` | 2.0.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `cookie` | 1.1.1 | MIT | 工作台根项目 | 否 | 否 |
| npm | `core-js-compat` | 3.51.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `crc-32` | 1.2.2 | Apache-2.0 | 工作台根项目 | 否 | 否 |
| npm | `crc32-stream` | 7.0.1 | MIT | 工作台根项目 | 否 | 否 |
| npm | `cross-spawn` | 7.1.2 | MIT | 工作台根项目 | 是 | 否 |
| npm | `csstype` | 3.2.3 | MIT | 工作台根项目 | 否 | 否 |
| npm | `d3-array` | 3.2.4 | ISC | 工作台根项目 | 否 | 否 |
| npm | `d3-color` | 3.1.0 | ISC | 工作台根项目 | 否 | 否 |
| npm | `d3-ease` | 3.0.1 | BSD-3-Clause | 工作台根项目 | 否 | 否 |
| npm | `d3-format` | 3.1.0 | ISC | 工作台根项目 | 否 | 否 |
| npm | `d3-interpolate` | 3.0.1 | ISC | 工作台根项目 | 否 | 否 |
| npm | `d3-path` | 3.1.0 | ISC | 工作台根项目 | 否 | 否 |
| npm | `d3-scale` | 4.0.2 | ISC | 工作台根项目 | 否 | 否 |
| npm | `d3-shape` | 3.2.0 | ISC | 工作台根项目 | 否 | 否 |
| npm | `d3-time-format` | 4.1.0 | ISC | 工作台根项目 | 否 | 否 |
| npm | `d3-time` | 3.1.0 | ISC | 工作台根项目 | 否 | 否 |
| npm | `d3-timer` | 3.0.1 | ISC | 工作台根项目 | 否 | 否 |
| npm | `date-fns-jalali` | 4.1.0-0 | MIT | 工作台根项目 | 否 | 否 |
| npm | `date-fns` | 4.1.0 | MIT | 工作台根项目 | 否 | 否 |
| npm | `debug` | 4.4.3 | MIT | 工作台根项目 | 是 | 否 |
| npm | `decimal.js-light` | 2.5.1 | MIT | 工作台根项目 | 否 | 否 |
| npm | `deep-is` | 0.1.4 | MIT | 工作台根项目 | 是 | 否 |
| npm | `detect-node-es` | 1.1.0 | MIT | 工作台根项目 | 否 | 否 |
| npm | `didyoumean` | 1.2.2 | Apache-2.0 | 工作台根项目 | 是 | 否 |
| npm | `dlv` | 1.1.3 | MIT | 工作台根项目 | 是 | 否 |
| npm | `dom-helpers` | 5.2.1 | MIT | 工作台根项目 | 否 | 否 |
| npm | `electron-to-chromium` | 1.5.473 | ISC | 工作台根项目 | 是 | 否 |
| npm | `embla-carousel-react` | 8.6.0 | MIT | 工作台根项目 | 否 | 否 |
| npm | `embla-carousel-reactive-utils` | 8.6.0 | MIT | 工作台根项目 | 否 | 否 |
| npm | `embla-carousel` | 8.6.0 | MIT | 工作台根项目 | 否 | 否 |
| npm | `esbuild` | 0.27.2 | MIT | 工作台根项目 | 是 | 否 |
| npm | `escalade` | 3.2.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `escape-string-regexp` | 4.0.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `eslint-plugin-react-hooks` | 7.0.1 | MIT | 工作台根项目 | 是 | 否 |
| npm | `eslint-plugin-react-refresh` | 0.4.26 | MIT | 工作台根项目 | 是 | 否 |
| npm | `eslint-scope` | 8.4.0 | BSD-2-Clause | 工作台根项目 | 是 | 否 |
| npm | `eslint-visitor-keys` | 3.4.3 | Apache-2.0 | 工作台根项目 | 是 | 否 |
| npm | `eslint-visitor-keys` | 4.2.1 | Apache-2.0 | 工作台根项目 | 是 | 否 |
| npm | `eslint-visitor-keys` | 5.0.1 | Apache-2.0 | 工作台根项目 | 是 | 否 |
| npm | `eslint` | 9.39.2 | MIT | 工作台根项目 | 是 | 否 |
| npm | `espree` | 10.4.0 | BSD-2-Clause | 工作台根项目 | 是 | 否 |
| npm | `esquery` | 1.7.0 | BSD-3-Clause | 工作台根项目 | 是 | 否 |
| npm | `esrecurse` | 4.3.0 | BSD-2-Clause | 工作台根项目 | 是 | 否 |
| npm | `estraverse` | 5.3.0 | BSD-2-Clause | 工作台根项目 | 是 | 否 |
| npm | `esutils` | 2.0.3 | BSD-2-Clause | 工作台根项目 | 是 | 否 |
| npm | `event-target-shim` | 5.0.1 | MIT | 工作台根项目 | 否 | 否 |
| npm | `eventemitter3` | 4.0.7 | MIT | 工作台根项目 | 否 | 否 |
| npm | `events-universal` | 1.0.1 | Apache-2.0 | 工作台根项目 | 否 | 否 |
| npm | `events` | 3.3.0 | MIT | 工作台根项目 | 否 | 否 |
| npm | `fast-deep-equal` | 3.1.3 | MIT | 工作台根项目 | 是 | 否 |
| npm | `fast-equals` | 5.4.0 | MIT | 工作台根项目 | 否 | 否 |
| npm | `fast-fifo` | 1.3.2 | MIT | 工作台根项目 | 否 | 否 |
| npm | `fast-glob` | 3.3.3 | MIT | 工作台根项目 | 是 | 否 |
| npm | `fast-json-stable-stringify` | 2.1.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `fast-levenshtein` | 2.0.6 | MIT | 工作台根项目 | 是 | 否 |
| npm | `fastq` | 1.20.1 | ISC | 工作台根项目 | 是 | 否 |
| npm | `fdir` | 6.5.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `fflate` | 0.8.4 | MIT | 工作台根项目 | 否 | 否 |
| npm | `file-entry-cache` | 8.0.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `fill-range` | 7.1.1 | MIT | 工作台根项目 | 是 | 否 |
| npm | `find-up` | 5.0.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `flat-cache` | 4.0.1 | MIT | 工作台根项目 | 是 | 否 |
| npm | `flatted` | 3.6.1 | ISC | 工作台根项目 | 是 | 否 |
| npm | `fontverter` | 2.0.0 | BSD-3-Clause | Swiss 卡片 Worker | 否 | 否 |
| npm | `fraction.js` | 5.3.4 | MIT | 工作台根项目 | 是 | 否 |
| npm | `fsevents` | 2.3.2 | MIT | Swiss 卡片 Worker | 否 | 是 |
| npm | `fsevents` | 2.3.3 | MIT | 工作台根项目 | 是 | 是 |
| npm | `function-bind` | 1.1.2 | MIT | 工作台根项目 | 是 | 否 |
| npm | `gensync` | 1.0.0-beta.2 | MIT | 工作台根项目 | 是 | 否 |
| npm | `get-nonce` | 1.0.1 | MIT | 工作台根项目 | 否 | 否 |
| npm | `glob-parent` | 5.1.2 | ISC | 工作台根项目 | 是 | 否 |
| npm | `glob-parent` | 6.0.2 | ISC | 工作台根项目 | 是 | 否 |
| npm | `globals` | 14.0.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `globals` | 16.5.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `harfbuzzjs` | 1.6.4 | MIT | Swiss 卡片 Worker | 否 | 否 |
| npm | `has-flag` | 4.0.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `hasown` | 2.0.4 | MIT | 工作台根项目 | 是 | 否 |
| npm | `hermes-estree` | 0.25.1 | MIT | 工作台根项目 | 是 | 否 |
| npm | `hermes-parser` | 0.25.1 | MIT | 工作台根项目 | 是 | 否 |
| npm | `ieee754` | 1.2.1 | BSD-3-Clause | 工作台根项目 | 否 | 否 |
| npm | `ignore` | 5.3.2 | MIT | 工作台根项目 | 是 | 否 |
| npm | `ignore` | 7.0.18 | MIT | 工作台根项目 | 是 | 否 |
| npm | `import-fresh` | 3.3.1 | MIT | 工作台根项目 | 是 | 否 |
| npm | `imurmurhash` | 0.1.4 | MIT | 工作台根项目 | 是 | 否 |
| npm | `input-otp` | 1.4.2 | MIT | 工作台根项目 | 否 | 否 |
| npm | `internmap` | 2.0.3 | ISC | 工作台根项目 | 否 | 否 |
| npm | `is-binary-path` | 2.1.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `is-core-module` | 2.16.1 | MIT | 工作台根项目 | 是 | 否 |
| npm | `is-extglob` | 2.1.1 | MIT | 工作台根项目 | 是 | 否 |
| npm | `is-glob` | 4.0.3 | MIT | 工作台根项目 | 是 | 否 |
| npm | `is-number` | 7.0.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `is-stream` | 4.0.1 | MIT | 工作台根项目 | 否 | 否 |
| npm | `isexe` | 2.0.0 | ISC | 工作台根项目 | 是 | 否 |
| npm | `jiti` | 1.21.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `js-tokens` | 4.0.0 | MIT | 工作台根项目 | 否 | 否 |
| npm | `js-yaml` | 4.3.3 | MIT | 工作台根项目 | 是 | 否 |
| npm | `jsesc` | 3.1.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `json-buffer` | 3.0.1 | MIT | 工作台根项目 | 是 | 否 |
| npm | `json-schema-traverse` | 0.4.1 | MIT | 工作台根项目 | 是 | 否 |
| npm | `json-stable-stringify-without-jsonify` | 1.0.1 | MIT | 工作台根项目 | 是 | 否 |
| npm | `json5` | 2.2.3 | MIT | 工作台根项目 | 是 | 否 |
| npm | `keyv` | 4.5.4 | MIT | 工作台根项目 | 是 | 否 |
| npm | `kimi-plugin-inspect-react` | 1.0.3 | ISC | 工作台根项目 | 是 | 否 |
| npm | `levn` | 0.4.1 | MIT | 工作台根项目 | 是 | 否 |
| npm | `lilconfig` | 3.1.3 | MIT | 工作台根项目 | 是 | 否 |
| npm | `lines-and-columns` | 1.2.4 | MIT | 工作台根项目 | 是 | 否 |
| npm | `locate-path` | 6.0.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `lodash.debounce` | 4.0.8 | MIT | 工作台根项目 | 是 | 否 |
| npm | `lodash.merge` | 4.6.2 | MIT | 工作台根项目 | 是 | 否 |
| npm | `lodash` | 4.18.1 | MIT | 工作台根项目 | 否 | 否 |
| npm | `loose-envify` | 1.4.0 | MIT | 工作台根项目 | 否 | 否 |
| npm | `lru-cache` | 5.1.1 | ISC | 工作台根项目 | 是 | 否 |
| npm | `lucide-react` | 0.562.0 | ISC | 工作台根项目 | 否 | 否 |
| npm | `magic-string` | 0.30.21 | MIT | 工作台根项目 | 是 | 否 |
| npm | `merge2` | 1.4.1 | MIT | 工作台根项目 | 是 | 否 |
| npm | `micromatch` | 4.0.8 | MIT | 工作台根项目 | 是 | 否 |
| npm | `minimatch` | 11.0.22 | BlueOak-1.0.0 | 工作台根项目 | 否 | 否 |
| npm | `minimatch` | 3.1.5 | ISC | 工作台根项目 | 是 | 否 |
| npm | `ms` | 2.1.3 | MIT | 工作台根项目 | 是 | 否 |
| npm | `mz` | 2.7.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `nanoid` | 3.3.20 | MIT | 工作台根项目 | 是 | 否 |
| npm | `natural-compare` | 1.4.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `next-themes` | 0.4.6 | MIT | 工作台根项目 | 否 | 否 |
| npm | `node-releases` | 2.0.63 | MIT | 工作台根项目 | 是 | 否 |
| npm | `normalize-path` | 3.0.0 | MIT | 工作台根项目 | 否 | 否 |
| npm | `object-assign` | 4.1.1 | MIT | 工作台根项目 | 否 | 否 |
| npm | `object-hash` | 3.0.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `optionator` | 0.9.4 | MIT | 工作台根项目 | 是 | 否 |
| npm | `p-limit` | 3.1.0 | MIT | Swiss 卡片 Worker、工作台根项目 | 否 | 否 |
| npm | `p-locate` | 5.0.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `pako` | 1.0.11 | (MIT AND Zlib) | Swiss 卡片 Worker | 否 | 否 |
| npm | `parent-module` | 1.0.1 | MIT | 工作台根项目 | 是 | 否 |
| npm | `path-exists` | 4.0.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `path-key` | 3.1.1 | MIT | 工作台根项目 | 是 | 否 |
| npm | `path-parse` | 1.0.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `picocolors` | 1.1.1 | ISC | 工作台根项目 | 是 | 否 |
| npm | `picomatch` | 2.3.2 | MIT | 工作台根项目 | 是 | 否 |
| npm | `picomatch` | 4.0.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `pify` | 2.3.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `pirates` | 4.0.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `playwright-core` | 1.60.0 | Apache-2.0 | Swiss 卡片 Worker | 否 | 否 |
| npm | `playwright` | 1.60.0 | Apache-2.0 | Swiss 卡片 Worker | 否 | 否 |
| npm | `postcss-import` | 15.1.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `postcss-js` | 4.1.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `postcss-load-config` | 6.0.1 | MIT | 工作台根项目 | 是 | 否 |
| npm | `postcss-nested` | 6.2.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `postcss-selector-parser` | 6.1.6 | MIT | 工作台根项目 | 是 | 否 |
| npm | `postcss-value-parser` | 4.2.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `postcss` | 8.5.35 | MIT | 工作台根项目 | 是 | 否 |
| npm | `prelude-ls` | 1.2.1 | MIT | 工作台根项目 | 是 | 否 |
| npm | `process` | 0.11.10 | MIT | 工作台根项目 | 否 | 否 |
| npm | `prop-types` | 15.8.1 | MIT | 工作台根项目 | 否 | 否 |
| npm | `punycode` | 2.3.1 | MIT | 工作台根项目 | 是 | 否 |
| npm | `queue-microtask` | 1.2.3 | MIT | 工作台根项目 | 是 | 否 |
| npm | `react-day-picker` | 9.13.0 | MIT | 工作台根项目 | 否 | 否 |
| npm | `react-dom` | 19.2.3 | MIT | 工作台根项目 | 否 | 否 |
| npm | `react-hook-form` | 7.70.0 | MIT | 工作台根项目 | 否 | 否 |
| npm | `react-is` | 16.13.1 | MIT | 工作台根项目 | 否 | 否 |
| npm | `react-is` | 18.3.1 | MIT | 工作台根项目 | 否 | 否 |
| npm | `react-refresh` | 0.18.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `react-remove-scroll-bar` | 2.3.8 | MIT | 工作台根项目 | 否 | 否 |
| npm | `react-remove-scroll` | 2.7.2 | MIT | 工作台根项目 | 否 | 否 |
| npm | `react-resizable-panels` | 4.2.2 | MIT | 工作台根项目 | 否 | 否 |
| npm | `react-router` | 7.18.5 | MIT | 工作台根项目 | 否 | 否 |
| npm | `react-smooth` | 4.0.4 | MIT | 工作台根项目 | 否 | 否 |
| npm | `react-style-singleton` | 2.2.3 | MIT | 工作台根项目 | 否 | 否 |
| npm | `react-transition-group` | 4.4.5 | BSD-3-Clause | 工作台根项目 | 否 | 否 |
| npm | `react` | 19.2.3 | MIT | 工作台根项目 | 否 | 否 |
| npm | `read-cache` | 1.0.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `readable-stream` | 4.8.0 | MIT | 工作台根项目 | 否 | 否 |
| npm | `readdir-glob` | 4.0.0 | Apache-2.0 | 工作台根项目 | 否 | 否 |
| npm | `readdirp` | 3.6.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `recharts-scale` | 0.4.5 | MIT | 工作台根项目 | 否 | 否 |
| npm | `recharts` | 2.15.4 | MIT | 工作台根项目 | 否 | 否 |
| npm | `regenerate-unicode-properties` | 10.3.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `regenerate` | 1.5.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `regexpu-core` | 6.5.3 | MIT | 工作台根项目 | 是 | 否 |
| npm | `regjsgen` | 0.8.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `regjsparser` | 0.13.4 | BSD-2-Clause | 工作台根项目 | 是 | 否 |
| npm | `resolve-from` | 4.0.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `resolve` | 1.22.11 | MIT | 工作台根项目 | 是 | 否 |
| npm | `reusify` | 1.1.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `rollup` | 4.71.1 | MIT | 工作台根项目 | 是 | 否 |
| npm | `run-parallel` | 1.2.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `safe-buffer` | 5.2.1 | MIT | 工作台根项目 | 否 | 否 |
| npm | `scheduler` | 0.27.0 | MIT | 工作台根项目 | 否 | 否 |
| npm | `semver` | 6.3.2 | ISC | 工作台根项目 | 是 | 否 |
| npm | `semver` | 7.8.6 | ISC | 工作台根项目 | 是 | 否 |
| npm | `set-cookie-parser` | 2.7.3 | MIT | 工作台根项目 | 否 | 否 |
| npm | `shebang-command` | 2.0.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `shebang-regex` | 3.0.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `sonner` | 2.0.7 | MIT | 工作台根项目 | 否 | 否 |
| npm | `source-map-js` | 1.3.0 | BSD-3-Clause | 工作台根项目 | 是 | 否 |
| npm | `streamx` | 2.28.1 | MIT | 工作台根项目 | 否 | 否 |
| npm | `string_decoder` | 1.4.0 | MIT | 工作台根项目 | 否 | 否 |
| npm | `strip-json-comments` | 3.1.1 | MIT | 工作台根项目 | 是 | 否 |
| npm | `subset-font` | 2.9.0 | BSD-3-Clause | Swiss 卡片 Worker | 否 | 否 |
| npm | `sucrase` | 3.35.1 | MIT | 工作台根项目 | 是 | 否 |
| npm | `supports-color` | 7.2.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `supports-preserve-symlinks-flag` | 1.0.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `tailwind-merge` | 3.4.0 | MIT | 工作台根项目 | 否 | 否 |
| npm | `tailwindcss-animate` | 1.0.7 | MIT | 工作台根项目 | 是 | 否 |
| npm | `tailwindcss` | 3.4.19 | MIT | 工作台根项目 | 是 | 否 |
| npm | `tar-stream` | 3.3.0 | MIT | 工作台根项目 | 否 | 否 |
| npm | `teex` | 1.0.1 | MIT | 工作台根项目 | 否 | 否 |
| npm | `text-decoder` | 1.2.7 | Apache-2.0 | 工作台根项目 | 否 | 否 |
| npm | `thenify-all` | 1.6.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `thenify` | 3.3.1 | MIT | 工作台根项目 | 是 | 否 |
| npm | `tiny-invariant` | 1.3.3 | MIT | 工作台根项目 | 否 | 否 |
| npm | `tinyglobby` | 0.2.15 | MIT | 工作台根项目 | 是 | 否 |
| npm | `to-regex-range` | 5.0.1 | MIT | 工作台根项目 | 是 | 否 |
| npm | `ts-api-utils` | 2.5.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `ts-interface-checker` | 0.1.13 | Apache-2.0 | 工作台根项目 | 是 | 否 |
| npm | `tslib` | 2.8.1 | 0BSD | 工作台根项目 | 否 | 否 |
| npm | `tw-animate-css` | 1.4.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `type-check` | 0.4.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `typescript-eslint` | 8.77.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `typescript` | 5.9.3 | Apache-2.0 | 工作台根项目 | 是 | 否 |
| npm | `undici-types` | 7.16.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `undici` | 7.30.5 | MIT | 工作台根项目 | 否 | 否 |
| npm | `unicode-canonical-property-names-ecmascript` | 2.0.1 | MIT | 工作台根项目 | 是 | 否 |
| npm | `unicode-match-property-ecmascript` | 2.0.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `unicode-match-property-value-ecmascript` | 2.2.1 | MIT | 工作台根项目 | 是 | 否 |
| npm | `unicode-property-aliases-ecmascript` | 2.2.0 | MIT | 工作台根项目 | 是 | 否 |
| npm | `update-browserslist-db` | 1.3.4 | MIT | 工作台根项目 | 是 | 否 |
| npm | `uri-js` | 4.4.1 | BSD-2-Clause | 工作台根项目 | 是 | 否 |
| npm | `use-callback-ref` | 1.3.3 | MIT | 工作台根项目 | 否 | 否 |
| npm | `use-sidecar` | 1.1.3 | MIT | 工作台根项目 | 否 | 否 |
| npm | `use-sync-external-store` | 1.6.0 | MIT | 工作台根项目 | 否 | 否 |
| npm | `util-deprecate` | 1.0.2 | MIT | 工作台根项目 | 是 | 否 |
| npm | `vaul` | 1.1.2 | MIT | 工作台根项目 | 否 | 否 |
| npm | `victory-vendor` | 36.9.2 | MIT AND ISC | 工作台根项目 | 否 | 否 |
| npm | `vite` | 7.3.8 | MIT | 工作台根项目 | 是 | 否 |
| npm | `wawoff2` | 2.0.1 | MIT | Swiss 卡片 Worker | 否 | 否 |
| npm | `which` | 2.0.2 | ISC | 工作台根项目 | 是 | 否 |
| npm | `woff2sfnt-sfnt2woff` | 1.0.0 | MIT | Swiss 卡片 Worker | 否 | 否 |
| npm | `word-wrap` | 1.2.5 | MIT | 工作台根项目 | 是 | 否 |
| npm | `write-excel-file` | 4.1.23 | MIT | 工作台根项目 | 否 | 否 |
| npm | `yallist` | 3.1.1 | ISC | 工作台根项目 | 是 | 否 |
| npm | `yocto-queue` | 0.1.0 | MIT | Swiss 卡片 Worker、工作台根项目 | 否 | 否 |
| npm | `zip-stream` | 7.0.5 | MIT | 工作台根项目 | 否 | 否 |
| npm | `zod-validation-error` | 4.0.2 | MIT | 工作台根项目 | 是 | 否 |
| npm | `zod` | 4.6.7 | MIT | 工作台根项目 | 否 | 否 |
| PyPI | `certifi` | 2026.11.20 | MPL-2.0 | Python Worker 锁文件 | 否 | 否 |
| PyPI | `charset-normalizer` | 3.5.3 | MIT | Python Worker 锁文件 | 否 | 否 |
| PyPI | `contourpy` | 1.4.0 | BSD-3-Clause | Python Worker 锁文件 | 否 | 否 |
| PyPI | `cycler` | 0.12.1 | BSD-3-Clause | Python Worker 锁文件 | 否 | 否 |
| PyPI | `fonttools` | 4.69.1 | MIT | Python Worker 锁文件 | 否 | 否 |
| PyPI | `idna` | 3.22 | BSD-3-Clause | Python Worker 锁文件 | 否 | 否 |
| PyPI | `kiwisolver` | 1.5.1 | BSD-3-Clause | Python Worker 锁文件 | 否 | 否 |
| PyPI | `matplotlib` | 3.11.2 | LicenseRef-Matplotlib | Python Worker 锁文件 | 否 | 否 |
| PyPI | `numpy` | 2.5.5 | BSD-3-Clause AND 0BSD AND MIT AND Zlib AND CC0-1.0 | Python Worker 锁文件 | 否 | 否 |
| PyPI | `opencv-python` | 5.1.0.95 | Apache-2.0 | Python Worker 锁文件 | 否 | 否 |
| PyPI | `packaging` | 26.4 | Apache-2.0 OR BSD-2-Clause | Python Worker 锁文件 | 否 | 否 |
| PyPI | `pillow` | 13.0.0 | MIT-CMU | Python Worker 锁文件 | 否 | 否 |
| PyPI | `pymupdf` | 1.28.2 | AGPL-3.0-only OR LicenseRef-Artifex-Commercial | Python Worker 锁文件 | 否 | 否 |
| PyPI | `pyparsing` | 3.3.4 | MIT | Python Worker 锁文件 | 否 | 否 |
| PyPI | `pyradiance` | 1.3.1 | LicenseRef-Radiance-2.0 | Python Worker 锁文件 | 否 | 否 |
| PyPI | `python-dateutil` | 4.0.0 | Apache-2.0 AND BSD-3-Clause | Python Worker 锁文件 | 否 | 否 |
| PyPI | `requests` | 2.34.2 | Apache-2.0 | Python Worker 锁文件 | 否 | 否 |
| PyPI | `rhino3dm` | 9.2.0 | MIT | Python Worker 锁文件 | 否 | 否 |
| PyPI | `scipy` | 1.18.1 | BSD-3-Clause | Python Worker 锁文件 | 否 | 否 |
| PyPI | `shapely` | 2.2.0 | BSD-3-Clause | Python Worker 锁文件 | 否 | 否 |
| PyPI | `tzdata` | 2026.6 | Apache-2.0 | Python Worker 锁文件 | 否 | 否 |
| PyPI | `urllib3` | 2.8.1 | MIT | Python Worker 锁文件 | 否 | 否 |

## 特殊许可说明

- `LicenseRef-Matplotlib`：Matplotlib 自有许可协议，安装包中的 `LICENSE` 包含完整正文及 bundled 组件说明。
- `LicenseRef-Radiance-2.0`：PyRadiance 随包提供的 Radiance Software License 2.0。
- `AGPL-3.0-only OR LicenseRef-Artifex-Commercial`：PyMuPDF 元数据声明的 GNU AGPL 3.0 或 Artifex 商业许可双路径。
- `LicenseRef-Guizang-AGPL-3.0`：Swiss 上游根目录 LICENSE／README 标注 AGPL-3.0；上游 package.json 仍写 ISC，冲突与处理边界见 THIRD_PARTY_NOTICES.md。
- NumPy、OpenCV、SciPy、Matplotlib 等二进制 wheel 可能包含其他 bundled 组件；发布二进制环境时还需保留各 wheel 内的全部许可正文。
- Playwright、Playwright Core 与 fsevents 的许可证由上游包或许可证文件补充核对；对应锁文件条目本身可能未写 `license` 字段。

