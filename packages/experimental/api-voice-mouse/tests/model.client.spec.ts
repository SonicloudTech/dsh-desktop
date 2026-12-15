import { describe, expect, it, vi } from 'vitest'
import { ClientVoiceMouseModel } from '../src/client/model.ts'

describe('ClientVoiceMouseModel', () => {
  it('starts empty and replaces the whole set per frame', () => {
    const model = new ClientVoiceMouseModel()
    expect(model.getSnapshot()).toEqual({ devices: [], provisioning: [], dpiOptions: [], textSelection: { supported: false, enabled: false, signedIn: false, mode: 'auto', pinnedFrom: 'auto', translationTo: '', autoTranslate: false } })
    model.replaced({
      devices: [{ id: 'D1', sn: 'SN1', battery: 80, mode: 'BLE', dpi: null }],
      provisioning: [{ half: 'model', state: 'failed', detail: '占位 key' }],
      dpiOptions: [800],
      textSelection: { supported: true, enabled: true, signedIn: true, mode: 'auto', pinnedFrom: 'auto', translationTo: '', autoTranslate: false },
    })
    expect(model.getSnapshot().devices).toHaveLength(1)
    expect(model.getSnapshot().error).toBeUndefined()
  })

  it('keeps one identity-stable snapshot between mutations', () => {
    const model = new ClientVoiceMouseModel()
    const first = model.getSnapshot()
    const second = model.getSnapshot()
    expect(second).toBe(first)
    model.replaced({ devices: [], provisioning: [], dpiOptions: [], textSelection: { supported: true, enabled: true, signedIn: true, mode: 'auto', pinnedFrom: 'auto', translationTo: '', autoTranslate: false } })
    expect(model.getSnapshot()).not.toBe(first)
  })

  it('notifies subscribers on replacement and failure', () => {
    const model = new ClientVoiceMouseModel()
    const listener = vi.fn()
    model.subscribe(listener)
    model.replaced({ devices: [], provisioning: [], dpiOptions: [], textSelection: { supported: true, enabled: true, signedIn: true, mode: 'auto', pinnedFrom: 'auto', translationTo: '', autoTranslate: false } })
    expect(listener).toHaveBeenCalledTimes(1)
    model.failed('carrier ended')
    expect(listener).toHaveBeenCalledTimes(2)
    expect(model.getSnapshot()).toMatchObject({ devices: [], error: 'carrier ended' })
  })

  it('carries the AI-key intent through replacement and clears it on failure', () => {
    const model = new ClientVoiceMouseModel()
    const intent = { seq: 1, text: '你好', sn: 'SN1', at: 123 }
    model.replaced({ devices: [], provisioning: [], dpiOptions: [], aiIntent: intent, textSelection: { supported: true, enabled: true, signedIn: true, mode: 'auto', pinnedFrom: 'auto', translationTo: '', autoTranslate: false } })
    expect(model.getSnapshot().aiIntent).toEqual(intent)
    model.replaced({ devices: [], provisioning: [], dpiOptions: [], textSelection: { supported: true, enabled: true, signedIn: true, mode: 'auto', pinnedFrom: 'auto', translationTo: '', autoTranslate: false } })
    expect(model.getSnapshot().aiIntent).toBeUndefined()
    model.replaced({ devices: [], provisioning: [], dpiOptions: [], aiIntent: intent, textSelection: { supported: true, enabled: true, signedIn: true, mode: 'auto', pinnedFrom: 'auto', translationTo: '', autoTranslate: false } })
    model.failed('carrier ended')
    expect(model.getSnapshot().aiIntent).toBeUndefined()
  })
})
