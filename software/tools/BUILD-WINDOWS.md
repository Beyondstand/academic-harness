# 构建 Windows 单文件版

准备完整的 64 位 Windows CPython 安装、.NET Framework C# 编译器，以及与该 Python 安装对应的依赖。构建命令读取已经安装的运行时和第三方库，构建时不访问网络。

```powershell
python -m pip install pypdf python-docx lxml typing-extensions Pillow
python tools/windows_build.py --build-dir build --output build/AcademicHarness.exe
```

双击生成的应用会启动本地 HTTP 服务并打开默认浏览器。0.3 版的项目和附件仅在内存中处理，不创建项目目录。刷新或重新打开首页会开始新会话，清空前一次内容；请先手动导出需要的结果。

应用在 `%LOCALAPPDATA%\AcademicHarness\runtime` 缓存程序运行库，可以通过 `HARNESS_HOME` 修改其上级目录。缓存不包含用户输入。`--no-browser` 和 `--port` 可用于测试，旧参数 `--data-dir` 仅兼容解析，不再读写项目目录。指定命令行参数会启动独立实例。

```powershell
$env:HARNESS_HOME = Join-Path (Get-Location) 'build/smoke-home'
$stdout = Join-Path (Get-Location) 'build/smoke.stdout'
$stderr = Join-Path (Get-Location) 'build/smoke.stderr'
Start-Process -FilePath 'build/AcademicHarness.exe' -ArgumentList @('--no-browser','--port','0') -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
```

添加 `--probe` 可以生成只检查打包运行时及其依赖的可执行文件。它在项目目录中写入一个重开的 Word 文件、一个 PNG 和记录实际 Python 路径的 JSON，成功后自行退出。

生成正式程序后，可运行以下诊断工具完成内置算例并核查 Word 和 CSV 文件。诊断导出文件由测试工具主动写到指定目录，应用自身不自动保存内容。

```powershell
python tools/smoke_windows.py build/AcademicHarness.exe --work-dir build
```

如果测试环境限制访问本机 TCP 端口，可加 `--offline`。该模式使用可执行文件解包后的实际 Python 和 HTTP 处理代码，在内存中提交测试请求。
