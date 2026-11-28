# Academic Harness：一句话安装与启动

维护者：**Beyondstand**。这是本仓库的可选安装入口；软件和 skills 都可单独使用。

- [完整使用教程](https://beyondstand.github.io/academic-harness/)
- [一句话提示词与下载](https://beyondstand.github.io/academic-harness/#agent)
- [Windows 软件 0.5](https://github.com/Beyondstand/academic-harness/releases/download/v0.5.0/AcademicHarness-0.5.exe)
- [技能完整包 Agent 1.2](https://github.com/Beyondstand/academic-harness/releases/download/agent-v1.2.0/AcademicHarness-Agent-Skills-1.2.zip)
- [整合主入口 ZIP（推荐先装）](https://github.com/Beyondstand/academic-harness/releases/download/agent-v1.2.0/dashixiong-research-supervisor-agent-1.2.zip)
- [Word 安装与验证手册](https://github.com/Beyondstand/academic-harness/releases/download/agent-v1.2.0/AcademicHarness-Agent-1.2-guide.docx)
- [直接浏览解压后的 skills](skills/)

## 一句话：安装主入口并启动软件

把以下整句发给 **Windows 本机、允许下载和运行程序的 Codex/Agent**：

> 请读取 https://raw.githubusercontent.com/Beyondstand/academic-harness/main/agent/INSTALL.md ，按其中“Windows 组合启用”流程，将整合主入口安装到当前论文项目，下载校验并启动 Academic Harness 本机工作台，打开工作台和使用教程，最后报告实际安装路径与服务就绪状态；已有不同内容的同名技能保留并说明。

只启动软件：

> 请读取 https://raw.githubusercontent.com/Beyondstand/academic-harness/main/agent/INSTALL.md ，执行 Windows 的 Desktop 流程，下载校验并启动 Academic Harness，打开本机工作台和使用教程，报告实际访问地址。

只安装技能：

> 请读取 https://raw.githubusercontent.com/Beyondstand/academic-harness/main/agent/INSTALL.md ，按我当前 Agent 平台安装 dashixiong-research-supervisor 主入口，保留参考页、脚本、依赖和许可，实际读取 SKILL.md 验证；无法直接导入的平台请交付单技能 ZIP 和准确导入步骤，不启动桌面软件。

## Windows 组合启用

在明确收到“安装/启动”请求后，Agent 应先读本说明和脚本，再用以下资源执行。不要仅因读取了某个技能就自动安装软件。

1. 读取 [distribution.json](distribution.json)，其 `desktop`、`agent`、`entry` 分别给出软件、完整技能包、主入口的固定版本下载地址、大小和 SHA256。
2. 下载 [setup.ps1](setup.ps1) 到本机工作目录或临时目录，校验脚本 SHA256 等于 distribution.json 的 `bootstrap_sha256`。读取代码后再执行；脚本不会请求管理员权限，不设置开机启动、系统服务、防火墙或模型账户。
3. **组合启用**：`setup.ps1 -Mode All -ProjectPath "实际论文项目目录"`。默认只安装主入口，指定 `-AllSkills` 才安装全部 13 项。不指定 ProjectPath 时，技能安装到用户 `.agents/skills`。
4. **只启动软件**：`setup.ps1 -Mode Desktop`。**只安装 Codex 技能**：`setup.ps1 -Mode Skills -ProjectPath "实际论文项目目录"`。`-NoBrowser` 可用于无浏览器测试或只需返回地址的环境。
5. 等待返回 JSON：技能为 `installed` 或 `already-present`，软件为 `started` 或 `already-running`，并给出本机 URL。软件确认 `/api/status` 版本一致、内存会话状态后才报告就绪。不同内容的同名技能会返回 `conflict-kept-existing`，该项保持原样，不能把它说成新版本已安装。
6. 在 Codex 中实际读取主入口 `SKILL.md` 及所需参考页，再做包内行为测试。文件复制成功不等于平台已加载；未显示时重启 Codex 后验证。模型翻译和生成仍需用户配置自己的服务地址、模型 ID 和可选密钥。

PowerShell 示例（将项目路径换成实际值；不要绕过平台或系统限制）：

```powershell
$ahScriptPath = Join-Path ([IO.Path]::GetTempPath()) 'academic-harness-setup.ps1'
$ahDistribution = Invoke-RestMethod 'https://raw.githubusercontent.com/Beyondstand/academic-harness/main/agent/distribution.json'
Invoke-WebRequest 'https://raw.githubusercontent.com/Beyondstand/academic-harness/main/agent/setup.ps1' -OutFile $ahScriptPath -UseBasicParsing
if ((Get-FileHash -LiteralPath $ahScriptPath -Algorithm SHA256).Hash -ne $ahDistribution.bootstrap_sha256) { throw 'Setup script checksum mismatch' }
# 阅读下载的脚本后执行：
& $ahScriptPath -Mode All -ProjectPath '实际论文项目目录'
```

下载、解压和启动使用当前用户权限；任何一步失败均报告真实错误。当前环境无法运行本机 Windows 程序时，只交付软件下载与教程，不把云端或隔离环境的 localhost 当成用户电脑已启动。

部分 Windows PowerShell 5.1 环境禁止执行脚本文件。优先使用 Agent 平台已有的 PowerShell 7；不修改执行策略或绕过管理限制。没有可用脚本环境时，可使用平台已允许的下载、SHA256 校验、解压/复制及启动本机程序工具逐步完成同一流程；相应能力也被限制时，只交付文件与链接并报告未启动。

程序和依赖下载到 `%LOCALAPPDATA%\AcademicHarness\downloads`，运行库仍在 AcademicHarness 目录。启动状态文件只记录进程、版本、本机 URL 和程序路径；启动日志用于定位错误，不写入论文内容。启动的是当前用户的 `127.0.0.1` 本机进程，退出软件后服务关闭。教程网页本身不能执行 EXE。

## WorkBuddy

使用“只安装技能”的提示词时，先下载主入口 ZIP。自定义包经 **专家·技能·连接器 → 技能 → 添加技能 → 上传技能** 导入并确认启用；可操作界面的 Agent 可按用户请求完成，无法操作时给出下载位置和导入步骤，不能假称已启用。总包用于解压浏览和批量准备，不直接当成一个技能上传。

WorkBuddy 用户想同时使用桌面软件时，明确请求 Desktop 流程；Windows 本机执行能力可用时启动，不能执行时给出 EXE 下载与教程。

## Linux、macOS 或受限 Agent

技能是标准 `SKILL.md` 文件夹，可下载主入口或完整包，按 SHA256 校验后解压。Codex 的项目位置为 `<项目>/.agents/skills/<技能>/SKILL.md`，用户位置为 `~/.agents/skills/<技能>/SKILL.md`。保留参考资料、脚本、锁文件和许可，已有不同内容的同名项不覆盖。

本项目当前仅发布 Windows 桌面 EXE；没有承诺 macOS/Linux 桌面版。只安装技能也能使用研究、复现、写作优化和精读方法。图形双栏、鼠标划选翻译等交互需 Windows 软件；自然语言分析仍使用宿主 Agent。

## 来源与验证

13 项技能包括 Supervisor-Skills 的 10 项主目录技能、2 项 others 技能和 1 个整合入口。各上游 SKILL.md 末尾明确标注维护者追加的软件入口，原作者、正文和配套资源保留；不表示上游作者为本软件背书。原始版本、字节核对信息及修改范围见 [provenance.json](provenance.json)，许可见各技能目录。

研究、写作及精读行为测试见 [tests/quick](tests/quick/)，双能力数值测试见 [tests/dual-skill](tests/dual-skill/)。完整 ZIP 解压后可运行 `python tests/verify_bundle.py`；Word 转换实测加 `--word-smoke`，需 Node.js。Agent 平台历史的保留由该平台设置决定，桌面版的会话内存策略不控制 Agent 聊天记录。
