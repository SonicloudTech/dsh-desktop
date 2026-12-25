---
description: "从同一模块读取产品显示名称、应用标识和默认数据目录名。"
kind: "package-reference"
---

# @deepseek-ai/dsh-product-identity

[English](README.md) | 中文

## 概述

需要显示产品名称或读取默认数据目录名时，可以使用统一的产品标识。构建时可以更改标题，应用标识保持不变。要得到磁盘上的实际目录，请使用主目录路径工具。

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

从 `@deepseek-ai/dsh-product-identity` 导入 `PRODUCT_IDENTITY`。通过 `PRODUCT_IDENTITY.productName` 读取显示名称，通过 `PRODUCT_IDENTITY.homeDirName` 读取默认目录名。该模块无需注册插件。

需要遵循用户配置的绝对路径时，请调用[主目录路径库](../home-paths/README.zh.md)中的 `resolveDshHome()`。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节</summary>

[模块](src/index.ts)在加载时读取 `DSH_CLIENT_TITLE`，未设置时使用 `DSH Mouse`。应用名称和平台标识各有独立字段。[路径解析器](../home-paths/src/index.ts)使用目录名构造默认路径。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [主目录路径工具](../home-paths/README.zh.md)
- [桌面应用](../../../apps/desktop/README.zh.md)
- [Web 应用预设包](../../bundle/web-app/README.zh.md)

-----

<a id="model-experience"></a>
## 模型体验

### 读取产品标识

#### 模型看到的内容

读取 `PRODUCT_IDENTITY` 只会返回本地常量，不会向模型请求添加字段。

#### Token 影响

读取显示名称不会消耗模型 token。

#### KV Cache 影响

读取常量不会改变模型的 KV 缓存。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 模块加载后再更改标题，已导出的值会保持不变。单独修改标题不会迁移已有的用户数据。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护说明</summary>

[主目录路径测试](../home-paths/tests/home-paths.spec.ts)覆盖默认路径和配置指定的路径。修改默认目录名时，应同时检查这两种情况。

</details>
