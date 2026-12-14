---
description: "语音鼠标远程命名空间：设备表 watch 流与一元 state 读取，以及按设备下发 DPI。"
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-api-voice-mouse

[English](README.md) | 中文

## 概述

`voiceMouse` 远程命名空间服务浏览器设置卡片与桌面欢迎桥：`watch` 以整集帧流式推送设备表与按 SN 的配置状态，`state` 为登录门禁等一元调用方一次性读取同一投影，`setDpi` 经固件档位表向一台在线设备下发 DPI。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

随语音鼠标栈在 Web 组合中挂载；无配置。浏览器半面（`./client`）在一条引用计数的 watch 流后安装 `ctx.voiceMouseClient`；仅宿主侧的消费者直接调用 `/api/voiceMouse/<method>`。

<a id="understand-the-implementation"></a>
## 理解实现

`VoiceMouseController`（`src/index.ts`）把 `ctx.voiceMouse` 投影绑定到线上：`watch` 帧是整集替换且没有自然终点，`state` 不带流标签地应答一元桥，DPI 下发对未映射档位、未知序列号或通道写入失败以 `voice-mouse/dpi-rejected` 响亮失败。客户端模型（`src/client/`）不依赖 React：仅在流终局失败时清空行并携带错误。

<a id="further-exploration"></a>
## 延伸阅读

- [voice-input-umouse](../voice-input-umouse/README.zh.md) — 持有该投影的设备栈。
- [client-ui-settings-voice-mouse](../client-ui-settings-voice-mouse/README.zh.md) — 消费客户端半面的设置卡片。

<a id="model-experience"></a>
## 模型体验

无，本命名空间只传输设备表与 DPI 回执，不贡献任何模型上下文。

#### KV Cache 影响

无。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- **宿主惰性与无设备外观相同**：命名空间缺失与空设备表在客户端都读作无行；区分二者需在帧中增加栈状态字段。
- **序列号解析是异步的**：新接入设备在 `deviceInfo` 帧到达前以空 SN 出现；在线判定即"任一行持有已解析 SN"。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作背景 — 点击展开</summary>

无。

</details>
