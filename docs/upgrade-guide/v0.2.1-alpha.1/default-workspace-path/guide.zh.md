---
kind: upgrade-guide
description: "首次初始化的默认工作区从 <Documents>/deepseek-harness/default-workspace 迁至 <Documents>/maohao-harness/default-workspace；已初始化默认工作区的安装保留其持久化路径。"
---

# 默认工作区路径更名

[English](guide.md) | 中文

## 变更

首次初始化在账户的 `<Documents>/maohao-harness` 目录下创建默认工作区，替代原来的 `<Documents>/deepseek-harness`。只有从未初始化过默认工作区的注册表会走到新路径：已经初始化过的安装继续使用其持久化的 `<Documents>/deepseek-harness/default-workspace` 条目与目录，不做任何改动——工作区注册表持久化路径而非重新推导（[default-directory](../../../../packages/api/workspace-controller/src/default-directory.ts)）。

## 迁移

1. 已有安装无需任何操作：下次冷启动仍按旧路径解析持久化的默认工作区。在工作区列表确认默认行仍打开 `Documents\deepseek-harness\default-workspace` 即可。
2. 全新安装（或账户注册表被重置）首次使用时创建 `Documents\maohao-harness\default-workspace`。首次登录后确认默认工作区行打开的是该路径。
3. 注册表被重置且旧目录仍存在的机器上会出现新旧两个目录，只有新目录被注册；若工作区列表没有行指向旧目录，可手动删除闲置的 `deepseek-harness` 目录。
