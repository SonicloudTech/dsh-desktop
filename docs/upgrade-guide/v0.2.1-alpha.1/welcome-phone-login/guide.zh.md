---
kind: upgrade-guide
description: "组合挂载 phone-login 时，桌面欢迎窗口只提供手机号短信登录；已存账号或 API Key 不再直接进入工作区。"
---

# 桌面欢迎页仅提供手机号登录

[English](guide.md) | 中文

## 变更

Web 组合现在挂载 `phone-login` 与 `api-phone-login`；只要宿主提供 `phoneLogin` 命名空间，桌面欢迎窗口即以手机号短信页替换账号/API Key 页。已存储的 DeepSeek 账号或 API Key 不再在冷启动直接进入工作区：手机号页会一直显示，直到手机登录态有效且语音鼠标在线。未挂载这两行的宿主保持原有欢迎页不变（[phone-login](../../../../packages/credentials/phone-login/README.zh.md)）。

验证码在真实短信服务商接入 `SmsSender` 接缝之前来自部署配置（默认 `123456`）。首次校验成功会在 `phone-login/session` 凭据键存储登录态，`sessionDays`（默认 30）天内有效。

## 迁移

1. 保留手机号登录无需操作：两行随 `@deepseek-ai/dsh-web-app` 交付。在下次桌面冷启动确认：欢迎窗口显示手机号表单，配置的验证码可登录。
2. 要恢复账号/API Key 欢迎页，从 `@deepseek-ai/dsh-web-app` 的 `cordis.patch.yml` 移除 `phone-login` 与 `api-phone-login` 两行（或在 profile patch 中以 `disabled` 覆盖），然后重启。确认欢迎窗口重新显示登录与 API Key 页。
3. 向团队之外交付构建前，在 `phone-login` 行配置部署键（`fixedCode`、`codeLength`、`sessionDays`、`resendCooldownSeconds`、`codeTtlMinutes`、`maxAttempts`、`lockMinutes`）；默认值是仓库公开值。
