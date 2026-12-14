---
description: "Phone-login Remote namespace: masked session read, code request, verification, and sign-out over authenticated RPC."
kind: "package-reference"
---

# @deepseek-ai/dsh-api-phone-login-controller

English | [中文](README.zh.md)

## Summary

The `phoneLogin` Remote namespace serves the desktop welcome bridge and the settings page: `state` reads the whole login state (masked session plus the last end reason), `requestCode` and `verify` drive the fixed-code flow, `signOut` closes the session, and `watch` streams every login-state transition (load, verification, lazy expiry, sign-out) as whole-set snapshot frames so the settings page and sidebar follow live.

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

Mounted beside [phone-login](../../credentials/phone-login/README.md) in the composition the welcome gate ships with; no configuration. Callers reach the namespace through the gateway (`/api/phoneLogin/<method>`); the wire types live in `./types` and carry only masked phone numbers.

<a id="understand-the-implementation"></a>
## Understand the implementation

`PhoneLoginController` (in `src/index.ts`) extends `TypertRemoteService`, injects `ctx.phoneLogin`, and maps the service onto the wire types in `src/types.ts`: expected-flow failures (cooldown, wrong code, lockout) travel as result objects so the login form renders remaining attempts, not as transport errors. `state` awaits the persisted-session load before answering.

<a id="further-exploration"></a>
## Further Exploration

- [phone-login](../../credentials/phone-login/README.md) — the service and its verification rules.
- [API Gateway reference](../../../docs/api-gateway.md) — how Remote namespaces are invoked end to end.

<a id="model-experience"></a>
## Model Experience

None, as the namespace transports login operations that never reach a model request.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Frames repeat on rapid transitions**: two transitions landing between reads coalesce into one frame; frames are whole-set snapshots, so nothing is lost.



<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
