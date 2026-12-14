<div align="center">

<img src="apps/desktop/resources/icon.png" alt="DSH Mouse" width="128">

# DSH Mouse

**A mouse that understands you: voice typing, voice translation, and an AI agent — on the keys.**

Shengyun voice mouse × DSH agent desktop client

English · [简体中文](README.md)

</div>

---

DSH Mouse is a hardware-plus-client voice productivity product. The smart voice mouse puts voice typing, translation, and AI conversations on physical keys; the desktop client — the source code in this repository — runs on the DSH agent harness and handles speech-to-text delivery, AI conversations, device management, and credits. Sign in with a phone number and it works: no model or API-key setup.

| Part | What it is | What it does |
| --- | --- | --- |
| Smart voice mouse | Wireless mouse with a voice key, an AI key, an M key, and a DPI key; USB receiver or Bluetooth | Physical entry to voice typing, translation, and AI, plus everyday pointing |
| DSH desktop client | Windows and macOS app (this repository) | Speech-to-text delivery, translation, AI agent conversations, My Devices, credits and billing |
| Account and credits | Phone-number SMS login | Device registration, model catalog sync, usage billed in credits (1 credit = 100,000 tokens) |

## Highlights

- **Voice typing** — hold the voice key and speak; text lands live wherever the cursor is, in any app. A floating bubble shows recognition progress while you speak; automatic punctuation is optional.
- **Voice translation** — speak your language, and the translation is typed into the target field. Eleven languages: Chinese, English, Japanese, Korean, Cantonese, Russian, Spanish, Italian, French, German, Portuguese.
- **AI key** — hold it, speak a request, and the client window pops up with your words in the composer; press Enter to send. The agent behind it does more than chat: it reads and writes files in a workspace, runs commands, fetches web pages, and produces documents you can preview in the client.
- **My Devices** — key actions, DPI, recognition language, and bubble position are saved per mouse; live battery level; several mice of the same model can be attached at once (default limit 8).
- **Sign in and go** — every credit spent is itemized, with usage trends by period and model.

## Keys

| Key | Function |
| --- | --- |
| Voice key (front side) | Hold to speak; releases to type. Defaults to voice typing, switchable to voice translation |
| AI key (behind the wheel) | Hold to speak into an AI conversation; a light tap wakes the client window |
| M key (side) | Custom action: Enter, copy, paste last result, voice input, voice translation, disabled |
| DPI key | Four gears: 800, 1200, 1600, 2400 |
| Left, right, wheel | Everyday pointing |

Connects via USB receiver or Bluetooth; battery level shows in the client.

## About DSH

The desktop client is built on [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (`dsh`, MIT), an open-source everything-is-a-plugin agent harness, reusing its runtime for sessions and context, tool calls, subtasks, and background or scheduled jobs. This repository is a public source snapshot of the DSH Mouse product fork, without internal history, and is not affiliated with DeepSeek.

## Requirements

- Windows 10 or later (x64), or macOS on Apple silicon.
- Speech, translation, and AI features need network access; the client requires a paired DSH mouse.
- The vendor voice-mouse SDK binaries (`packages/experimental/device-sdk/deps/lib/`) are not redistributed here; fetch them from [SonicloudTech/mouse-sdk](https://github.com/SonicloudTech/mouse-sdk) and place them in that directory.

## Build from source

```sh
git clone https://github.com/SonicloudTech/dsh-desktop.git
cd dsh-desktop
pnpm install          # Node ^22.19 or >=24
pnpm run build
pnpm run dev:desktop
```

Published as a source snapshot. Voice and device features depend on the SDK binaries from [SonicloudTech/mouse-sdk](https://github.com/SonicloudTech/mouse-sdk) (placed under `packages/experimental/device-sdk/deps/lib/`) plus a Shengyun account and gateway, so full verification needs a machine with the runtime environment and hardware.

## License

[MIT](LICENSE). The upstream DeepSeek Harness copyright notice and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) are preserved.

---

DSH Mouse ｜ DSH mouse ｜ Shengyun voice mouse ｜ AI mouse ｜ voice typing ｜ voice translation ｜ speech to text ｜ AI agent
