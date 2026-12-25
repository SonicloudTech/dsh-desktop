---
description: "在 Web 客户端通过计费远程接口查询套餐用量和订单状态。"
kind: "package-reference"
---

# @deepseek-ai/dsh-api-billing-controller

[English](README.md) | 中文

## 概述

通过计费远程接口，客户端可以展示在售套餐、查询积分用量并跟踪订单状态。宿主使用当前登录账号处理这些操作。客户端可以区分连接失败和服务收到请求后拒绝处理这两种情况。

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

[Web 预设包](../../bundle/web-app/cordis.patch.yml)将控制器与宿主计费服务和 Typert 一起注册。[积分设置插件](../../experimental/client-ui-settings-billing/src/client/index.ts)挂载生成的客户端。在该组合下，视图可通过 `ctx.remote.billing.usage(1, 20)` 读取第一页用量。

先检查外层远程调用结果。传输成功后，还需检查内层的 `BillingResult`，再展示其中的数据。即使传输成功，服务也可能返回会话错误。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节</summary>

[控制器](src/index.ts)将请求交给 `ctx.billing`。[响应类型](src/types.ts)区分在售套餐和账号已持有的套餐。使用 `packages()` 获取可购买的选项，使用 `usage()` 查看各套餐的积分结余。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [宿主计费服务](../../credentials/billing/README.zh.md)
- [积分设置](../../experimental/client-ui-settings-billing/README.zh.md)
- [手机号登录远程接口](../phone-login-controller/README.zh.md)

-----

<a id="model-experience"></a>
## 模型体验

### 账号查询

#### 模型看到的内容

调用 `ctx.remote.billing.usage(1, 20)` 会将账号数据返回给发起请求的客户端。控制器不会把用量记录加入模型输入。

#### Token 影响

读取下一页不会增加提示词或回复的 token 数量。

#### KV Cache 影响

查询不会改变对话前缀及其 KV 缓存。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 页码从 1 开始。一次用量查询只返回一页数据，仅凭第一条记录无法确定整个账号最近到期的套餐。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护说明</summary>

[设置页数据适配器](../../experimental/client-ui-settings-billing/src/client/billing-data.ts)负责处理两层结果并汇总各页用量。

</details>
