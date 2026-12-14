---
description: "Voice-mouse Remote namespace: the device-table watch stream and unary state read, plus the per-device DPI dispatch."
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-api-voice-mouse

English | [中文](README.zh.md)

## Summary

The `voiceMouse` Remote namespace serves the browser settings card and the desktop welcome bridge: `watch` streams the whole device table and per-SN provisioning statuses as whole-set frames, `state` reads the same projection once for unary callers such as the login gate's mouse check, and `setDpi` dispatches one DPI value to one online device through the firmware gear map.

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

Mounted with the voice-mouse stack in the Web composition; no configuration. The browser half (`./client`) installs `ctx.voiceMouseClient` behind one reference-counted watch stream; host-only consumers call `/api/voiceMouse/<method>` directly.

<a id="understand-the-implementation"></a>
## Understand the implementation

`VoiceMouseController` (in `src/index.ts`) binds the `ctx.voiceMouse` projection to the wire: `watch` frames are whole-set replacements with no natural end, `state` answers without the stream tag for unary bridges, and a DPI dispatch rejects loud through `voice-mouse/dpi-rejected` for unmapped values, unknown serials, or failed channel writes. The client model (`src/client/`) is React-free: rows clear and carry an error only on terminal stream failure.

<a id="further-exploration"></a>
## Further Exploration

- [voice-input-umouse](../voice-input-umouse/README.md) — the device stack that owns the projection.
- [client-ui-settings-voice-mouse](../client-ui-settings-voice-mouse/README.md) — the settings card consuming the client half.

<a id="model-experience"></a>
## Model Experience

None, as the namespace streams device tables and DPI receipts without contributing model context.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Host-inert and device-absent look alike**: a missing namespace and an empty device table both read as no rows client-side; distinguishing them needs a stack-state field in the frame.
- **Serial resolution is asynchronous**: a freshly attached device appears with a null SN until its `deviceInfo` frame arrives; the online predicate is "any row with a resolved SN".

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
