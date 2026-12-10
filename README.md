# 流程梳理智能体

DeepSeek Harness（DSH）的独立工作区插件。左边描述或口述业务过程，右边生成流程图。可以在同一会话里补充步骤、改分支、调整布局，也可以把某个节点展开成单独的子流程。

![虚构业务示例中的对话与流程图](docs/preview.png)

## 下载与安装

| 平台 | 0.5.0 安装包 | 解压后运行 |
| --- | --- | --- |
| macOS（已在 Apple Silicon 上测试） | [下载 Mac 版](https://github.com/chenyuecode/dsh-flow-agent/releases/download/v0.5.0/dsh-flow-agent-mac-0.5.0.zip) | 安装流程梳理智能体.command |
| Windows x64 | [下载 Windows 版](https://github.com/chenyuecode/dsh-flow-agent/releases/download/v0.5.0/dsh-flow-agent-windows-x64-0.5.0.zip) | 安装或更新.cmd |

先安装并打开一次 DeepSeek Harness，完全退出后再运行对应安装脚本。重开 DSH，从左侧进入 **流程梳理智能体**。也可以通过 DSH 的 **插件 → 添加插件 → 安装第三方插件** 安装 ZIP 中的本地 `.tgz`。通过这个入口安装时，请把 `.tgz` 放在长期保留的位置。[版本说明与 SHA-256 校验清单](https://github.com/chenyuecode/dsh-flow-agent/releases/tag/v0.5.0)

## 试用一个流程

1. 新建会话，输入「读者申请借书，图书管理员核对库存。有库存就办理借出，没有库存就登记预约。」
2. 继续输入「借出后增加到期提醒」，观察同一张图的变化。点节点旁的 **ⓘ** 可以写说明，选中节点后可建立或进入子流程。
3. 打开 **调整布局**，拖动节点后松手，连线会重新布置。主流程和每一层子流程各自保存对话和位置。
4. 点右上角 **导出**，将当前层完整保存为透明背景 PNG、白底 JPG 或单页矢量 PDF。窗口里还可以下载会话 Markdown 和诊断 JSON。

**模型与数据。** 插件读取 DSH 中可用的模型与思考深度。发送描述时，由所选模型处理该层的业务内容。流程图、节点说明、手动布局及已发送的会话记录保存在 DSH 数据目录的 `plugin-data/scene-flow-agent/state.sqlite`。图像和 PDF 在本机生成。使用麦克风前，先在 DSH 中启用并准备「语音输入」。

## 从源码构建

开发环境使用 Node.js 24、npm 和 Python 3。以下命令从仓库根目录运行。

```sh
node agent-plugin/scripts/build-client.mjs
node --test tests/*.test.mjs
```

交互测试可通过 `FLOW_UI_BROWSER_DEPS` 指向包含 React、React DOM、esbuild 和 Playwright 的项目目录，`FLOW_UI_PLAYWRIGHT` 设置为 `playwright`，`FLOW_UI_BROWSER` 指向 Chromium 可执行文件。未配置时，测试运行器会将这四项列为跳过。

在 macOS 上构建 Mac 包。Windows 包可以用同一份源码在 macOS 或 Windows 上构建。

```sh
sh scripts/package-agent-mac.sh
python3 scripts/package-agent-windows.py
```

Windows 上可用 `py -3 scripts/package-agent-windows.py`。安装包分别输出到 `release/0.5.0/` 和 `release/0.5.0/windows/`。构建使用随仓库提供的 Windows PDF 组件和中文字体。

| 目录 | 内容 |
| --- | --- |
| `agent-plugin/client` | 对话界面、流程图、布线、拖动布局和图片导出 |
| `agent-plugin/server` | 模型调用、会话与子流程存储、日志和原生 Mac PDF 渲染 |
| `windows` | Windows 安装入口、矢量 PDF 渲染器和随包字体 |
| `scripts` | 两个平台的打包脚本与 Mac 安装入口 |
| `tests` | 使用虚构业务数据的回归测试和浏览器交互测试 |

0.5.0 在 Apple Silicon Mac 的 DSH 0.2.2-rc.5 上完成了桌面导出验证。Windows 部分在 Wine 兼容环境中运行官方 Windows x64 DSH 0.2.2-rc.5，验证了安装、重复安装、数据恢复和导出。完整 Windows 真机桌面与麦克风录音仍待验证。

## 许可证

项目原创代码采用 Apache License 2.0。流程图渲染所用 FlowChart 代码保留 MIT 许可。Windows 包内的 PDF 库及 Noto Sans CJK SC 字体按各自的许可分发。[项目许可证](LICENSE) · [项目署名](NOTICE) · [FlowChart 许可](agent-plugin/vendor/LICENSE) · [Windows 第三方许可](windows/pdf-runtime/THIRD-PARTY-NOTICES.txt)
