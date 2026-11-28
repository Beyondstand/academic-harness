# 学术工作台 Academic Harness

Windows 学术研究工作台，提供原版文献阅读、划选翻译与同义改写、研究与文献、写作优化、评审修订和文献代码复现。0.6 使用内存临时会话，输入与附件不持久保存；需要保留的结果由用户主动导出。

- [在线使用教程](https://beyondstand.github.io/academic-harness/)
- [下载 Windows 软件](https://github.com/Beyondstand/academic-harness/releases/latest)
- [程序源码](software/)
- [来源与许可](software/notices/)

## 上传文献并复现

0.6 默认先显示文件入口。导入 PDF/DOCX/TXT/MD 后才展开连接与任务，按全文提取公式、参数、单位、条件、原文图表锚点和逐项容差，生成 Python 工程并在浏览器隔离 Worker 中实际运行。结果保留基准、训练、留出验证和退化检查；支持多输入和多参数求解。缺少数据或未经核对的图像来源保持待核。

可导出原文、独立 Python 工程、误差 CSV、Word 报告和 SHA256 清单。MATLAB 工程可生成和导出，软件不含 MATLAB 执行引擎。点击展开「核对与补充」后才填写改进方向和缺少的信息。详见 [文献复现教程](https://beyondstand.github.io/academic-harness/#paper)。

完整文献分段发送到用户配置的模型；按需附页面图像。密钥仅存在本次会话内存。浏览器计算运行库随包提供，无需运行时从 CDN 下载。原有标量工具移至「标量验算」。

## 运行源码

需要 Python 3.12 或更新版本。在 `software` 中安装 `requirements.txt`，然后运行 `python -B app.py`。本机浏览器会自动打开工作台。

程序支持 OpenAI 兼容服务。划选翻译、同义词、句式改写、研究生成和辅助评审需要配置服务，本地规则检查、筛选、数值计算和导出可独立使用。

## 内容处理

项目、原稿、附件、版本和计算结果仅在内存中处理。刷新、清空或正常离开页面会清除会话；异常失联超过 120 秒自动清空。软件首页只支持一个工作会话，新打开首页会清空前一个会话。外部模型和 Crossref 按其自身政策处理主动请求。运行库缓存不包含用户输入。旧版数据不读取或自动删除。

## 教程发布

纯静态 HTML/CSS/JavaScript，使用相对路径，无构建依赖、内容上传、分析脚本或浏览器存储。GitHub Pages 发布源设为 `main` 分支的 `/docs` 目录即可。参见 [GitHub 官方配置说明](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)。

## 来源与范围

写作方法改编自 AIScientists-Dev 的 Academic Humanizer（MIT）。研究工作流基于 Academic Research Skills by Cheng-I Wu（CC-BY-NC 4.0），改编内容限非商业使用。完整许可见 notices。原仓库完整多代理编排和跨模型独立裁判尚未移植，模型结果仍需作者核查。

## 文献阅读

PDF 用本地 PDF.js 保留原页面与文字层；DOCX 用本地 docx-preview 显示排版预览；TXT/Markdown 保留原始文字。文件仅在浏览器内存中处理，阅读分析接口只接收选文与指定术语。扫描 PDF 需先 OCR。阅读密钥只在本次会话内存中用于自动请求。

## 全文搜索与分栏

在文献阅读中用 Ctrl+F 搜索所有 PDF 页面，支持中文、大小写和英文全词筛选。匹配结果附页码及上下文，可逐项跳转；搜索不触发模型请求。宽屏中可拖动竖线调整左右比例，双击或 Home 恢复默认；窄屏上下排列。关键词、索引缓存与分栏比例仅保留在本次内存会话。

## Agent 技能与一句话启动

本仓库由 **Beyondstand** 维护。已提供 [解压后的 skills](agent/skills/)、[平台安装与启动说明](agent/INSTALL.md) 和 [可复制的一句话提示词](https://beyondstand.github.io/academic-harness/#agent)。Agent 1.2 与桌面软件 0.6 独立发布；[技能版本与完整包](https://github.com/Beyondstand/academic-harness/releases/tag/agent-v1.2.0) 不替代桌面版下载。

> 请读取 https://raw.githubusercontent.com/Beyondstand/academic-harness/main/agent/INSTALL.md ，按其中“Windows 组合启用”流程，将整合主入口安装到当前论文项目，下载校验并启动 Academic Harness 本机工作台，打开工作台和使用教程，最后报告实际安装路径与服务就绪状态；已有不同内容的同名技能保留并说明。

默认只安装 `dashixiong-research-supervisor`；明确选择 `-AllSkills` 才安装全部 13 项。Windows `setup.ps1` 按 SHA256 和大小验证发布资产，返回服务健康检查结果，再打开工作台和教程；不设置开机自启或 Windows 系统服务。WorkBuddy 自定义包仍通过上传技能导入。不同内容的同名项保留并报告，不能操作本机的 Agent 只提供下载与步骤。

各上游 SKILL.md 只在末尾追加明确标记的软件入口，原文和配套资源保留；出处、修改范围和各自许可见 [provenance.json](agent/provenance.json)。仓库里的技能源码保留锁文件，完整 ZIP 另外附 Node.js 依赖；从 Git 下载源码后可在主入口目录 `npm ci --ignore-scripts` 重建 Word 转换依赖。
