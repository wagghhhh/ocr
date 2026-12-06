# ScreenWord

Windows 桌面工具：按下快捷键拖动截屏 → Windows 原生 OCR 取字 → 翻译。翻译后端可以是 OpenAI 兼容的大模型接口，也可以通过 ACP（Agent Client Protocol）接入 DSH、Codex 等 Harness；支持把截图直接发给支持图片输入的接口。

本项目根据 [CC-maple/screenword](https://github.com/CC-maple/screenword) 的 README 从零实现，未参考该仓库的任何代码。

## 功能

| README 需求 | 实现 |
|---|---|
| 快捷键进入截屏模式，拖动后快速保存 | 全局快捷键（默认 `Ctrl+Alt+A` 截图并翻译、`Ctrl+Alt+S` 仅截图），全屏覆盖层上拖选，松开鼠标立即把选区存成 PNG。 |
| Windows 原生 OCR 取字并送翻译接口 | `Windows.Media.Ocr` 识别后把文本交给翻译接口；小字自动放大后重识别。 |
| 截图直接发给支持图片输入的接口 | 打开「图片直传」后发送截图本身；接口不支持图片时自动回退到 OCR 文本，并在结果里说明原因。 |
| 翻译接口可接大模型 API，也可通过 ACP 接 Harness | OpenAI 兼容接口（内置 DeepSeek / OpenAI / 通义 / 智谱 / Moonshot / SiliconFlow / Ollama 预设）；ACP stdio JSON-RPC 客户端（内置 DSH、Codex、Claude Code、Gemini 预设）。 |

## 界面约定

- **液态玻璃**：无边框圆角窗口，玻璃面板使用背景模糊、随光标移动的高光、折射描边和柔和投影，衬底是缓慢流动的渐变壁纸；支持浅色与深色。
- **互不遮挡**：主页面固定在左栏，子页面（历史 / 引擎 / ACP / 截屏 / 外观 / 关于）在右栏切换，两者并排显示。没有弹窗、浮层、悬停提示或原生下拉框：选择器在表单内展开，悬停说明显示在标题栏预留的位置，目录选择器也是页内展开。截屏覆盖层只在选区期间存在，主窗口此时隐藏。
- **本机字体**：只用 Windows 已安装的字体（Segoe UI Variable / Microsoft YaHei UI / Consolas 等），不打包、不下载任何字体；「外观」页可切换并列出本机字体。
- **严格对齐**：4px 栅格；表单为「标签｜控件｜尾随按钮」三列，同一页面所有控件左右边缘一致；控件边缘落在整数设备像素上（100% / 125% / 150% 缩放下实测）。

## 运行

要求：Windows 10/11（使用系统自带的 Windows PowerShell 5.1 和 Windows OCR 语言包）、Node.js 20 以上。

```bat
npm install
npm start
```

也可以直接双击 `start.cmd`（或运行 `start.ps1`）。如果 PATH 上没有 Node，它会尝试使用项目上一级目录里的便携版 Node（`..\.toolchain\node-v26.14.0-win-x64\node.exe`）；找不到就提示安装 Node.js。

桌面快捷方式可以自己建：先执行一次 `npm install`，然后新建快捷方式，目标填 `node_modules\electron\dist\electron.exe`，参数填项目目录，图标选 `assets\screenword.ico`。这样启动不依赖 PATH 上的 Node。

首次使用请在「引擎」页填写接口地址、API Key 和模型，或在「ACP」页填写 Harness 启动命令。

## 页面

- **主页面**：截图按钮、目标语言、图片直传开关、当前结果（截图预览、OCR 原文、译文、耗时）。
- **历史**：最近的截图与翻译记录，可查看、复制、重新翻译、删除。
- **引擎**：选择当前翻译引擎，配置 OpenAI 兼容接口（预设、地址、Key、模型、温度、超时），可测试连接和获取模型列表。
- **ACP**：配置 Harness 的启动命令、参数、工作目录、工具权限策略和超时，可测试连接。
- **截屏**：两个快捷键、保存目录、文件名格式、OCR 语言、小字增强、关闭到托盘。
- **外观**：浅色 / 深色、界面字体、减少动态效果。
- **关于**：功能、环境信息、界面约定。

API Key 保存在用户数据目录的 `config.json` 中：系统支持时使用 Windows DPAPI（Electron `safeStorage`）加密，否则以明文保存。

## ACP 说明

- 客户端实现 `initialize` → `session/new` → `session/prompt`，处理 `session/update` 流式消息和 `session/request_permission` 权限请求；遇到 `-32000` 时自动尝试 `authenticate`。
- 每次翻译新建会话，Harness 进程在多次翻译间复用，空闲 10 分钟后关闭。
- 图片输入取决于 Harness 在 `initialize` 中声明的 `promptCapabilities.image`；未声明时回退到 OCR 文本。
- 工具权限策略默认「拒绝工具调用」，可改为「允许一次」或「始终允许」。
- 预设中的命令：`dsh --profile acp`、`npx -y @zed-industries/codex-acp`、`npx -y @zed-industries/claude-agent-acp`、`gemini --experimental-acp`。参数含空格时请用双引号，或直接填写 JSON 数组。
- 预设里的模型名和命令只是默认值，请以实际安装的版本为准；「获取模型」可从接口拉取模型列表。

## 测试

| 命令 | 内容 |
|---|---|
| `npm test` | 单元测试（31 项）：ACP 协议与权限策略、翻译接口请求体、OCR 文本规整与自动放大、配置校验、文件名与参数解析。 |
| `npm run test:ui` | 界面审计：在真实窗口里遍历 27 个状态（每个子页面 × 两种窗口尺寸、空状态、加载中、报错、长文本、历史列表、目录浏览器、选择器与模型列表展开、深色、最大化），每个状态约 24 项实测，合计 655 项：两栏不重叠、无浮动层、圆角不切文字、按钮不裁切、控件边缘在整数设备像素上、未加载任何 `@font-face`。可追加 `-- --force-device-scale-factor=1.25` 切换缩放。 |
| `npm run test:drag` | 窗口拖动测试：程序移动、真实鼠标拖动、真实鼠标调整大小、窗口尺寸往返稳定性。每一步截取窗口区域与静止参考帧逐像素比较（允许 ±1 像素对齐），并先测一次「错位 6 像素」确认检测器灵敏。 |
| `npm run test:e2e` | 端到端测试（23 项）：在真实覆盖层上拖选，验证仅截图保存、OCR + 文本翻译、图片直传、翻译失败时截图仍已保存、取消截屏、ACP 回退与图片通道。翻译接口和 ACP Agent 都是本地模拟，不需要网络和 API Key。测试结束会删除截到的屏幕内容。 |
| `npm run worker:check` | 原生工作进程冒烟：抓图、裁剪、OCR 样张。 |

测试都在 `.tmp/` 下使用独立的用户数据目录，不会改动真实配置。

## 结构

```
src/main/        主进程：配置、热键、窗口、截屏流程、OCR、翻译引擎、ACP 客户端、历史、IPC
src/preload/     contextBridge 安全桥
src/renderer/    主窗口（主页 + 子页面）与截屏覆盖层
src/native/      worker.ps1：常驻 PowerShell 5.1 进程，负责 GDI 抓图和 Windows.Media.Ocr
test/            单元测试与模拟 ACP Agent
scripts/         界面审计、拖动测试、端到端测试、图标导出
assets/          screenword.ico（由 scripts/make-icon.js 从代码绘制的图标导出，供快捷方式和打包使用）
```

原生工作进程用 PowerShell 而不是编译好的程序，是因为本机没有 Windows SDK（无法编译 WinRT OCR），而 PowerShell 5.1 可以直接调用 WinRT；这样项目里也不带任何编译出的二进制文件。它通过逐行 JSON 与主进程通信。

## 已知限制

- Windows OCR 能识别哪些语言取决于系统安装的语言包；本机只装了「简体中文（中国大陆）」。
- 真实鼠标拖动测试需要被测窗口位于抓取点的最上层，否则测试会拒绝发送鼠标事件并判为失败（避免误操作其他窗口）。
- Electron 官方 Windows 压缩包中的 `electron.exe` 没有数字签名。
- 未提供开机自启和安装包；关闭窗口默认最小化到托盘，可在该页关闭。

## 工具链与校验

- Node.js v26.14.0：从 nodejs.org 下载，SHA-256 与官方 `SHASUMS256.txt` 一致，`node.exe` 数字签名有效（OpenJS Foundation）。
- Electron 45.6.1：npm 包来自官方源，二进制来自国内镜像；压缩包 SHA-256 与 npm 包内的 `checksums.json`、镜像公布的 `SHASUMS256.txt` 以及 GitHub API 返回的发布资产摘要一致。
- 运行时依赖只有 `electron`（及其安装器依赖）。
