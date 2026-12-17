[![丘山 · 流程梳理智能体 — 冰川双峰，点击下载最新正式版 / Process Mapping Agent — Download the latest release](docs/glacier-banner.png)](https://github.com/chenyuecode/dsh-flow-agent/releases/latest)

# 流程梳理智能体 · Process Mapping Agent

[简体中文](#中文) · [English](#english)

## 中文

**0.6.0 新增脑图。** 在 DeepSeek Harness（DSH）中，打字或口述想法，左边对话，右边看图。要梳理一个话题，选择 **新建脑图**。要说清步骤、条件和退回路径，选择 **新建流程图**。

<a id="workspace-preview"></a>

![周末读书会脑图示例，选中活动流程后可以继续补充。Fictional book club mind map with the agenda branch selected.](docs/preview.png)

单张脑图最多容纳 **500 个主题**，包括中心主题和已折叠的分支。框内箭头随画布缩放以及日常、投屏模式调整。支持七种配色和全屏编辑。[查看完整操作说明](agent-plugin/README.md)

### 下载与安装

| 平台 | 0.6.0 安装包 | 解压后运行 |
| --- | --- | --- |
| macOS（已在 Apple Silicon 上测试） | [下载 Mac 版][mac-package] | `安装流程梳理智能体.command` |
| Windows x64 | [下载 Windows 版][windows-package] | `安装或更新.cmd` |

1. 在电脑上安装并打开一次 DeepSeek Harness，然后完全退出。macOS 可按 **⌘Q**，Windows 可从托盘或应用菜单退出。
2. 完整解压对应的 ZIP，双击表中列出的安装脚本。
3. 重新打开 DSH，从左侧进入 **流程梳理智能体**。

也可以在 DSH 的 **插件 → 添加插件 → 安装第三方插件** 中选择 ZIP 内的本地 `.tgz`。采用此方式时，请将 `.tgz` 放在长期保留的目录。[版本说明与 SHA-256 校验清单][release]

### 快速上手

1. 点 **新建脑图**，试着说「周末读书会分为共读选题、读者招募、活动流程和现场准备。活动流程包括开场破冰、好书分享和自由讨论」。
2. 点图中的 **活动流程**，接着说「在这里加一个交换书签环节」。输入框上方会提示所选路径。点主题框内的小箭头可以收起分支，改错了可以按轮撤销。
3. 双击主题或节点改字，拖动调整位置。也可以直接添加子主题。手动修改会保留，之后仍能用对话补充。
4. 需要画流程时点 **新建流程图**。试试「读者申请借书，有库存就办理借阅，没库存先跨馆调拨，再办理借阅」。可从节点展开子流程，拖动连线两端改接步骤。
5. 点 **导出** 保存 PNG、JPG 或单页矢量 PDF。当前层流程图还可导出为独立的可编辑 draw.io 文件或含 Mermaid 代码块的 Markdown。外部修改不会回写到 DSH。

### 数据与模型

在 **模型设置** 中选择 DSH 已配置的模型及其支持的档位。发送描述时，DSH 会把当前层相关的业务内容交给所选模型处理。使用口述前，先在 DSH 中启用并准备 **语音输入**，再授予麦克风权限。

已发送的会话、图、节点说明及布局保存在 DSH 数据目录内的 `plugin-data/scene-flow-agent/state.sqlite`。默认根目录为用户主目录下的 `.dsh`，也可通过 `DSH_HOME` 指定。图片和 PDF 在本机生成。

### 从源码构建和测试

适用 DSH `^0.3.0-rc.1`。准备 Node.js `^24.22.3 || >=26.13.1`、npm 和 Python 3，在仓库根目录运行以下命令。

```sh
node agent-plugin/scripts/build-client.mjs
node --test --test-timeout=90000 tests/*.test.mjs
```

0.6.0 公开测试集有 189 项。运行浏览器交互测试时，将 `FLOW_UI_BROWSER_DEPS` 设为安装了 React、React DOM 和 esbuild 的项目目录，`FLOW_UI_PLAYWRIGHT` 设为可解析的 Playwright 模块名或绝对路径，`FLOW_UI_BROWSER` 指向 Chromium 可执行文件。未配置时相关测试会跳过。

| 要构建的安装包 | 在仓库根目录运行 | 输出目录 |
| --- | --- | --- |
| Mac（在 macOS 上构建） | `sh scripts/package-agent-mac.sh` | `release/0.6.0/` |
| Windows x64 | `python3 scripts/package-agent-windows.py`，Windows 上也可使用 `py -3 scripts/package-agent-windows.py` | `release/0.6.0/windows/` |

界面和流程图代码在 `agent-plugin/client`，模型调用、存档及 Mac PDF 渲染在 `agent-plugin/server`。`windows` 目录包含 Windows 安装器、PDF 渲染组件和随包中文字体。

### 测试范围

在 Apple Silicon Mac 上，使用 DSH 0.3.0-rc.2 的隔离环境验证了从 0.5.0 升级、重复安装和脑图界面。Windows x64 通过 Wine、Windows Node.js 与 DSH 命令行测试，覆盖升级、重复安装、存档恢复及 PDF 生成。Windows 真机桌面和麦克风录音尚未验证。

### 许可证

原创代码采用 Apache License 2.0。FlowChart 的布局与 SVG 渲染代码保留上游 MIT 许可。Windows PDF 库和 Noto Sans CJK SC 字体沿用各自的许可证。[项目许可证][license] · [项目署名][notice] · [FlowChart 许可][flowchart-license] · [Markmap 及依赖许可](agent-plugin/vendor/MARKMAP-LICENSES.txt) · [Windows 第三方许可][windows-notices]

## English

**Version 0.6.0 adds mind maps.** Describe an idea by voice or text in DeepSeek Harness (DSH). The diagram updates alongside the conversation. Choose **新建脑图** to explore a topic or **新建流程图** to map steps and decisions. [See the book club example](#workspace-preview).

A mind map can hold **500 topics**, including the center and collapsed branches. Fold controls sit inside topics and scale with zoom and presentation mode. Choose from seven color themes or edit in full screen.

### Download and install

| Platform | Version 0.6.0 | Run after extracting the ZIP |
| --- | --- | --- |
| macOS (tested on Apple Silicon) | [Download for Mac][mac-package] | `安装流程梳理智能体.command` |
| Windows x64 | [Download for Windows][windows-package] | `安装或更新.cmd` |

1. Install DeepSeek Harness, open it once, then quit it completely. Use **⌘Q** on macOS or quit from the application menu or system tray on Windows.
2. Extract the entire ZIP and double-click the installer listed above.
3. Reopen DSH and select **流程梳理智能体** (Process Mapping Agent) in the sidebar.

You can also use the DSH plugin manager. Open **插件 → 添加插件 → 安装第三方插件** (Plugins → Add Plugin → Install Third-Party Plugin), then select the local `.tgz` from the extracted ZIP. Keep the `.tgz` in a permanent directory if you install it this way. [Release notes and SHA-256 checksums][release].

### Quick start

1. Choose **新建脑图** (New Mind Map). Try “Plan a weekend book club with branches for reading themes, recruitment, the agenda and room setup. Start with an icebreaker, then book recommendations and an open discussion.”
2. Select the agenda branch. Its path appears above the input box. Say “Add a bookmark exchange here.” Use the arrow inside a topic to collapse it. You can undo the last change made through the conversation.
3. Double-click a label to rename it, drag a topic to reposition it or add a child directly. The next message uses the edited map.
4. For a flowchart, choose **新建流程图** (New Flowchart). Try “Check whether a book is available. If necessary, request a transfer before checking it out.” Open a subprocess from a node or drag a connector endpoint to change a step.
5. Choose **导出** to save a PNG, JPG or single-page vector PDF. A flowchart level also exports as an editable draw.io copy or a Markdown file with a Mermaid block. External edits stay in that copy.

### Data and model settings

Under **模型设置** (Model and Reasoning Effort), choose a model already configured in DSH and one of the effort levels it supports. When you send a description, DSH passes the relevant content from the current level to that model. To dictate, first enable and prepare **语音输入** (Voice Input) in DSH and grant microphone access.

Sent conversations, diagrams, node notes and layouts are stored in `plugin-data/scene-flow-agent/state.sqlite` under the DSH data directory. Its default location is `.dsh` in the user's home directory. You can set a different root with `DSH_HOME`. Images and PDFs are generated locally.

### Build and test

Use DSH `^0.3.0-rc.1`, Node.js `^24.22.3 || >=26.13.1`, npm and Python 3. From the repository root, run

```sh
node agent-plugin/scripts/build-client.mjs
node --test --test-timeout=90000 tests/*.test.mjs
```

The 0.6.0 public suite has 189 tests. For the browser tests, point `FLOW_UI_BROWSER_DEPS` to a project containing React, React DOM and esbuild. Set `FLOW_UI_PLAYWRIGHT` to the resolvable module name or absolute path of Playwright and `FLOW_UI_BROWSER` to the Chromium executable. Without these prerequisites, browser tests are skipped.

| Package | Command from the repository root | Output directory |
| --- | --- | --- |
| Mac (build on macOS) | `sh scripts/package-agent-mac.sh` | `release/0.6.0/` |
| Windows x64 | `python3 scripts/package-agent-windows.py`, or `py -3 scripts/package-agent-windows.py` on Windows | `release/0.6.0/windows/` |

`agent-plugin/client` contains the workspace UI and diagram renderer. `agent-plugin/server` contains model calls, session storage and the Mac PDF renderer. The `windows` directory contains the Windows installer, PDF renderer and bundled Chinese font.

### Test coverage

We tested upgrades from 0.5.0, reinstallation and the mind map interface in isolated DSH 0.3.0-rc.2 environments on an Apple Silicon Mac. Windows x64 checks covered upgrades, reinstallation, data recovery and PDF generation under Wine with Windows Node.js and the DSH CLI. Native Windows desktop and microphone behavior remain unverified.

### License

The original project code is distributed under the Apache License 2.0. The FlowChart layout and SVG rendering code retains its upstream MIT license. The Windows PDF libraries and bundled Noto Sans CJK SC font retain their respective licenses. [Project license][license] · [Attribution][notice] · [FlowChart license][flowchart-license] · [Markmap and dependencies](agent-plugin/vendor/MARKMAP-LICENSES.txt) · [Windows third-party notices][windows-notices].

[mac-package]: https://github.com/chenyuecode/dsh-flow-agent/releases/download/v0.6.0/dsh-flow-agent-mac-0.6.0.zip
[windows-package]: https://github.com/chenyuecode/dsh-flow-agent/releases/download/v0.6.0/dsh-flow-agent-windows-x64-0.6.0.zip
[release]: https://github.com/chenyuecode/dsh-flow-agent/releases/tag/v0.6.0
[license]: LICENSE
[notice]: NOTICE
[flowchart-license]: agent-plugin/vendor/LICENSE
[windows-notices]: windows/pdf-runtime/THIRD-PARTY-NOTICES.txt
