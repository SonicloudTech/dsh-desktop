<div align="center">

<img src="apps/desktop/resources/icon.png" alt="DSH Mouse" width="128">

# DSH Mouse（DSH 鼠标）

**会听懂话的鼠标：语音打字 · 语音翻译 · AI 智能体，都在按键上。**

声云语音鼠标 × DSH 智能体桌面客户端

[English](README.en.md) · 简体中文

</div>

---

DSH Mouse（DSH 鼠标）是一套“硬件 + 客户端”的语音生产力产品：智能语音鼠标把语音打字、语音翻译和 AI 对话做成鼠标上的物理按键；桌面客户端由 DSH 智能体框架驱动，负责语音识别上屏、语音翻译、AI 对话、设备管理与积分计费。手机号登录即可使用，不需要配置模型和密钥。

| 组成 | 是什么 | 负责什么 |
| --- | --- | --- |
| 智能语音鼠标 | 带语音键、AI 键、M 键与 DPI 键的无线鼠标，支持 USB 接收器与蓝牙两种连接方式 | 语音、翻译与 AI 对话的物理入口，同时保留日常指针操作 |
| DSH 桌面客户端 | Windows 与 macOS 桌面应用（本仓库的源码） | 语音识别上屏、语音翻译、AI 智能体对话、“我的设备”管理、积分与账单 |
| 账号与积分 | 手机号验证码登录 | 设备登记、模型目录同步、按积分计费（1 积分对应 10 万 token） |

## 核心功能

- **语音打字**：按住语音键说话，文字实时上屏，松手即定稿。光标在哪里，字就落在哪里，聊天窗口、文档、表格、网页表单都能用。说话时屏幕上有悬浮气泡同步显示识别进度，自动标点可以开关。
- **语音翻译**：说母语，出外语，译文直接打进输入框。支持中文、英语、日语、韩语、粤语、俄语、西班牙语、意大利语、法语、德语、葡萄牙语共 11 种语言。
- **AI 键，一句话交给 AI**：按住 AI 键说话，客户端窗口自动弹到前台，内容填入对话框，确认后回车发送。背后的 AI 智能体不止能聊——它可以在工作区内读写文件、执行命令、读取网页、生成文档，成果在客户端内直接预览。
- **我的设备**：按键动作、DPI、识别语种、气泡位置按鼠标独立配置；电量实时显示；同型号鼠标可同时接入多台（默认上限 8 台）。
- **登录即用**：手机号验证码登录，可用模型自动到位。每一笔积分消耗都可查，可按时间段和模型查看用量趋势。

## 硬件与按键

| 按键 | 功能 |
| --- | --- |
| 语音键（侧面靠前） | 按住说话，抬键上屏；默认语音打字，可切换为语音翻译 |
| AI 键（滚轮后方） | 按住说话发起 AI 对话；轻点唤起客户端窗口 |
| M 键（侧面） | 自定义动作：回车、复制、粘贴上次结果、语音输入、语音翻译、禁用 |
| DPI 键 | 四档切换：800、1200、1600、2400 |
| 左键、右键、滚轮 | 日常指针操作 |

连接方式支持 USB 接收器与蓝牙，电量在客户端实时显示。

## 关于 DSH

DSH 桌面客户端基于开源智能体框架 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（`dsh`，MIT 许可）构建，复用其“一切皆插件”的智能体运行时：会话与上下文管理、工具调用、子任务拆分、后台与定时任务。本仓库是 DSH Mouse 产品分支的公开源码快照，不含内部历史；本项目与 DeepSeek AI 官方无关。

## 系统要求

- Windows 10 及以上（64 位），或 macOS（Apple 芯片）。
- 语音识别、翻译与 AI 对话需要联网；客户端需配套鼠标连接后使用。
- 声云语音鼠标的厂商 SDK 二进制（`packages/experimental/device-sdk/deps/lib/` 下的 uMouseSdk 载荷）不随本仓库分发，从 [SonicloudTech/mouse-sdk](https://github.com/SonicloudTech/mouse-sdk) 获取后放入该目录；截图/划词所用的 ScreenTool SDK 运行产物（`deps/lib/screentool/` 与 `deps/bindings/screentool.cjs`）随本仓库以二进制形式分发，不含源码。

## 从源码构建

```sh
git clone https://github.com/SonicloudTech/dsh-desktop.git
cd dsh-desktop
pnpm install          # Node ^22.19 或 >=24
pnpm run build
pnpm run dev:desktop
```

本仓库按公开源码快照发布。语音与设备功能依赖 [SonicloudTech/mouse-sdk](https://github.com/SonicloudTech/mouse-sdk) 的 uMouseSdk 二进制（放入 `packages/experimental/device-sdk/deps/lib/`）、随仓分发的 ScreenTool 运行产物（仅二进制）以及声云账号与网关，完整功能验证需要在具备运行环境与配套硬件的机器上进行。

## 许可

[MIT](LICENSE)。上游 DeepSeek Harness 的版权声明与 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) 原样保留。

---

DSH Mouse ｜ DSH 鼠标 ｜ DSH鼠标 ｜ 声云语音鼠标 ｜ 语音鼠标 ｜ AI 鼠标 ｜ 语音打字 ｜ 语音输入 ｜ 语音翻译 ｜ AI 智能体 ｜ AI Mouse ｜ voice mouse ｜ speech to text ｜ voice typing
