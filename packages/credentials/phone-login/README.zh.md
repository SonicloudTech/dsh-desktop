---
description: "声云后端手机号短信登录：图形验证码→短信→token 会话，静默续期，以及宿主消费者的 token 背书数据读取。"
kind: "package-reference"
---

# @deepseek-ai/dsh-phone-login

[English](README.md) | 中文

## 概述

手机号登录服务支撑桌面欢迎页门禁：`getCaptcha` 取图形验证码，`requestCode` 校验图形码后下发短信（按号码冷却），`verify` 换取 token 会话并持久化为凭据记录；会话剩余寿命低于一半时静默续期，终态失败（禁用/超宽限）以 `expired` 结束。宿主侧消费者经同一接缝读取 token 背书的数据——SN 模型目录（`getSnModels`）与当前 Bearer token（`accessToken`）——token 不出进程边界。对外视图只带脱敏手机号；日志永不出现完整号码或 token。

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

经欢迎页门禁所在的组合挂载。配置为部署级（cordis.yml）：`baseURL`（声云用户端接口 origin，不带尾斜杠，默认 `SHENGYUN_PRODUCTION_ORIGIN` = `https://harnessmaster.sonicrhino.cc`；测试包由桌面打包链按 `DSH_SHENGYUN_ENV` origins 表在打包时注入测试地址）、`resendCooldownSeconds`（默认 60）。登录态记录位于 `phone-login/session` 凭据键；无用户级设置。

<a id="understand-the-implementation"></a>
## 理解实现

`http.ts` 的 `ShengyunClient` 说统一信封 `{code,msg,data,time}`：`code 1` 成功、`0` 失败、`4001` token 失效；`refreshToken` 另报 `error_code`（1000 瞬态保留 token，1004 禁用与 1008 超宽限为终态）。每个出站请求携带 `lang` 文案语言头，由 `shengyunLangOf` 每次请求现读宿主 locale 偏好解析——英文偏好映射 `en`，其余（含未选择）保持 `zh`，与服务端默认一致。`getCaptcha` 是非 JSON 端点——原始 PNG 加 `Key` 响应头，客户端转 base64 data URL；`openSignGenerate` 同样不走统一信封——该端点以 **`code=0` 表示成功**，返回 ASR 语音 token 与绝对 `expire_time`。`index.ts` 的 `ActivePhoneLoginService` 持有会话：`getState` 触发短寿续期与本地过期的宽限判定，`verify` 成功后预取一次 `getUserinfo`；`getSnModels` 在 token 失效时先续期再重试一次，`invalid_sns` 与 `error_code 1003` 归入 `sn-invalid`；`getAsrToken` 授予语音 token（任何失败读作 `undefined`，供调用方回退）；`harnessOrigin` 暴露配置 origin 供网关类消费者共用。`subscribe`/`changed` 把每次登录态迁移通知观察者，驱动 `phoneLogin.watch` 流。

<a id="further-exploration"></a>
## 延伸阅读

- [api-phone-login](../../api/phone-login-controller/README.zh.md) — 承载这些操作的远程命名空间。
- [credentials](../credentials/README.zh.md) — 登录态背后的记录存储。

<a id="model-experience"></a>
## 模型体验

无，本服务只做登录与会话维护，不贡献任何模型上下文。

#### KV Cache 影响

无。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- **失败信封的消息字段名未固定**：`error_msg`/`msg`/`message` 均被读取，以后端实测为准。
- **仅支持大陆手机号**：判定接受以 1[3-9] 开头的 11 位数字。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作背景 — 点击展开</summary>

无。

</details>
