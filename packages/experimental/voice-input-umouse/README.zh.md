---
description: "声云语音鼠标编排：设备表、经 harness 对话网关的按 SN 模型自动配置与厂商库停机。"
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-voice-input-umouse

[English](README.md) | 中文

## 概述

在 Windows 或 macOS 上，可使用兼容鼠标输入语音、翻译语音和发起对话。设备锁确保同一时间只有一个宿主处理按键，避免重复输入。登录后，宿主加载设备可用的模型列表，语音识别和划词翻译共用该登录会话。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

经 umouse bundle profile 挂载。本插件在 Windows 和 macOS 上运行，其他进程持有设备锁时会等待。配置为部署级（cordis.yml）：`dpiMap`（DPI 值→固件档位字节，主流固件默认值）、`deviceLimit`（1–8），以及本地覆盖 `models`、`apiKey`（secret；测试网关时替换登录 token）、`baseURL`（网关 origin）。SN 目录加载方式为 `snModels`（`off` | `route` | `gateway`；随包 bundle 层固定为 `gateway`，把登录可用的目录投影为 `sn-gateway` pi-ai 卡，剔除 `snGatewayExclude` 所列 id，并以 `snGatewayMaxTokens` 作为单次输出上限请求值）。用户级设置（识别语言、翻译源/目标语言、M 键映射——取值为 provider 语言代码，如 `zh`/`en`）位于 settings 服务，随客户端界面交付。

划词翻译需要用户已通过手机号登录且开启了划词功能。Host 在获取语音 token 前和发送文本前分别检查这两项条件，认证失败后的一次重试也执行相同检查。ScreenTool 返回的 Word 结果缺少文档数据或长度为零时，Host 上报 `word-failed` 和错误码 `empty_payload`，不写入文件。

<a id="understand-the-implementation"></a>
## 理解实现

`lock.ts` 在 `$DSH_HOME/umouse.lock` 携带 `{pid, heartbeat}`；存活持有者每 5 秒刷新，心跳超 30 秒允许后续进程接管崩溃残留。`device.ts` 判定序列号（`usb-…`/`ble-…` 临时身份不是 SN），并按设备对配对告警做十分钟去重。`cloud-config.ts` 使两半互相独立——一半失败绝不中止另一半——模型半在无会话时保持休眠（`undefined`），登录跳变观察者对已见 SN 补跑配置。`umouse-provider.ts` 以 OpenAI 对话适配器（`openai-adapter.ts`）注册 `umouse` 路由，对接 harness `api/chat/completions` SSE 网关：Bearer token 每请求现取，工具流量映射到 OpenAI tools/tool_calls，帧循环读到 EOF——计费帧在第一个 `[DONE]` 之后。`shutdown.ts` 以摘回调→50ms 消化→关闭的顺序停机，容忍单个句柄报错。

<a id="model-experience"></a>
## 模型体验

语音翻译本身不向对话模型发送消息。语音服务返回译文后，插件将其输入焦点窗口。用户另行发起对话时，才会将消息发送给所选的对话模型。

#### KV Cache 影响

语音翻译不会改变对话提示词或其 KV 缓存。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- **未登录保持当前路由**：无手机号登录会话时模型半报失败并在登录跳变时重试；期间可用部署级 `apiKey`/`baseURL`/`models` 覆盖先行服务路由。
- **配置成功即把默认模型重指到目录首个条目**——包括覆盖用户在其他路由上的手动选择；出厂默认是 `deepseek-official`，渠道用户无法对它鉴权。
- **路由仅文本**：图片走文本模型占位投影；按 SN 的识别凭据服务化（`fetchAsrConfig`）暂缓——识别鉴权已由开放平台语音 token 承担。
- **网关错误原样透出**：余额不足（error_code 1002）与模型不存在（1001）映射为配额与模型不存在错误，附服务端文案。

-----

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者信息 — 点击展开</summary>

真机冒烟：`DSH_UMOUSE_VERBOSE=1 pnpm dsh web --patch <overlay>` 把每条插件日志镜像到进程控制台；overlay 携带可选的 `apiKey`/`baseURL` 覆盖。登录跳变观察者经动态注入注册，phone-login 服务无论何时挂载都能接上，与组合加载顺序无关。

</details>
