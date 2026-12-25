---
description: "在宿主端使用当前登录账号获取积分套餐、查询用量并查看购买订单。"
kind: "package-reference"
---

# @deepseek-ai/dsh-billing

[English](README.md) | 中文

## 概述

宿主可以查询在售套餐、账号持有的积分以及指定日期范围内的用量，也可以创建购买订单并查询订单状态。每次操作都使用当前手机号登录会话。未登录时，调用方会收到会话错误。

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

[Web 预设包](../../bundle/web-app/cordis.patch.yml)同时加载计费服务和手机号登录服务。注入 `billing` 的宿主插件可调用 `ctx.billing.packages()`，在 `ok` 为真时读取 `value`。查询已有订单时，将订单号传给 `ctx.billing.orderStatus(orderNo)`。

切换部署环境时，保持 `baseURL` 和 `companyId` 与登录配置一致。浏览器视图通过[计费控制器](../../api/billing-controller/README.zh.md)访问账号相关操作。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节</summary>

[计费服务](src/index.ts)在每次调用前检查登录会话。[HTTP 适配器](src/http.ts)校验响应字段并筛选在售套餐。调用方可通过 `failure.kind` 区分未登录、会话过期、网络故障和服务拒绝请求。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [手机号登录](../phone-login/README.zh.md)
- [计费远程接口](../../api/billing-controller/README.zh.md)
- [积分设置](../../experimental/client-ui-settings-billing/README.zh.md)

-----

<a id="model-experience"></a>
## 模型体验

### 计费操作

#### 模型看到的内容

`consumeSummary(start, end)` 为宿主查询历史用量。调用该方法不会把用量数据加入模型输入。

#### Token 影响

读取消耗汇总只查询已有用量，不消耗模型 token。

#### KV Cache 影响

查询订单不会改变模型缓存的对话前缀。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 订单号用于标识一次购买。展示支付结果前仍需查询该订单的当前状态。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护说明</summary>

[服务测试](tests/billing-service.spec.ts)覆盖会话可用性，[HTTP 测试](tests/billing-http.spec.ts)覆盖在售套餐筛选和响应校验。

</details>
