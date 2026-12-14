import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { ActiveVoiceMouseService, VoiceMouseService } from '../src/mouse-service'
import type { VoiceMouseState } from '../src/mouse-service'
import type { VoiceMouseVoice } from '../src/voice-live'

function voice(overrides: Partial<VoiceMouseVoice> = {}): VoiceMouseVoice {
  return { phase: 'idle', seq: 0, mode: 'typing', interim: '', finalText: '', sourceText: '', position: 'bottom-right', permissionDenied: false, ...overrides }
}

function service(
  state: VoiceMouseState,
  dispatchDpi: (sn: string, dpi: number) => void = () => {},
  positionOf?: () => 'bottom-right' | 'bottom-center',
): ActiveVoiceMouseService {
  return new ActiveVoiceMouseService(new Context(), state, dispatchDpi, positionOf)
}

describe('ActiveVoiceMouseService', () => {
  it('refuses direct instantiation of the abstract seam', () => {
    // Reflect.construct reaches the abstract constructor at runtime without
    // the compile-time abstract instantiation the direct `new` would be.
    expect(() => { Reflect.construct(VoiceMouseService, [new Context()]) }).toThrow('owns the ctx.voiceMouse implementation')
  })

  it('returns detached snapshot copies per read', () => {
    const state: VoiceMouseState = {
      devices: [{ id: 'D1', sn: 'SN1', battery: 80, mode: 'BLE', dpi: null }],
      provisioning: [{ half: 'model', state: 'ok', detail: '已自动配置' }],
      dpiOptions: [800, 1600],
      voice: voice({ phase: 'listening', interim: '你好' }),
    }
    const svc = service(state)
    const first = svc.getSnapshot()
    state.devices[0]!.battery = 10
    state.voice.interim = '你好呀'
    expect(first.devices[0]!.battery).toBe(80)
    expect(first.voice.interim).toBe('你好')
    expect(svc.getSnapshot().devices[0]!.battery).toBe(10)
    expect(svc.getSnapshot().voice.interim).toBe('你好呀')
  })

  it('reads the bubble position live per snapshot, over the state field', () => {
    let position: 'bottom-right' | 'bottom-center' = 'bottom-right'
    const svc = service({ devices: [], provisioning: [], dpiOptions: [], voice: voice() }, undefined, () => position)
    expect(svc.getSnapshot().voice.position).toBe('bottom-right')
    position = 'bottom-center'
    expect(svc.getSnapshot().voice.position).toBe('bottom-center')
  })

  it('copies the ai-key wake into every snapshot and omits it until published', () => {
    const state: VoiceMouseState = { devices: [], provisioning: [], dpiOptions: [], voice: voice() }
    const svc = service(state)
    expect(svc.getSnapshot().aiWake).toBeUndefined()
    state.aiWake = { seq: 3, at: 1_000 }
    const snapshot = svc.getSnapshot()
    expect(snapshot.aiWake).toEqual({ seq: 3, at: 1_000 })
    state.aiWake!.seq = 4
    // A held snapshot's copy stays at its published value; the next read sees the live one.
    expect(snapshot.aiWake).toEqual({ seq: 3, at: 1_000 })
    expect(svc.getSnapshot().aiWake).toEqual({ seq: 4, at: 1_000 })
  })

  it('notifies subscribers on change and stops after unsubscribe', () => {
    const listener = vi.fn()
    const svc = service({ devices: [], provisioning: [], dpiOptions: [], voice: voice() })
    const unsubscribe = svc.subscribe(listener)
    svc.changed()
    expect(listener).toHaveBeenCalledTimes(1)
    unsubscribe()
    svc.changed()
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('dispatches DPI through the injected callback', () => {
    const dispatchDpi = vi.fn()
    const svc = service({ devices: [], provisioning: [], dpiOptions: [], voice: voice() }, dispatchDpi)
    svc.setDpi('SN1', 1600)
    expect(dispatchDpi).toHaveBeenCalledWith('SN1', 1600)
  })
})
