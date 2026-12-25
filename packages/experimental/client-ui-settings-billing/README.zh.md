---
description: "在设置中查看积分余额、核对积分记录并跟踪套餐购买进度。"
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-client-ui-settings-billing

[English](README.md) | 中文

## 概述

在设置的“积分套餐”中，可以查看余额、了解哪个套餐最近到期，也可以购买积分。用量卡片会区分可用、已用完和已过期的套餐。打开“积分记录”即可逐条查看明细。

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

[Web 预设包](../../bundle/web-app/cordis.patch.yml)包含两个积分设置页面。[客户端入口](src/client/index.ts)在手机号登录和计费远程接口都就绪后注册这两个页面。登录后即可加载账号数据。

在用量卡片内翻页只会切换当前显示的套餐。余额和最近到期提醒仍按整个账号计算。只有设定了到期时间的可用套餐才会出现在提醒中。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节</summary>

[数据适配器](src/client/billing-data.ts)逐页读取用量，按套餐记录 ID 合并数据，再将可用套餐按到期时间排序。[购买弹窗](src/client/PurchaseDialog.tsx)查询当前订单的状态。收到已支付结果后，已挂载的页面会刷新数据。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [设置页面](../../client/ui-settings/README.zh.md)
- [计费远程接口](../../api/billing-controller/README.zh.md)
- [宿主计费服务](../../credentials/billing/README.zh.md)

-----

<a id="model-experience"></a>
## 模型体验

### 查看账号数据

#### 模型看到的内容

`BillingPackagesSection` 在设置中显示余额和购买详情，不会把账号数据加入对话。

#### Token 影响

查看卡片或翻页不会消耗模型 token。

#### KV Cache 影响

刷新账号数据不会改变对话的 KV 缓存。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 加载用量时遇到网络故障，页面会隐藏最近到期提醒。点击重试可重新获取列表。如果会话已过期，请先重新登录。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护说明</summary>

[数据测试](tests/billing-data.client.spec.ts)覆盖翻页和排序，[界面测试](tests/sections.client.spec.tsx)覆盖加载和购买时的显示行为。

</details>
