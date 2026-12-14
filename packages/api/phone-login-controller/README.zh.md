---
description: "手机号登录远程命名空间：经鉴权 RPC 的脱敏登录态读取、验证码请求、校验与登出。"
kind: "package-reference"
---

# @deepseek-ai/dsh-api-phone-login-controller

[English](README.md) | 中文

## 概述

`phoneLogin` 远程命名空间服务桌面欢迎桥与设置页：`state` 读取整体登录态（脱敏会话 + 最近一次结束原因），`requestCode` 与 `verify` 驱动固定码流程，`signOut` 关闭登录态，`watch` 以整集快照帧流式推送每次登录态迁移（装载、验证成功、惰性过期、登出），设置页与侧边栏随帧实时跟随。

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

与 [phone-login](../../credentials/phone-login/README.zh.md) 一起挂载在欢迎页门禁所在的组合中；无配置。调用方经网关（`/api/phoneLogin/<method>`）访问命名空间；线类型位于 `./types`，只携带脱敏手机号。

<a id="understand-the-implementation"></a>
## 理解实现

`PhoneLoginController`（`src/index.ts`）继承 `TypertRemoteService`，注入 `ctx.phoneLogin`，并把服务映射到 `src/types.ts` 的线类型：预期流程内失败（冷却、错码、锁定）以结果对象传输，登录表单因此能渲染剩余次数，而非传输错误。`state` 先等待持久登录态装载再应答。

<a id="further-exploration"></a>
## 延伸阅读

- [phone-login](../../credentials/phone-login/README.zh.md) — 服务与校验规则。
- [API 网关参考](../../../docs/api-gateway.zh.md) — 远程命名空间的端到端调用路径。

<a id="model-experience"></a>
## 模型体验

无，本命名空间只传输登录操作，不进入任何模型请求。

#### KV Cache 影响

无。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- **快速迁移会合并帧**：两次读取之间发生的多次迁移合并为一帧；帧为整集快照，不丢状态。



<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作背景 — 点击展开</summary>

无。

</details>
