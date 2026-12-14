---
description: "Voice-mouse settings section and toolbar chip: device carousel, per-device preferences, and DPI dispatch."
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-client-ui-settings-voice-mouse

English | [中文](README.zh.md)

## Summary

The browser face of the voice mouse: a toolbar chip shows live connection state beside the conversation input, and the Settings "My Devices" section renders the device carousel with per-device preferences — voice-typing language, punctuation, the translation pair, the M-key action, the voice-key mode, the AI-key action, and DPI dispatch. Preferences save per device under the namespace's `devicePrefs` entry with the global fields as the fallback layer. All copy is locale-owned; the section derives from raw events and persisted settings, never host internals.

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

Mounted in the Web composition's browser roster while the Host serves the umouse settings namespace; no configuration. The section appears in Settings between General and Models, and the chip in the conversation input rail.

<a id="understand-the-implementation"></a>
## Understand the implementation

`src/client/mount.ts` mounts the `voiceMouse` Remote contribution, holds one shared watch stream for the plugin's lifetime, and registers the `settings.section` entry while `configForms.whileServed` reports the namespace. `DeviceSettingsSection.tsx` saves per control: each edit issues one `mutate` op addressed at `devicePrefs[sn]` through the shared settings form, whose revision fence orders rapid edits and reloads Host state after a refusal. Reads merge the device's overlay over the global fields with the doc language codes (`zh`, `en`, …) plus legacy-tag normalization; the carousel derives from the watch stream's resolved rows, and the two finishes of the inline-SVG artwork alternate by slide position because the payload carries no color identity. `VoiceMouseChip.tsx` hides itself entirely while the stream has failed with no rows.

<a id="further-exploration"></a>
## Further Exploration

- [api-voice-mouse](../api-voice-mouse/README.md) — the namespace this section consumes.
- [voice-input-umouse](../voice-input-umouse/README.md) — the settings the section edits.

<a id="model-experience"></a>
## Model Experience

None, as the section edits settings and dispatches DPI without submitting anything to the Agent.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **DPI dispatch is fire-and-forget firmware-side**: the receipt covers channel admission only, mirroring the host seam.
- **Punctuation is stored, not yet applied**: the recognition engine's connect query exposes no punctuation parameter yet.
- **The AI-key chat action acknowledges the key** in logs and callbacks; opening a conversation end-to-end needs a host-to-client notification that is not wired yet.
- **Device finish is positional**: silver and graphite alternate by slide order because the payload carries no color identity.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
