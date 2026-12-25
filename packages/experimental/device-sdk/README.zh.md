---
description: "装载内置的声云智能鼠标 SDK：CRT 预载与带类型的 koffi 绑定访问。"
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-device-sdk

[English](README.md) | 中文

## 概述

鼠标 SDK 可接收按键事件和音频、识别语音，并将文字输入当前焦点窗口。加载器会先准备原生依赖，再加载对应的绑定模块。

从 [SonicloudTech/mouse-sdk](https://github.com/SonicloudTech/mouse-sdk) 获取鼠标 SDK 二进制文件。将 Windows 库放入 `deps/lib`，或将 Apple 芯片 Mac 使用的库放入 `deps/lib/darwin`。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

调用 `loadUmouse()`、`loadAsr()` 或 `loadTyper()` 并构造返回的类。非 win32 宿主与载荷缺失都以各自明确的报文立即失败。这三个装载函数是唯一受支持的入口；直接 import 绑定会绕过 CRT 预载，在 System32 残留旧运行库的机器上可能使 AsrTools 启动即崩。

```ts
import { loadUmouse } from '@deepseek-ai/dsh-experimental-device-sdk'

const { UMouseSdk } = loadUmouse()
const sdk = new UMouseSdk()
sdk.on('connected', (sn, mode) => console.log(sn, mode))
sdk.setDeviceLimit(null, 8)
sdk.start(1)
```

停机遵循由调用方持有的厂商契约：先摘回调，让事件循环消化在途投递，再逐库 stop/destroy。

<a id="understand-the-implementation"></a>
## 理解实现

`crt.ts` 在任何厂商 DLL 装载前按绝对路径预载内置 VC 运行库，因为默认 DLL 搜索序先访问 System32，那里的过期测试版 CRT 会让 AsrTools 在 `atr_create` 启动即崩。`paths.ts` 解析载荷目录并把载荷前插 `PATH` 以解析间接依赖（FFmpeg、CRT）。`types.ts` 声明带类型的绑定接口，含线程契约：所有事件回调在 SDK 内部分发线程触发，不得阻塞。`deps/bindings/*.cjs` 中的绑定注释是完整的厂商 API 参考，保持厂商原文。

<a id="model-experience"></a>
## 模型体验

无，因为本包只装载厂商库并声明其带类型的绑定面；它的任何导出都不进入模型请求。

#### KV Cache 影响

无影响；本包不参与任何模型请求。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- **载荷平台为 win32-x64 与 darwin-arm64**；darwin 侧全部 dylib（uMouseSdk、FFmpeg、typer）均按 macOS 14 目标构建，Electron 44 自身要求 macOS 13，故 darwin 构建可运行于 macOS 14 及以上。
- **FFmpeg 以 LGPLv2.1 动态链接分发**：再分发必须保持动态链接并附带许可文本。
- **screentool 截图绑定尚未随包分发。**
- **装载器的 internals 注入 platform/filesystem/prepare 钩子**，使非 win32 CI 能覆盖每个守卫分支。

-----

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者信息 — 点击展开</summary>

无。

</details>
