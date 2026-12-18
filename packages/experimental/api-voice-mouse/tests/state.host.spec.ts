import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { ActiveVoiceMouseService } from '@deepseek-ai/dsh-experimental-voice-input-umouse'
import type { VoiceMouseState, VoiceMouseVoice } from '@deepseek-ai/dsh-experimental-voice-input-umouse'
import { VoiceMouseController } from '../src/index.ts'

describe('VoiceMouseController.state', () => {
  it('returns the current projection without the stream frame tag', () => {
    const voice: VoiceMouseVoice = {
      phase: 'idle', seq: 0, mode: 'typing', interim: '', finalText: '', sourceText: '', position: 'bottom-right', permissionDenied: false,
    }
    const state: VoiceMouseState = {
      devices: [{ id: 'D1', sn: 'SN1', battery: 80, mode: 'USB', dpi: null }],
      provisioning: [],
      dpiOptions: [800, 1200],
      voice: { ...voice },
    }
    const ctx = new Context()
    new ActiveVoiceMouseService(ctx, state, () => {})
    const controller = new VoiceMouseController(ctx, {})
    expect(controller.state()).toEqual({
      devices: [{ id: 'D1', sn: 'SN1', battery: 80, mode: 'USB', dpi: null }],
      provisioning: [],
      dpiOptions: [800, 1200],
      voice: { ...voice },
      textSelection: { supported: false, enabled: false, signedIn: false, mode: 'auto', pinnedFrom: 'auto', translationTo: '', autoTranslate: false },
    })
  })

  it('carries the ai-key wake alongside the frame fields', () => {
    const voice: VoiceMouseVoice = {
      phase: 'idle', seq: 0, mode: 'typing', interim: '', finalText: '', sourceText: '', position: 'bottom-right', permissionDenied: false,
    }
    const state: VoiceMouseState = {
      devices: [],
      provisioning: [],
      dpiOptions: [],
      voice: { ...voice },
      aiWake: { seq: 7, at: 1_000 },
      linkWake: { seq: 3, at: 2_000, url: 'https://example.com/' },
    }
    const ctx = new Context()
    new ActiveVoiceMouseService(ctx, state, () => {})
    const controller = new VoiceMouseController(ctx, {})
    expect(controller.state().aiWake).toEqual({ seq: 7, at: 1_000 })
    expect(controller.state().linkWake).toEqual({ seq: 3, at: 2_000, url: 'https://example.com/' })
  })

  it('carries word progress and host notices as detached copies', () => {
    const voice: VoiceMouseVoice = {
      phase: 'idle', seq: 0, mode: 'typing', interim: '', finalText: '', sourceText: '', position: 'bottom-right', permissionDenied: false,
    }
    const state: VoiceMouseState = {
      devices: [], provisioning: [], dpiOptions: [], voice: { ...voice },
      wordProgress: { seq: 5, at: 9_000, phase: 'done', path: 'C:/tmp/t.docx', filename: 't.docx', saveDir: 'C:/dest' },
      notice: { seq: 2, at: 3_000, kind: 'signin-required' },
    }
    const ctx = new Context()
    new ActiveVoiceMouseService(ctx, state, () => {})
    const controller = new VoiceMouseController(ctx, {})
    const read = controller.state()
    expect(read.wordProgress).toEqual({ seq: 5, at: 9_000, phase: 'done', path: 'C:/tmp/t.docx', filename: 't.docx', saveDir: 'C:/dest' })
    expect(read.notice).toEqual({ seq: 2, at: 3_000, kind: 'signin-required' })
    // Detached copies: two reads agree in value but never share the object.
    const first = controller.state().wordProgress
    const second = controller.state().wordProgress
    expect(second).toEqual(first)
    expect(second).not.toBe(first)
  })

  it('carries the injected permission verdict in the state read', () => {
    const voice: VoiceMouseVoice = {
      phase: 'idle', seq: 0, mode: 'typing', interim: '', finalText: '', sourceText: '', position: 'bottom-right', permissionDenied: false,
    }
    const ctx = new Context()
    const service = new ActiveVoiceMouseService(ctx, {
      devices: [], provisioning: [], dpiOptions: [], voice: { ...voice }, injectionPermitted: false,
    }, () => {})
    const controller = new VoiceMouseController(ctx, {})
    expect(controller.state().injectionPermitted).toBe(false)
    expect(service.getSnapshot().injectionPermitted).toBe(false)
  })
})

describe('VoiceMouseController.probeInjection', () => {
  const voice = (): VoiceMouseVoice => ({
    phase: 'idle', seq: 0, mode: 'typing', interim: '', finalText: '', sourceText: '', position: 'bottom-right', permissionDenied: false,
  })

  it('probes through the service and reports the fresh verdict into the state', () => {
    const state: VoiceMouseState = { devices: [], provisioning: [], dpiOptions: [], voice: voice(), injectionPermitted: false }
    const ctx = new Context()
    const service = new ActiveVoiceMouseService(ctx, state, () => {}, undefined, () => true)
    const controller = new VoiceMouseController(ctx, {})
    expect(controller.probeInjection()).toEqual({ injectionPermitted: true })
    // The fresh verdict also lands in the shared state and the next snapshot.
    expect(state.injectionPermitted).toBe(true)
    expect(service.getSnapshot().injectionPermitted).toBe(true)
  })

  it('reads false when no probe is wired', () => {
    const ctx = new Context()
    new ActiveVoiceMouseService(ctx, { devices: [], provisioning: [], dpiOptions: [], voice: voice() }, () => {})
    const controller = new VoiceMouseController(ctx, {})
    expect(controller.probeInjection()).toEqual({ injectionPermitted: false })
  })
})

describe('VoiceMouseController.textSelection', () => {
  it('carries the live 划词 state and translates through the service', async () => {
    const voice: VoiceMouseVoice = {
      phase: 'idle', seq: 0, mode: 'typing', interim: '', finalText: '', sourceText: '', position: 'bottom-right', permissionDenied: false,
    }
    const state: VoiceMouseState = { devices: [], provisioning: [], dpiOptions: [], voice: { ...voice } }
    const ctx = new Context()
    new ActiveVoiceMouseService(ctx, state, () => {}, undefined, undefined, undefined,
      () => ({ supported: true, enabled: true, signedIn: true, mode: 'pinned', pinnedFrom: 'auto', translationTo: 'en', autoTranslate: true }),
      (text, from, to) => Promise.resolve(`${from}>${to}:${text}`))
    const controller = new VoiceMouseController(ctx, {})
    expect(controller.state().textSelection).toEqual({ supported: true, enabled: true, signedIn: true, mode: 'pinned', pinnedFrom: 'auto', translationTo: 'en', autoTranslate: true })
    await expect(controller.textSelectionTranslate({ text: '你好', from: 'auto', to: 'en' })).resolves.toEqual({ resultText: 'auto>en:你好' })
  })

  it('rejects through the default dispatch when none is wired', async () => {
    const voice: VoiceMouseVoice = {
      phase: 'idle', seq: 0, mode: 'typing', interim: '', finalText: '', sourceText: '', position: 'bottom-right', permissionDenied: false,
    }
    const state: VoiceMouseState = { devices: [], provisioning: [], dpiOptions: [], voice: { ...voice } }
    const ctx = new Context()
    const svc = new ActiveVoiceMouseService(ctx, state, () => {})
    await expect(svc.translateText('a', 'zh', 'en')).rejects.toThrow('翻译服务未接线')
  })

  it('rejects when the translate dispatch rejects', async () => {
    const voice: VoiceMouseVoice = {
      phase: 'idle', seq: 0, mode: 'typing', interim: '', finalText: '', sourceText: '', position: 'bottom-right', permissionDenied: false,
    }
    const state: VoiceMouseState = { devices: [], provisioning: [], dpiOptions: [], voice: { ...voice } }
    const ctx = new Context()
    new ActiveVoiceMouseService(ctx, state, () => {}, undefined, undefined, undefined,
      undefined, () => Promise.reject(new Error('认证错误')))
    const controller = new VoiceMouseController(ctx, {})
    await expect(controller.textSelectionTranslate({ text: 'a', from: 'zh', to: 'en' })).rejects.toThrow('认证错误')
  })
})
