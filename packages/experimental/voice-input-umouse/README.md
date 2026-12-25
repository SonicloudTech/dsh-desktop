---
description: "Shengyun voice mouse orchestration: device table, SN-driven model provisioning through the harness chat gateway, and vendor-library teardown."
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-voice-input-umouse

English | [中文](README.zh.md)

## Summary

Use a compatible mouse on Windows or macOS to dictate text, translate speech and start a chat. A device lock lets one host handle button presses at a time, preventing duplicate typing. After sign-in, the host loads the models available to the device and uses the same session for speech recognition and selection translation.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount through the umouse bundle profile. The plugin runs on Windows and macOS and waits for the device lock if another process holds it. Configuration is deployment-level (cordis.yml): `dpiMap` (DPI value → firmware gear byte, mainstream-firmware defaults), `deviceLimit` (1–8), and local overrides `models`, `apiKey` (secret; replaces the login token for gateway testing), and `baseURL` (gateway origin). SN catalog loading is `snModels` (`off` | `route` | `gateway`; the shipped bundle seeds `gateway`, projecting the login-entitled catalog as the `sn-gateway` pi-ai card, dropping `snGatewayExclude` ids and requesting `snGatewayMaxTokens` as the per-run output ceiling). User-level settings (recognition language, translation source and target, M-key bindings — provider language codes such as `zh`/`en`) live in the settings service and arrive with the client UI.

Selection translation requires an active phone login and an enabled selection preference. The Host checks both before obtaining a voice token and again before sending the text, including on the single authentication retry. If ScreenTool reports a Word result with no document bytes, the Host reports `word-failed` with code `empty_payload` and skips the file write.

<a id="understand-the-implementation"></a>
## Understand the implementation

`lock.ts` carries `{pid, heartbeat}` in `$DSH_HOME/umouse.lock`; a live owner refreshes every 5 s and a heartbeat older than 30 s lets a later process take over a crashed owner. `device.ts` classifies serial numbers (transient `usb-…`/`ble-…` identities are not SNs) and dedups pairing warnings per device for ten minutes. `cloud-config.ts` runs the two halves independently — one failing never aborts the other — with the model half dormant (`undefined`) while no session exists; the login-transition watcher re-runs provisioning for every SN already seen. `umouse-provider.ts` registers the `umouse` route with an OpenAI chat adapter (`openai-adapter.ts`) over the harness `api/chat/completions` SSE gateway: the bearer token resolves per request, tool traffic maps onto OpenAI tools/tool_calls, and the frame loop reads to EOF because the billing frame follows the first `[DONE]`. `shutdown.ts` orders teardown as detach → 50 ms drain → close, tolerating per-handle errors.

<a id="model-experience"></a>
## Model Experience

None, as the plugin types the speech provider’s translation into the focused window and contacts the chat model only for a separate chat request.

#### KV Cache effect

Translating speech leaves the chat prompt and its KV cache unchanged.

## Known Limitations and Deferred Work

- **Not signed in keeps the current route**: without a phone-login session the model half reports failure and retries on the login transition; a deployment `apiKey`/`baseURL`/`models` override can serve the route meanwhile.
- **A successful provisioning always re-points the default model** at the catalog's first entry — including over a manual selection made on another route; the factory default is `deepseek-official`, which channel users cannot authenticate.
- **The route is text-only**: images ride as text-model placeholders; per-SN recognition-credential provisioning (`fetchAsrConfig`) stays deferred — the open-platform voice token already carries recognition auth.
- **Gateway errors surface verbatim**: balance exhaustion (error_code 1002) and model-missing (1001) map onto quota and model-not-found errors with the server's copy.

-----

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

Real-device smoke: `DSH_UMOUSE_VERBOSE=1 pnpm dsh web --patch <overlay>` mirrors every plugin log line to the process console; the overlay carries optional `apiKey`/`baseURL` overrides. The login-transition watch registers through dynamic injection, so it attaches whenever the phone-login service mounts regardless of composition order.

</details>
