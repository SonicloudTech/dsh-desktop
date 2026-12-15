import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { ActiveVoiceMouseService } from '@deepseek-ai/dsh-experimental-voice-input-umouse'
import type { VoiceMouseState, VoiceMouseVoice } from '@deepseek-ai/dsh-experimental-voice-input-umouse'
import { streamVoiceMouse } from '../src/observe.ts'

const idleVoice: VoiceMouseVoice = {
  phase: 'idle', seq: 0, mode: 'typing', interim: '', finalText: '', sourceText: '', position: 'bottom-right', permissionDenied: false,
}

function harness(): { svc: ActiveVoiceMouseService; state: VoiceMouseState } {
  const state: VoiceMouseState = { devices: [], provisioning: [], dpiOptions: [], voice: { ...idleVoice } }
  const svc = new ActiveVoiceMouseService(new Context(), state, () => {})
  return { svc, state }
}

/** Pull frames until one arrives, then pause the generator. */
async function take<T>(iterator: AsyncIterator<T>): Promise<T> {
  const next = await iterator.next()
  if (next.done) throw new Error('stream ended unexpectedly')
  return next.value
}

describe('streamVoiceMouse', () => {
  it('yields the opening snapshot and one frame per change', async () => {
    const { svc, state } = harness()
    const abort = new AbortController()
    const iterator = streamVoiceMouse(svc, abort.signal)[Symbol.asyncIterator]()
    const opening = await take(iterator)
    expect(opening).toEqual({ type: 'snapshot', devices: [], provisioning: [], dpiOptions: [], voice: { ...idleVoice }, textSelection: { supported: false, enabled: false, signedIn: false, mode: 'auto', pinnedFrom: 'auto', translationTo: '', autoTranslate: false } })
    state.devices.push({ id: 'D1', sn: 'SN1', battery: 80, mode: 'BLE', dpi: null })
    svc.changed()
    const updated = await take(iterator)
    expect(updated.devices).toHaveLength(1)
    abort.abort()
    await iterator.return?.()
  })

  it('does not lose a change that arrives while a frame is being consumed', async () => {
    const { svc, state } = harness()
    const abort = new AbortController()
    const iterator = streamVoiceMouse(svc, abort.signal)[Symbol.asyncIterator]()
    await take(iterator)
    // The change fires after the first frame resolved but before the next
    // wait parks — the dirty flag must carry it into the next frame.
    state.provisioning.push({ half: 'asr', state: 'ok', detail: '已自动配置' })
    svc.changed()
    const frame = await take(iterator)
    expect(frame.provisioning).toEqual([{ half: 'asr', state: 'ok', detail: '已自动配置' }])
    abort.abort()
    await iterator.return?.()
  })

  it('stops observing on abort', async () => {
    const { svc } = harness()
    const abort = new AbortController()
    const iterator = streamVoiceMouse(svc, abort.signal)[Symbol.asyncIterator]()
    await take(iterator)
    abort.abort()
    const done = await iterator.next()
    expect(done.done).toBe(true)
  })
})
