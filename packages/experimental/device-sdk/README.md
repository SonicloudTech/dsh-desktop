---
description: "Load the vendored Shengyun mouse SDK payload with CRT preload and typed koffi bindings."
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-device-sdk

English | [中文](README.zh.md)

## Summary

Use the mouse SDK to receive button events and audio, recognize speech and type text into the focused window. The loaders prepare the native dependencies before opening each binding.

Get the mouse SDK binaries from [SonicloudTech/mouse-sdk](https://github.com/SonicloudTech/mouse-sdk). Place the Windows libraries in `deps/lib` or the macOS Apple silicon libraries in `deps/lib/darwin`.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Call `loadUmouse()`, `loadAsr()`, or `loadTyper()` and construct the returned class. Off-win32 hosts and missing payloads fail loud with distinct messages. The loaders are the only supported entry; importing the bindings directly bypasses the CRT preload and can crash AsrTools on machines with an older System32 runtime.

```ts
import { loadUmouse } from '@deepseek-ai/dsh-experimental-device-sdk'

const { UMouseSdk } = loadUmouse()
const sdk = new UMouseSdk()
sdk.on('connected', (sn, mode) => console.log(sn, mode))
sdk.setDeviceLimit(null, 8)
sdk.start(1)
```

Shutdown follows the vendor contract owned by the caller: unregister callbacks, let the event loop drain in-flight deliveries, then stop/destroy.

<a id="understand-the-implementation"></a>
## Understand the implementation

`crt.ts` preloads the bundled VC runtime by absolute path before any vendor DLL loads, because the default DLL search order visits System32 first and a stale test CRT there crashes AsrTools at `atr_create`. `paths.ts` resolves the payload directories and prepends the payload to `PATH` for indirect-dependency resolution (FFmpeg, CRT). `types.ts` declares the typed binding surface, including the threading contract: every event callback fires on the SDK's internal dispatch thread and must not block. The binding file comments in `deps/bindings/*.cjs` are the complete vendor API reference and stay in the vendor's own words.

<a id="model-experience"></a>
## Model Experience

None, as the package only loads the vendor libraries and declares their typed binding surface; nothing it exports reaches a model request.

#### KV Cache effect

No effect; the package participates in no model request.

## Known Limitations and Deferred Work

- **Payload platforms are win32-x64 and darwin-arm64**; every darwin dylib (uMouseSdk, FFmpeg, typer) targets macOS 14+, and Electron 44 itself needs macOS 13, so darwin builds run on macOS 14 or later.
- **FFmpeg ships as dynamic LGPLv2.1 linkage**: redistributions must keep it dynamic and include the license text.
- **The screentool screenshot binding is not shipped yet.**
- **Loader internals accept platform/filesystem/prepare seams** so non-win32 CI exercises every guard branch.

-----

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
