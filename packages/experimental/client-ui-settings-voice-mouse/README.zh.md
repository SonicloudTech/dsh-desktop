---
description: "语音鼠标设置分区与工具条角标：设备轮播、每设备独立偏好与 DPI 下发。"
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-client-ui-settings-voice-mouse

[English](README.md) | 中文

## 概述

语音鼠标的浏览器界面：工具条角标在会话输入旁显示实时连接状态，设置中的「我的设备」分区渲染设备轮播与每设备偏好——语音打字语言、标点符号、翻译语言对、M 键动作、语音键模式、AI 键动作与 DPI 下发。偏好按设备保存在命名空间的 `devicePrefs` 条目下，以全局字段为回退层。文案全部走词典；分区从原始事件与持久化设置推导，不触碰宿主内部。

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

在宿主提供 umouse 设置命名空间期间挂载进 Web 组合的浏览器清单；无配置。分区出现在设置中的「通用设置」与「模型」之间，角标出现在会话输入栏。

<a id="understand-the-implementation"></a>
## 理解实现

`src/client/mount.ts` 挂载 `voiceMouse` 远程贡献，为插件生命周期持有一条共享 watch 流，并在 `configForms.whileServed` 报告该命名空间期间注册 `settings.section` 条目。`DeviceSettingsSection.tsx` 逐控件即存：每次编辑经共享设置表下发一条寻址到 `devicePrefs[sn]` 的 `mutate` 操作，其修订围栏为快速连续编辑定序，并在被拒后重读宿主状态。读取时以设备覆盖层压在全局字段上，使用文档语言代码（`zh`、`en` 等）及旧标签归一；轮播从 watch 流的已解析行推导，内联 SVG 插画的两款配色按滑动位次交替（载荷不含颜色身份）。`VoiceMouseChip.tsx` 在流失败且无行时整体隐藏。

<a id="further-exploration"></a>
## 延伸阅读

- [api-voice-mouse](../api-voice-mouse/README.zh.md) — 本分区消费的命名空间。
- [voice-input-umouse](../voice-input-umouse/README.zh.md) — 本分区编辑的设置项。

<a id="model-experience"></a>
## 模型体验

无，本分区只编辑设置并下发 DPI，不向 Agent 提交任何内容。

#### KV Cache 影响

无。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- **DPI 下发对固件侧是发射后不管**：回执只覆盖通道受理，与宿主接缝一致。
- **标点偏好已存储但尚未生效**：识别引擎的连接参数暂无标点位。
- **AI 键的打开对话动作仅确认按键**（日志与回调）；端到端拉起会话尚缺宿主到客户端的通知通道。
- **设备配色按位次交替**：银白与石墨按滑动顺序切换，载荷不含颜色身份。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作背景 — 点击展开</summary>

无。

</details>
