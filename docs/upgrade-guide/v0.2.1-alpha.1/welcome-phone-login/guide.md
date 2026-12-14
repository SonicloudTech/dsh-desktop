---
kind: upgrade-guide
description: "The desktop welcome window offers phone-number SMS login only while the composition mounts phone-login; a stored account or API key no longer bypasses it."
---

# Desktop welcome offers phone login only

English | [中文](guide.zh.md)

## Change

The Web composition now mounts `phone-login` and `api-phone-login`, and the desktop welcome window replaces its account/API-key pages with a phone-number SMS page whenever the Host serves the `phoneLogin` namespace. A stored DeepSeek account or API key no longer opens the workspace directly at cold start: the phone page shows until a phone session is valid and a voice mouse is online. Hosts that do not mount the two rows keep the previous welcome unchanged ([phone-login](../../../../packages/credentials/phone-login/README.md)).

The verification code is deployment configuration (default `123456`) until a real SMS provider lands behind the `SmsSender` seam. The first successful verification stores a session record at the `phone-login/session` credential key, honored for `sessionDays` (default 30).

## Migration

1. Do nothing to keep phone login: the rows ship in `@deepseek-ai/dsh-web-app`. Confirm at the next desktop cold start: the welcome window shows the phone form, and the configured code signs in.
2. To restore the account/API-key welcome, remove the `phone-login` and `api-phone-login` rows from `@deepseek-ai/dsh-web-app`'s `cordis.patch.yml` (or override them with `disabled` in a profile patch), then restart. Confirm the welcome window shows the sign-in and API-key pages again.
3. Configure the deployment keys in the `phone-login` row (`fixedCode`, `codeLength`, `sessionDays`, `resendCooldownSeconds`, `codeTtlMinutes`, `maxAttempts`, `lockMinutes`) before handing the build to anyone outside the team; the defaults are public repository values.
