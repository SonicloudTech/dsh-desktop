---
description: "Phone-number SMS login against the Shengyun backend: graphic captcha to SMS to token session, silent renewal, and token-backed reads for host consumers."
kind: "package-reference"
---

# @deepseek-ai/dsh-phone-login

English | [中文](README.zh.md)

## Summary

The phone-login service backs the desktop welcome gate: `getCaptcha` fetches a graphic captcha, `requestCode` validates the graphic answer and sends the SMS under a per-number cooldown, and `verify` exchanges the SMS code for a token session persisted as a credential record; the session silently renews while its remaining lifetime stays above half, and terminal rejections (disabled, beyond grace) end it as `expired`. Host consumers also read token-backed data through the same seam — the SN model catalog (`getSnModels`) and the live bearer token (`accessToken`) — so the token never leaves the process boundary. Views carry only masked phone numbers; logs never see a full number or a token.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount through the composition the welcome gate ships with. Configuration is deployment-level (cordis.yml): `baseURL` (Shengyun user-backend origin, no trailing slash, default `SHENGYUN_PRODUCTION_ORIGIN` = `https://harnessmaster.sonicrhino.cc`; test builds pin the test origin at packaging time via the desktop `DSH_SHENGYUN_ENV` origins table) and `resendCooldownSeconds` (default 60). The session record lives at the `phone-login/session` credential key; no user-level settings exist.

<a id="understand-the-implementation"></a>
## Understand the implementation

`ShengyunClient` (in `src/http.ts`) speaks the shared `{code,msg,data,time}` envelope: `code 1` succeeds, `0` fails, `4001` means the token died; `refreshToken` additionally reports `error_code` (1000 is transient and keeps the token; 1004 disabled and 1008 beyond grace are terminal). Every outbound request carries a `lang` response-copy header resolved per request by `shengyunLangOf` from the host locale preference — English preferences map to `en`, everything else, including no selection, stays `zh` to match the server default. `getCaptcha` is the non-JSON endpoint — a raw PNG plus a `Key` response header, base64-encoded into a data URL — and `openSignGenerate` bypasses the envelope too: its endpoint reports success as `code=0` and answers the ASR voice token with an absolute `expire_time`. `ActivePhoneLoginService` (in `src/index.ts`) holds the session: `getState` triggers short-lifetime renewal and the local-expiry grace decision, `verify` prefetches `getUserinfo` once after opening, `getSnModels` renews and retries once on token expiry with `invalid_sns` and `error_code 1003` classified as `sn-invalid`, `getAsrToken` grants the voice token (any failure reads as `undefined` so the caller falls back), and `harnessOrigin` shares the configured origin with gateway consumers. `subscribe`/`changed` notify observers of every login-state transition, driving the `phoneLogin.watch` stream.

<a id="further-exploration"></a>
## Further Exploration

- [api-phone-login](../../api/phone-login-controller/README.md) — the Remote namespace that serves these operations.
- [credentials](../credentials/README.md) — the record store behind the session.

<a id="model-experience"></a>
## Model Experience

None, as the service only maintains login and session state without contributing model context.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **The failure envelope's message field name is not documented**: `error_msg`/`msg`/`message` are all read; live backend behavior decides.
- **Mainland-China numbers only**: the predicate accepts exactly eleven digits starting 1[3-9].

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
