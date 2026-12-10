# 流程梳理智能体 · Process Mapping Agent

[简体中文](#中文) · [English](#english)

## 中文

流程梳理智能体是 DeepSeek Harness（DSH）的工作区插件。你可以在左侧打字或口述一个流程，右侧会生成流程图。继续对话可以添加步骤、修改条件分支，或把复杂节点单独展开为子流程。每一层都有自己的对话记录和布局。

<a id="workspace-preview"></a>

![社区图书馆借阅示例：左侧对话，右侧流程图。A fictional library lending conversation and its flowchart.](docs/preview.png)

### 下载与安装

| 平台 | 0.5.0 安装包 | 解压后运行 |
| --- | --- | --- |
| macOS（已在 Apple Silicon 上测试） | [下载 Mac 版][mac-package] | `安装流程梳理智能体.command` |
| Windows x64 | [下载 Windows 版][windows-package] | `安装或更新.cmd` |

1. 在电脑上安装并打开一次 DeepSeek Harness，然后完全退出。macOS 可按 **⌘Q**，Windows 可从托盘或应用菜单退出。
2. 完整解压对应的 ZIP，双击表中列出的安装脚本。
3. 重新打开 DSH，从左侧进入 **流程梳理智能体**。

也可以在 DSH 的 **插件 → 添加插件 → 安装第三方插件** 中选择 ZIP 内的本地 `.tgz`。采用此方式时，请将 `.tgz` 放在长期保留的目录。[版本说明与 SHA-256 校验清单][release]

### 快速上手

1. **新建会话**，输入「读者申请借书。管理员核对馆藏，有可借册就办理借阅，然后到服务台取书。」
2. 继续输入「如果本馆库存不足，就申请跨馆调拨。图书到馆后回到办理借阅。」右侧同一张图会更新。
3. 点节点旁的 **ⓘ** 添加说明。选中节点可建立或进入子流程，顶部路径可返回上一级。打开 **调整布局** 后拖动节点，松手时连线会重新布置。
4. 点右上角 **导出**，把当前层的完整图保存为透明 PNG、白底 JPG 或单页矢量 PDF。也可以在同一窗口下载会话 Markdown 或诊断 JSON。

### 数据与模型

在 **模型与思考深度** 中选择 DSH 已配置的模型及其支持的档位。发送描述时，DSH 会把当前层相关的业务内容交给所选模型处理。使用口述前，先在 DSH 中启用并准备 **语音输入**，再授予麦克风权限。

已发送的会话、图、节点说明及布局保存在 DSH 数据目录内的 `plugin-data/scene-flow-agent/state.sqlite`。默认根目录为用户主目录下的 `.dsh`，也可通过 `DSH_HOME` 指定。图片和 PDF 在本机生成。

### 从源码构建和测试

使用 Node.js 24、npm 和 Python 3，在仓库根目录运行以下命令。

```sh
node agent-plugin/scripts/build-client.mjs
node --test tests/*.test.mjs
```

公开测试集包含 86 项用例。运行其中 4 项浏览器交互测试时，将 `FLOW_UI_BROWSER_DEPS` 设为安装了 React、React DOM 和 esbuild 的项目目录，将 `FLOW_UI_PLAYWRIGHT` 设为该目录可解析的 `playwright` 模块名或模块的绝对路径，并将 `FLOW_UI_BROWSER` 指向 Chromium 可执行文件。未配置时，这 4 项会显示为跳过。

| 要构建的安装包 | 在仓库根目录运行 | 输出目录 |
| --- | --- | --- |
| Mac（在 macOS 上构建） | `sh scripts/package-agent-mac.sh` | `release/0.5.0/` |
| Windows x64 | `python3 scripts/package-agent-windows.py`，Windows 上也可使用 `py -3 scripts/package-agent-windows.py` | `release/0.5.0/windows/` |

界面和流程图代码在 `agent-plugin/client`，模型调用、存档及 Mac PDF 渲染在 `agent-plugin/server`。`windows` 目录包含 Windows 安装器、PDF 渲染组件和随包中文字体。

### 测试范围

0.5.0 已在 Apple Silicon Mac 的 DSH 0.2.2-rc.5 桌面端完成三种格式的导出验证。Windows 测试通过 macOS 上的 Wine 运行官方 Windows x64 DSH 0.2.2-rc.5，由 Chromium 连接其服务，验证了安装、重复安装、会话恢复和文件导出。Windows 真机的桌面保存窗口及麦克风录音仍待验证。

### 许可证

原创代码采用 Apache License 2.0。FlowChart 的布局与 SVG 渲染代码保留上游 MIT 许可。Windows PDF 库和 Noto Sans CJK SC 字体沿用各自的许可证。[项目许可证][license] · [项目署名][notice] · [FlowChart 许可][flowchart-license] · [Windows 第三方许可][windows-notices]

## English

Process Mapping Agent is a workspace plugin for DeepSeek Harness (DSH). Describe a process by typing or dictating on the left and watch its flowchart take shape on the right. Continue the conversation to add a step, change a decision branch, or expand a node into a subprocess. Each level keeps its own conversation and layout. [View the library lending example](#workspace-preview).

### Download and install

| Platform | Version 0.5.0 | Run after extracting the ZIP |
| --- | --- | --- |
| macOS (tested on Apple Silicon) | [Download for Mac][mac-package] | `安装流程梳理智能体.command` |
| Windows x64 | [Download for Windows][windows-package] | `安装或更新.cmd` |

1. Install DeepSeek Harness, open it once, then quit it completely. Use **⌘Q** on macOS or quit from the application menu or system tray on Windows.
2. Extract the entire ZIP and double-click the installer listed above.
3. Reopen DSH and select **流程梳理智能体** (Process Mapping Agent) in the sidebar.

You can also use the DSH plugin manager. Open **插件 → 添加插件 → 安装第三方插件** (Plugins → Add Plugin → Install Third-Party Plugin), then select the local `.tgz` from the extracted ZIP. Keep the `.tgz` in a permanent directory if you install it this way. [Release notes and SHA-256 checksums][release].

### Quick start

1. Select **新建会话** (New Conversation) and enter “A reader requests a book. The librarian checks the catalog. If a copy is available, check it out and have the reader collect it at the desk.”
2. Add “If no copy is available locally, request a transfer from another branch. Once the book arrives, return to checkout.” The current diagram updates in place.
3. Click **ⓘ** beside a node to add a note. Select the node to create or open a subprocess. Use the path above the diagram to return to its parent. To reposition a node, turn on **调整布局** (Adjust Layout) and drag it. The connectors reroute when you release it.
4. Select **导出** (Export) to save the entire current diagram as a transparent PNG, a white-background JPG, or a single-page vector PDF. The same dialog offers a Markdown conversation log and a JSON diagnostics file.

### Data and model settings

Under **模型与思考深度** (Model and Reasoning Effort), choose a model already configured in DSH and one of the effort levels it supports. When you send a description, DSH passes the relevant content from the current level to that model. To dictate, first enable and prepare **语音输入** (Voice Input) in DSH and grant microphone access.

Sent conversations, diagrams, node notes and layouts are stored in `plugin-data/scene-flow-agent/state.sqlite` under the DSH data directory. Its default location is `.dsh` in the user's home directory. You can set a different root with `DSH_HOME`. Images and PDFs are generated locally.

### Build and test

Use Node.js 24, npm and Python 3. From the repository root, build the client bundle and run the tests.

```sh
node agent-plugin/scripts/build-client.mjs
node --test tests/*.test.mjs
```

The public suite contains 86 tests. To run the four browser interaction tests, set `FLOW_UI_BROWSER_DEPS` to a project directory with React, React DOM and esbuild installed. Set `FLOW_UI_PLAYWRIGHT` to `playwright` if it resolves from that directory, or to the absolute path of the Playwright module. Set `FLOW_UI_BROWSER` to the Chromium executable. The test runner skips those four tests when the variables are unset.

| Package | Command from the repository root | Output directory |
| --- | --- | --- |
| Mac (build on macOS) | `sh scripts/package-agent-mac.sh` | `release/0.5.0/` |
| Windows x64 | `python3 scripts/package-agent-windows.py`, or `py -3 scripts/package-agent-windows.py` on Windows | `release/0.5.0/windows/` |

`agent-plugin/client` contains the workspace UI and diagram renderer. `agent-plugin/server` contains model calls, session storage and the Mac PDF renderer. The `windows` directory contains the Windows installer, PDF renderer and bundled Chinese font.

### Test coverage

All three export formats were verified in the DSH 0.2.2-rc.5 desktop application on an Apple Silicon Mac. Windows checks ran the official Windows x64 DSH 0.2.2-rc.5 runtime under Wine on macOS, with Chromium connected to the service. They covered installation, reinstallation, session recovery and file export. The native save dialog and microphone recording on a physical Windows machine still need verification.

### License

The original project code is distributed under the Apache License 2.0. The FlowChart layout and SVG rendering code retains its upstream MIT license. The Windows PDF libraries and bundled Noto Sans CJK SC font retain their respective licenses. [Project license][license] · [Attribution][notice] · [FlowChart license][flowchart-license] · [Windows third-party notices][windows-notices].

[mac-package]: https://github.com/chenyuecode/dsh-flow-agent/releases/download/v0.5.0/dsh-flow-agent-mac-0.5.0.zip
[windows-package]: https://github.com/chenyuecode/dsh-flow-agent/releases/download/v0.5.0/dsh-flow-agent-windows-x64-0.5.0.zip
[release]: https://github.com/chenyuecode/dsh-flow-agent/releases/tag/v0.5.0
[license]: LICENSE
[notice]: NOTICE
[flowchart-license]: agent-plugin/vendor/LICENSE
[windows-notices]: windows/pdf-runtime/THIRD-PARTY-NOTICES.txt
