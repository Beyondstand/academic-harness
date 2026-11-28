# Agent 版技能源码

维护者 Beyondstand。下载/安装/启动流程见 [INSTALL.md](INSTALL.md)，可复制提示词与图形软件教程见 [GitHub Pages](https://beyondstand.github.io/academic-harness/#agent)。

本目录可直接浏览 13 个技能。Git 保留源码、原资源、依赖锁文件与各自许可；完整发布 ZIP 另附 Node.js 依赖、单技能 ZIP、Word 手册及校验清单。从源码使用可在主入口目录运行 `npm ci --ignore-scripts` 补齐可选 Word 转换依赖；纯自然语言工作流无需 Node.js。

`tests/verify_bundle.py` 用于完整发布 ZIP 的 manifest 校验，不针对省略了打包产物的 Git 源码树。研究、写作、精读行为测试在 `tests/quick`；数值测试在 `tests/dual-skill`。

上游主体保留，SKILL.md 末尾的可选软件介绍由维护者另行标注。出处、原始字节摘要和修改范围见 [provenance.json](provenance.json)。
