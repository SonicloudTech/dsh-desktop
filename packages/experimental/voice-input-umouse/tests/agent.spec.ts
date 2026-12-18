import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { showDesktopKeys, VoiceAgent, type VoiceKey } from '../src/agent'
import { SCT_ERR } from '@deepseek-ai/dsh-experimental-device-sdk'
import type { AsrSession } from '../src/asr-session.ts'
import { TypedAsrEmitter } from '../src/typed-asr-emitter.ts'
import type { Typer, UMouseSdk } from '@deepseek-ai/dsh-experimental-device-sdk'

/** One fake recognition session: typed emitter plus call recording. */
function fakeAsrSession(calls: string[]) {
  const session = new TypedAsrEmitter() as TypedAsrEmitter & AsrSession
  const startCalls: string[] = []
  session.start = (params) => {
    calls.push(`asr.start:${JSON.stringify(params)}`)
    startCalls.push(JSON.stringify(params))
    return 0
  }
  session.stop = () => { calls.push('asr.stop'); return 0 }
  session.cancel = () => { calls.push('asr.cancel'); return 0 }
  session.appendAudio = (pcm: Buffer, len?: number) => {
    calls.push(`asr.append:${len ?? pcm.length}`)
    return 0
  }
  return session
}

/** Fake vendor stack recording every call; recognition sessions come from the factory. */
function fakeStack() {
  const calls: string[] = []
  const sessions: TypedAsrEmitter[] = []
  const sdk = new EventEmitter() as unknown as UMouseSdk
  const typer = new EventEmitter() as unknown as Typer
  Object.assign(typer, {
    sessionBegin: vi.fn(() => 0),
    sessionEnd: vi.fn(() => 0),
    sessionAbort: vi.fn(() => 0),
    feedPartial: vi.fn(() => 0),
    feedFinal: vi.fn(() => 0),
    typeText: vi.fn(() => 0),
    enter: vi.fn(() => 0),
    copy: vi.fn(() => 0),
    keyTap: vi.fn(() => 0),
    pasteText: vi.fn(() => 0),
  })
  const spies = typer as unknown as Record<string, ReturnType<typeof vi.fn>>
  // Deterministic AI-hold clock: schedule queues handles, advance fires the
  // ones whose window elapsed, cancel marks them stopped.
  let clock = 0
  const timers: Array<{ due: number; fn: () => void; stopped: boolean }> = []
  const schedule = (ms: number, fn: () => void) => {
    const handle = { due: clock + ms, fn, stopped: false }
    timers.push(handle)
    return () => { handle.stopped = true }
  }
  return {
    sdk, typer, calls, spies,
    asrFactory: () => {
      const session = fakeAsrSession(calls)
      sessions.push(session)
      return session
    },
    sessions,
    schedule,
    advance: (ms: number) => {
      clock += ms
      for (const handle of timers) {
        if (!handle.stopped && handle.due <= clock) {
          handle.stopped = true
          handle.fn()
        }
      }
    },
    key: (k: string, a: string, index = 0, dev?: string) =>
      sdk.emit('message', JSON.stringify({ type: 'keyEvent', key: k, action: a, index }), dev ?? ''),
    audio: (dev = 'DEV1') => sdk.emit('audio', Buffer.from([1, 2, 3, 4]), 4, dev),
    state: (st: import('../src/asr-session.ts').AsrSessionState) => sessions.at(-1)?.dispatch('state', st),
    text: (kind: 'intermediate' | 'final', t: string, translation?: string) => sessions.at(-1)?.dispatch(kind, t, translation),
  }
}

function readyAgent(stack: ReturnType<typeof fakeStack>) {
  const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, { log: () => {}, schedule: stack.schedule }, {})
  agent.markEnginesReady()
  agent.start()
  return agent
}

describe('typing permission denial', () => {
  // The denial branch is macOS-only in the agent; the suite controls the
  // platform so it stays green on Windows hosts too.
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')
  beforeEach(() => { Object.defineProperty(process, 'platform', { value: 'darwin' }) })
  afterEach(() => { if (platform !== undefined) Object.defineProperty(process, 'platform', platform) })

  it('reports the denial after the press opens, so the tracker keeps the flag', () => {
    const stack = fakeStack()
    stack.spies.sessionBegin!.mockReturnValue(-4)
    const order: string[] = []
    const denied: Array<string | undefined> = []
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, { log: () => {} }, {
      // The production tracker resets its flag in its own onKey; the denial
      // callback must therefore land after that reset, not before it.
      onTypingPermissionDenied: (dev) => { order.push('denied'); denied.push(dev) },
    })
    agent.markEnginesReady()
    agent.start()
    stack.key('speech', 'down', 0, 'DEV1')
    expect(denied).toEqual(['DEV1'])
    // The press stays open: recognition proceeds even though typing is refused.
    stack.key('speech', 'up', 0, 'DEV1')
    stack.state('finished')
    expect(stack.spies.sessionBegin).toHaveBeenCalled()
  })

  it('recovers on the next press once the permission is granted', () => {
    const stack = fakeStack()
    stack.spies.sessionBegin!.mockReturnValueOnce(-4).mockReturnValueOnce(0)
    const denied: number[] = []
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, { log: () => {} }, {
      onTypingPermissionDenied: () => { denied.push(1) },
    })
    agent.markEnginesReady()
    agent.start()
    stack.key('speech', 'down', 0, 'DEV1')
    expect(denied).toHaveLength(1)
    stack.key('speech', 'up', 0, 'DEV1')
    stack.state('finished')
    stack.key('speech', 'down', 0, 'DEV1')
    expect(denied).toHaveLength(1)
    stack.key('speech', 'up', 0, 'DEV1')
    stack.state('finished')
  })
})

describe('volatile settings accessors', () => {
  it('re-reads language at every session start after the setting changes', () => {
    const stack = fakeStack()
    let language = 'zh'
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, {
      log: () => {},
      language: () => language,
    }, {})
    agent.markEnginesReady()
    agent.start()
    stack.key('speech', 'down', 0, 'DEV1')
    stack.key('speech', 'up', 0, 'DEV1')
    stack.state('finished')
    language = 'en'
    stack.key('speech', 'down', 0, 'DEV1')
    stack.key('speech', 'up', 0, 'DEV1')
    stack.state('finished')
    expect(stack.calls).toContainEqual(expect.stringContaining('"lang":"en"'))
    expect(stack.calls).toContainEqual(expect.stringContaining('"lang":"en"'))
  })

  it('recognizes in the translation source language on translate sessions', () => {
    const stack = fakeStack()
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, {
      log: () => {},
      translationSource: () => 'en',
      translationTarget: () => 'zh',
    }, {})
    agent.markEnginesReady()
    agent.start()
    stack.key('translation', 'down', 0, 'DEV1')
    stack.key('translation', 'up', 0, 'DEV1')
    stack.state('finished')
    expect(stack.calls).toContainEqual(expect.stringContaining('"func":"translate"'))
    expect(stack.calls).toContainEqual(expect.stringContaining('"lang":"en"'))
    expect(stack.calls).toContainEqual(expect.stringContaining('"translationSource":"en"'))
    expect(stack.calls).toContainEqual(expect.stringContaining('"translationTarget":"zh"'))
  })

  it('heals a stored equal translation pair at session start', () => {
    const stack = fakeStack()
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, {
      log: () => {},
      devicePrefs: () => ({ translationSource: 'ja', translationTarget: 'ja' }),
    }, {})
    agent.markEnginesReady()
    agent.start()
    stack.key('translation', 'down', 0, 'DEV1')
    stack.key('translation', 'up', 0, 'DEV1')
    stack.state('finished')
    expect(stack.calls).toContainEqual(expect.stringContaining('"translationSource":"ja"'))
    expect(stack.calls).toContainEqual(expect.stringContaining('"translationTarget":"zh"'))
  })

  it('re-reads key bindings at every M-key event after the setting changes', () => {
    const stack = fakeStack()
    let bindings: Record<number, 'disabled' | 'enter' | 'copy' | 'paste-last' | 'voice'> = { 1: 'disabled' }
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, {
      log: () => {},
      keyBindings: () => bindings,
    }, {})
    agent.markEnginesReady()
    agent.start()
    stack.key('m', 'down', 1, 'DEV1')
    stack.key('m', 'up', 1, 'DEV1')
    expect(stack.spies.enter).not.toHaveBeenCalled()
    bindings = { 1: 'enter' }
    stack.key('m', 'down', 1, 'DEV1')
    stack.key('m', 'up', 1, 'DEV1')
    expect(stack.spies.enter).toHaveBeenCalledTimes(1)
  })

  it('runs the desktop one-shot on M-key down with the platform key sequence', () => {
    const stack = fakeStack()
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, {
      log: () => {},
      keyBindings: () => ({ 1: 'desktop' }),
    }, {})
    agent.markEnginesReady()
    agent.start()
    stack.key('m', 'down', 1, 'DEV1')
    stack.key('m', 'up', 1, 'DEV1')
    expect(stack.spies.keyTap).toHaveBeenCalledTimes(1)
    expect(stack.spies.keyTap).toHaveBeenCalledWith(showDesktopKeys(process.platform))
    expect(stack.spies.enter).not.toHaveBeenCalled()
  })

  it('fires a one-shot action on a lone M-key up (quick click sends no firmware down)', () => {
    const stack = fakeStack()
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, {
      log: () => {},
      keyBindings: () => ({ 1: 'desktop' }),
    }, {})
    agent.markEnginesReady()
    agent.start()
    stack.key('m', 'up', 1, 'DEV1')
    expect(stack.spies.keyTap).toHaveBeenCalledTimes(1)
    expect(stack.spies.keyTap).toHaveBeenCalledWith(showDesktopKeys(process.platform))
  })

  it('runs the screenshot one-shot on M-key down', () => {
    const stack = fakeStack()
    const startCapture = vi.fn(() => SCT_ERR.OK)
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, {
      log: () => {},
      keyBindings: () => ({ 1: 'screenshot' }),
      startCapture,
    }, {})
    agent.markEnginesReady()
    agent.start()
    stack.key('m', 'down', 1, 'DEV1')
    stack.key('m', 'up', 1, 'DEV1')
    expect(startCapture).toHaveBeenCalledTimes(1)
    expect(startCapture).toHaveBeenCalledWith('mouse')
  })

  it('fires the screenshot one-shot on a lone M-key up', () => {
    const stack = fakeStack()
    const startCapture = vi.fn(() => SCT_ERR.OK)
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, {
      log: () => {},
      keyBindings: () => ({ 1: 'screenshot' }),
      startCapture,
    }, {})
    agent.markEnginesReady()
    agent.start()
    stack.key('m', 'up', 1, 'DEV1')
    expect(startCapture).toHaveBeenCalledTimes(1)
    expect(startCapture).toHaveBeenCalledWith('mouse')
  })

  it('swallows BUSY on a screenshot trigger but logs every other failure code', () => {
    const stack = fakeStack()
    const warnings: string[] = []
    const startCapture = vi.fn()
      .mockReturnValueOnce(SCT_ERR.BUSY)
      .mockReturnValueOnce(SCT_ERR.NOT_CONNECTED)
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, {
      log: (level, message) => { if (level === 1) warnings.push(message) },
      keyBindings: () => ({ 1: 'screenshot' }),
      startCapture,
    }, {})
    agent.markEnginesReady()
    agent.start()
    stack.key('m', 'down', 1, 'DEV1')
    stack.key('m', 'down', 1, 'DEV1')
    expect(warnings).toEqual([`一键截图发起失败（${SCT_ERR.NOT_CONNECTED}）`])
  })

  it('logs a failed screenshot press when no capture surface is wired', () => {
    const stack = fakeStack()
    const warnings: string[] = []
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, {
      log: (level, message) => { if (level === 1) warnings.push(message) },
      keyBindings: () => ({ 1: 'screenshot' }),
    }, {})
    agent.markEnginesReady()
    agent.start()
    stack.key('m', 'down', 1, 'DEV1')
    expect(warnings).toEqual([`一键截图发起失败（${SCT_ERR.NOT_CONNECTED}）`])
  })

  it('ignores a lone M-key up for session-typed actions', () => {
    const stack = fakeStack()
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, {
      log: () => {},
      keyBindings: () => ({ 1: 'voice' }),
    }, {})
    agent.markEnginesReady()
    agent.start()
    stack.key('m', 'up', 1, 'DEV1')
    expect(stack.spies.keyTap).not.toHaveBeenCalled()
    expect(stack.spies.sessionBegin).not.toHaveBeenCalled()
  })

  it('fires the link action on M-key down with the validated URL', () => {
    const stack = fakeStack()
    const links: Array<{ url: string; dev: string | undefined }> = []
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, {
      log: () => {},
      keyBindings: () => ({ 1: 'link' }),
      mKeyLinkTarget: () => 'https://global.example/',
    }, { onMKeyLink: (url, dev) => { links.push({ url, dev }) } })
    agent.markEnginesReady()
    agent.start()
    stack.key('m', 'down', 1, 'DEV1')
    stack.key('m', 'up', 1, 'DEV1')
    expect(links).toEqual([{ url: 'https://global.example/', dev: 'DEV1' }])
    expect(stack.spies.keyTap).not.toHaveBeenCalled()
  })

  it('fires the link action on a lone M-key up and prefers the device URL', () => {
    const stack = fakeStack()
    const urls: string[] = []
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, {
      log: () => {},
      keyBindings: () => ({ 1: 'link' }),
      mKeyLinkTarget: () => 'https://global.example/',
      devicePrefs: dev => dev === 'DEV1' ? { mKeyLinkTarget: 'https://device.example/' } : undefined,
    }, { onMKeyLink: (url) => { urls.push(url) } })
    agent.markEnginesReady()
    agent.start()
    stack.key('m', 'up', 1, 'DEV1')
    expect(urls).toEqual(['https://device.example/'])
  })

  it('drops the link action on an empty or non-http URL', () => {
    const stack = fakeStack()
    const links: string[] = []
    let url = ''
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, {
      log: () => {},
      keyBindings: () => ({ 1: 'link' }),
      mKeyLinkTarget: () => url,
    }, { onMKeyLink: (u) => { links.push(u) } })
    agent.markEnginesReady()
    agent.start()
    stack.key('m', 'down', 1, 'DEV1')
    stack.key('m', 'up', 1, 'DEV1')
    url = 'ftp://nope.example/'
    stack.key('m', 'down', 1, 'DEV1')
    stack.key('m', 'up', 1, 'DEV1')
    expect(links).toEqual([])
  })
})

describe('showDesktopKeys', () => {
  it('maps each platform to its show-desktop key sequence', () => {
    expect(showDesktopKeys('win32')).toEqual([0x5b, 0x44])
    expect(showDesktopKeys('darwin')).toEqual([0x7a])
  })
})

describe('VoiceAgent session flow', () => {
  it('runs speech down → audio → finals → up → FINISHED with typing', () => {
    const stack = fakeStack()
    const keys: Array<VoiceKey | null> = []
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, {}, { onKey: k => keys.push(k) })
    agent.markEnginesReady()
    agent.start()
    stack.key('speech', 'down', 0, 'DEV1')
    expect(stack.calls).toContainEqual(expect.stringContaining('"func":"input"'))
    stack.audio()
    stack.text('intermediate', '你好')
    stack.text('final', '你好世界。')
    stack.key('speech', 'up', 0, 'DEV1')
    expect(stack.calls).toContain('asr.stop')
    stack.state('finished')
    expect(stack.spies.feedPartial).toHaveBeenCalledWith('你好')
    expect(stack.spies.feedFinal).toHaveBeenCalledWith('你好世界。')
    expect(stack.spies.sessionEnd).toHaveBeenCalled()
    expect(keys).toEqual(['speech', null])
  })

  it('isIdle tracks the session lifecycle the typer swap gates on', () => {
    const stack = fakeStack()
    const agent = readyAgent(stack)
    expect(agent.isIdle()).toBe(true)
    stack.key('speech', 'down', 0, 'DEV1')
    expect(agent.isIdle()).toBe(false)
    stack.key('speech', 'up', 0, 'DEV1') // drain window: the session still owns the state
    expect(agent.isIdle()).toBe(false)
    stack.state('finished')
    expect(agent.isIdle()).toBe(true)
  })

  it("types each sentence's live translation as it finishes", async () => {
    const stack = fakeStack()
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, { log: () => {} }, {})
    agent.markEnginesReady()
    agent.start()
    stack.key('translation', 'down', 0, 'DEV1')
    expect(stack.calls).toContainEqual(expect.stringContaining('"func":"translate"'))
    stack.text('final', '你好', 'Hello')
    stack.text('final', '世界。', 'World.')
    expect(stack.spies.feedFinal).toHaveBeenNthCalledWith(1, 'Hello')
    expect(stack.spies.feedFinal).toHaveBeenNthCalledWith(2, 'World.')
    expect(stack.spies.typeText).not.toHaveBeenCalled()
    stack.key('translation', 'up', 0, 'DEV1')
    stack.state('finished')
    expect(stack.spies.typeText).not.toHaveBeenCalled()
    // The translation press opened a typer session; a normal finish pairs it.
    expect(stack.spies.sessionEnd).toHaveBeenCalledTimes(1)
    expect(stack.spies.sessionAbort).not.toHaveBeenCalled()
  })

  it('types the source at session end when no translation ever arrives', async () => {
    const stack = fakeStack()
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, { log: () => {} }, {})
    agent.markEnginesReady()
    agent.start()
    stack.key('translation', 'down', 0, 'DEV1')
    stack.text('final', '原文')
    stack.key('translation', 'up', 0, 'DEV1')
    stack.state('finished')
    expect(stack.spies.typeText).toHaveBeenCalledWith('原文')
    expect(stack.spies.feedFinal).not.toHaveBeenCalled()
    expect(stack.spies.sessionEnd).toHaveBeenCalledTimes(1)
  })

  it('types only the untranslated tail when earlier sentences translated', async () => {
    const stack = fakeStack()
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, { log: () => {} }, {})
    agent.markEnginesReady()
    agent.start()
    stack.key('translation', 'down', 0, 'DEV1')
    stack.text('final', '你好', 'Hello')
    stack.text('final', '收尾句子')
    stack.key('translation', 'up', 0, 'DEV1')
    stack.state('finished')
    expect(stack.spies.feedFinal).toHaveBeenCalledTimes(1)
    expect(stack.spies.typeText).toHaveBeenCalledWith('收尾句子')
    expect(stack.spies.sessionEnd).toHaveBeenCalledTimes(1)
  })

  it('flushes a failed translation\'s orphans, then rolls the typer session back', async () => {
    const stack = fakeStack()
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, { log: () => {} }, {})
    agent.markEnginesReady()
    agent.start()
    stack.key('translation', 'down', 0, 'DEV1')
    stack.text('final', '你好', 'Hello')
    stack.text('final', '没翻出来的句子')
    stack.key('translation', 'up', 0, 'DEV1')
    stack.state('failed')
    // The orphan flush runs before the rollback: typeText is stateless and
    // survives, while the feedFinal'd translation is session-scoped and rolls
    // back with the abort.
    expect(stack.spies.typeText).toHaveBeenCalledWith('没翻出来的句子')
    expect(stack.spies.sessionEnd).not.toHaveBeenCalled()
    expect(stack.spies.sessionAbort).toHaveBeenCalledTimes(1)
  })

  it('lands orphaned sentences before a re-press restarts the session', async () => {
    const stack = fakeStack()
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, { log: () => {} }, {})
    agent.markEnginesReady()
    agent.start()
    stack.key('translation', 'down', 0, 'DEV1')
    stack.text('final', '没翻出来的句子')
    stack.key('translation', 'down', 0, 'DEV1')
    expect(stack.spies.typeText).toHaveBeenCalledWith('没翻出来的句子')
    stack.text('final', '新会话', 'New session')
    expect(stack.spies.feedFinal).toHaveBeenLastCalledWith('New session')
  })

  it('rescues orphaned sentences when the session fails', async () => {
    const stack = fakeStack()
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, { log: () => {} }, {})
    agent.markEnginesReady()
    agent.start()
    stack.key('translation', 'down', 0, 'DEV1')
    stack.text('final', '断线前的句子')
    stack.key('translation', 'up', 0, 'DEV1')
    stack.state('failed')
    expect(stack.spies.typeText).toHaveBeenCalledWith('断线前的句子')
  })


  it('ignores presses before engines are ready', () => {
    const stack = fakeStack()
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, { log: () => {} }, {})
    agent.start()
    stack.key('speech', 'down')
    expect(stack.calls).toEqual([])
  })

  it('accepts the device tail during a natural drain, drops a restart\'s displaced tail, and stays silent when idle', () => {
    let now = 1000
    const stack = fakeStack()
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, { now: () => now, log: () => {} }, {})
    agent.markEnginesReady()
    agent.start()
    stack.audio()
    expect(stack.calls).toEqual([])
    // Natural ending: the drain window exists for the device's late tail.
    stack.key('speech', 'down', 0, 'DEV1')
    stack.key('speech', 'up', 0, 'DEV1')
    stack.audio()
    expect(stack.calls).toContain('asr.append:4')
    // A restart displaces the draining session: its tail must not splice in.
    stack.key('speech', 'down', 0, 'DEV1')
    stack.audio()
    expect(stack.calls.filter(c => c === 'asr.append:4')).toHaveLength(1)
    now += 400
    stack.audio()
    expect(stack.calls.filter(c => c === 'asr.append:4')).toHaveLength(2)
  })

  it('first-come-first-served: ignores another device while a session runs', () => {
    const stack = fakeStack()
    readyAgent(stack)
    stack.key('speech', 'down', 0, 'A')
    stack.key('speech', 'down', 0, 'B')
    expect(stack.calls.filter(c => c.startsWith('asr.start'))).toHaveLength(1)
    // The ignored device's key-up must not cut the owning session either.
    stack.key('speech', 'up', 0, 'B')
    expect(stack.calls).not.toContain('asr.stop')
    stack.key('speech', 'up', 0, 'A')
    expect(stack.calls).toContain('asr.stop')
  })

  it('restart-while-finishing lands the old session, cancels it, and swallows the stale terminal inside the barrier', () => {
    let now = 1000
    const stack = fakeStack()
    const seen: string[] = []
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, { now: () => now }, { onState: n => seen.push(n) })
    agent.markEnginesReady()
    agent.start()
    stack.key('speech', 'down')
    stack.key('speech', 'up')
    // Old session's late terminal arrives after the quick re-press.
    stack.key('speech', 'down')
    expect(stack.calls).toContain('asr.cancel')
    // The replaced session commits its (empty) content; nothing rolls back.
    expect(stack.spies.sessionEnd).toHaveBeenCalledTimes(1)
    expect(stack.spies.sessionAbort).not.toHaveBeenCalled()
    stack.state('cancelled') // CANCELLED echo of the aborted session, inside 300 ms
    expect(seen).not.toContain('CANCELLED')
    now += 400
    stack.state('finished') // The new session's real terminal, outside the barrier.
    expect(seen).toContain('finished')
    expect(stack.spies.sessionEnd).toHaveBeenCalledTimes(2)
  })

  it('lands the trailing hypothesis as a final when a quick re-press replaces the session', () => {
    const stack = fakeStack()
    readyAgent(stack)
    stack.key('speech', 'down', 0, 'DEV1')
    stack.text('intermediate', '帮我查一下明天天气')
    stack.key('speech', 'up', 0, 'DEV1')
    // Quick re-press inside the post-key-up drain window: the first press's
    // spoken content must land instead of dying with the cancelled connection.
    // The landing waits out the window for an in-flight final; none arrives.
    stack.key('speech', 'down', 0, 'DEV1')
    stack.advance(300)
    expect(stack.spies.feedFinal).toHaveBeenCalledWith('帮我查一下明天天气')
    expect(stack.spies.sessionEnd).toHaveBeenCalledTimes(1)
    expect(stack.spies.sessionAbort).not.toHaveBeenCalled()
    expect(stack.calls).toContain('asr.cancel')
    // The new session feeds its own text normally after the landing.
    stack.text('final', '顺便提醒我带伞')
    expect(stack.spies.feedFinal).toHaveBeenLastCalledWith('顺便提醒我带伞')
  })

  it('keeps already-typed finals and lands only the trailing hypothesis on re-press', () => {
    const stack = fakeStack()
    readyAgent(stack)
    stack.key('speech', 'down', 0, 'DEV1')
    stack.text('final', '第一句。')
    stack.text('intermediate', '第二句还没断')
    stack.key('speech', 'up', 0, 'DEV1')
    stack.key('speech', 'down', 0, 'DEV1')
    stack.advance(300)
    expect(stack.spies.feedFinal).toHaveBeenNthCalledWith(1, '第一句。')
    expect(stack.spies.feedFinal).toHaveBeenNthCalledWith(2, '第二句还没断')
    expect(stack.spies.sessionEnd).toHaveBeenCalledTimes(1)
    expect(stack.spies.sessionAbort).not.toHaveBeenCalled()
  })

  it('commits without typing an empty final when a re-press replaces a hypothesis-less session', () => {
    const stack = fakeStack()
    readyAgent(stack)
    stack.key('speech', 'down', 0, 'DEV1')
    stack.text('final', '完整句子。')
    stack.key('speech', 'up', 0, 'DEV1')
    stack.key('speech', 'down', 0, 'DEV1')
    // Only the server final typed; the landing added no empty feedFinal call.
    expect(stack.spies.feedFinal).toHaveBeenCalledTimes(1)
    expect(stack.spies.sessionEnd).toHaveBeenCalledTimes(1)
  })

  it('types an in-flight final inside the wait window and lands nothing extra at its close', () => {
    const stack = fakeStack()
    readyAgent(stack)
    stack.key('speech', 'down', 0, 'DEV1')
    stack.text('intermediate', '长句子还没断')
    stack.key('speech', 'up', 0, 'DEV1')
    stack.key('speech', 'down', 0, 'DEV1') // the trailing hypothesis opens the wait window
    // The final lands through the normal path inside the window and clears the
    // trailing hypothesis, so the window's close must not type a second copy.
    stack.text('final', '长句子终于断了。')
    expect(stack.spies.feedFinal).toHaveBeenCalledWith('长句子终于断了。')
    stack.advance(300)
    expect(stack.spies.feedFinal).toHaveBeenCalledTimes(1)
    expect(stack.spies.sessionEnd).toHaveBeenCalledTimes(1)
    expect(stack.spies.sessionAbort).not.toHaveBeenCalled()
  })

  it('starts the owed session when the waited-for terminal closes the old one', () => {
    const stack = fakeStack()
    readyAgent(stack)
    stack.key('speech', 'down', 0, 'DEV1')
    stack.text('intermediate', '等终态的句子')
    stack.key('speech', 'up', 0, 'DEV1')
    stack.key('speech', 'down', 0, 'DEV1') // the press owes a session behind the wait
    expect(stack.calls.filter(c => c.startsWith('asr.start'))).toHaveLength(1)
    // The final the old session delivered through the normal path types, then
    // its terminal closes it: the pending press starts, not a second wait.
    stack.text('final', '等终态的句子。')
    stack.state('finished')
    expect(stack.calls.filter(c => c.startsWith('asr.start'))).toHaveLength(2)
    expect(stack.spies.feedFinal).toHaveBeenCalledTimes(1)
    expect(stack.spies.sessionEnd).toHaveBeenCalledTimes(1)
    stack.advance(300) // the disarmed wait must not start another session
    expect(stack.calls.filter(c => c.startsWith('asr.start'))).toHaveLength(2)
  })

  it('a third press inside the wait window lands immediately instead of queueing', () => {
    const stack = fakeStack()
    readyAgent(stack)
    stack.key('speech', 'down', 0, 'DEV1')
    stack.text('intermediate', '第一句')
    stack.key('speech', 'up', 0, 'DEV1')
    stack.key('speech', 'down', 0, 'DEV1') // first re-press opens the wait
    // A second re-press does not queue behind the first: waits never stack.
    stack.key('translation', 'down', 0, 'DEV1')
    expect(stack.spies.feedFinal).toHaveBeenCalledWith('第一句')
    expect(stack.spies.sessionEnd).toHaveBeenCalledTimes(1)
    expect(stack.calls.filter(c => c.startsWith('asr.start'))).toHaveLength(2)
  })

  it('stopping the agent inside the wait window opens no owed session', () => {
    const stack = fakeStack()
    const agent = readyAgent(stack)
    stack.key('speech', 'down', 0, 'DEV1')
    stack.text('intermediate', '等一下的句子')
    stack.key('speech', 'up', 0, 'DEV1')
    stack.key('speech', 'down', 0, 'DEV1') // the wait window opens
    agent.stop()
    stack.advance(300)
    expect(stack.calls.filter(c => c.startsWith('asr.start'))).toHaveLength(1)
  })

  it('types the trailing source hypothesis through the orphan rescue on translation re-press', () => {
    const stack = fakeStack()
    readyAgent(stack)
    stack.key('translation', 'down', 0, 'DEV1')
    stack.text('final', '你好', 'Hello')
    stack.text('intermediate', '尾句原文')
    stack.key('translation', 'up', 0, 'DEV1')
    stack.key('translation', 'down', 0, 'DEV1')
    stack.advance(300)
    // The untranslated trailing hypothesis rides the orphan queue as source
    // text, matching the end-of-session rescue for untranslated finals.
    expect(stack.spies.typeText).toHaveBeenCalledWith('尾句原文')
    expect(stack.spies.feedFinal).toHaveBeenCalledTimes(1)
    expect(stack.spies.sessionEnd).toHaveBeenCalledTimes(1)
  })

  it('aborts typing on FAILED terminal', () => {
    const stack = fakeStack()
    readyAgent(stack)
    stack.key('speech', 'down')
    stack.state('failed')
    expect(stack.spies.sessionAbort).toHaveBeenCalled()
  })
})

describe('VoiceAgent device link guards', () => {
  /** Agent on the fake clock with a movable now seam, as both guards read it. */
  function clockAgent(stack: ReturnType<typeof fakeStack>, now: () => number) {
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, {
      log: () => {}, schedule: stack.schedule, now,
    }, {})
    agent.markEnginesReady()
    agent.start()
    return agent
  }

  it('ends the session through the normal drain when listening audio goes silent (lost key-up)', () => {
    let now = 1000
    const stack = fakeStack()
    clockAgent(stack, () => now)
    stack.key('speech', 'down', 0, 'DEV1')
    stack.text('intermediate', '说了半句')
    stack.audio('DEV1') // the mic streams for the hold; the sentinel tracks it
    now += 3_200 // silence past the threshold: the up event was dropped by the link
    stack.advance(3_600) // the sentinel ends the session
    expect(stack.calls).toContain('asr.stop')
    expect(stack.calls).not.toContain('asr.cancel')
    stack.state('finished') // the drain settles normally; what was said is delivered
    expect(stack.spies.sessionEnd).toHaveBeenCalledTimes(1)
  })

  it('keeps listening while the audio stream keeps flowing', () => {
    let now = 1000
    const stack = fakeStack()
    clockAgent(stack, () => now)
    stack.key('speech', 'down', 0, 'DEV1')
    stack.audio('DEV1')
    now += 1_000
    stack.advance(1_200)
    stack.audio('DEV1') // the stream keeps refreshing the hold
    now += 1_000
    stack.advance(1_200)
    expect(stack.calls).not.toContain('asr.stop')
    stack.text('intermediate', '还在说')
    expect(stack.spies.feedPartial).toHaveBeenCalled()
  })

  it('a real key-up path is untouched by the sentinel', () => {
    let now = 1000
    const stack = fakeStack()
    clockAgent(stack, () => now)
    stack.key('speech', 'down', 0, 'DEV1')
    stack.audio('DEV1')
    now += 900
    stack.advance(1_100)
    expect(stack.calls).not.toContain('asr.stop') // the sentinel stayed out of it
    stack.key('speech', 'up', 0, 'DEV1')
    expect(stack.calls.filter(c => c === 'asr.stop')).toHaveLength(1)
    stack.state('finished')
  })

  it('survives a sub-threshold stream blip and keeps the same session', () => {
    let now = 1000
    const stack = fakeStack()
    clockAgent(stack, () => now)
    stack.key('speech', 'down', 0, 'DEV1')
    stack.audio('DEV1')
    stack.text('intermediate', '前半句')
    now += 1_000 // a BLE jitter gap well under the threshold
    stack.advance(1_200)
    expect(stack.calls).not.toContain('asr.stop')
    stack.audio('DEV1') // the stream returns; the hold continues
    now += 500
    stack.advance(600)
    stack.text('intermediate', '前半句还在继续')
    expect(stack.spies.feedPartial).toHaveBeenLastCalledWith('前半句还在继续')
    expect(stack.calls.filter(c => c.startsWith('asr.start'))).toHaveLength(1)
  })

  it('the sentinel stays disarmed once the session is draining', () => {
    let now = 1000
    const stack = fakeStack()
    clockAgent(stack, () => now)
    stack.key('speech', 'down', 0, 'DEV1')
    stack.audio('DEV1')
    stack.text('intermediate', '半句')
    stack.key('speech', 'up', 0, 'DEV1') // the real up disarms the sentinel
    now += 5_000 // long silence inside the drain window; nothing may fire
    stack.advance(5_400)
    expect(stack.calls.filter(c => c === 'asr.stop')).toHaveLength(1)
    stack.state('finished')
    expect(stack.spies.sessionEnd).toHaveBeenCalledTimes(1)
  })

  it('voids a key-down that never streams audio as a replayed ghost press', () => {
    const stack = fakeStack()
    const seen: Array<import('../src/asr-session.ts').AsrSessionState> = []
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, {
      log: () => {}, schedule: stack.schedule,
    }, { onState: st => seen.push(st) })
    agent.markEnginesReady()
    agent.start()
    stack.key('speech', 'down', 0, 'DEV1') // a replayed down: no physical key, no audio
    stack.advance(1_600) // past the ghost deadline
    expect(stack.calls).toContain('asr.cancel')
    stack.state('cancelled')
    expect(seen).toContain('cancelled')
    expect(stack.spies.sessionAbort).toHaveBeenCalledTimes(1) // nothing typed; rolled back cleanly
    expect(stack.calls.filter(c => c.startsWith('asr.start'))).toHaveLength(1) // no re-open
  })

  it('disarms the ghost deadline on the press\'s first audio', () => {
    const stack = fakeStack()
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, {
      log: () => {}, schedule: stack.schedule,
    }, {})
    agent.markEnginesReady()
    agent.start()
    stack.key('speech', 'down', 0, 'DEV1')
    stack.audio('DEV1') // a real press streams within milliseconds
    stack.advance(2_000) // past the ghost deadline, disarmed by the first audio
    expect(stack.calls).not.toContain('asr.cancel')
    stack.text('intermediate', '正常说话')
    expect(stack.spies.feedPartial).toHaveBeenCalled()
  })

  it('recovers as a fresh session after a mid-press stream break and a replayed key-down', () => {
    let now = 1000
    const stack = fakeStack()
    clockAgent(stack, () => now)
    stack.key('speech', 'down', 0, 'DEV1')
    stack.audio('DEV1')
    stack.text('intermediate', '前半句')
    now += 3_200 // the GATT link resets mid-hold: the stream dies with the up event
    stack.advance(3_600) // the sentinel ends and delivers what was said
    expect(stack.calls).toContain('asr.stop')
    stack.state('finished')
    expect(stack.spies.sessionEnd).toHaveBeenCalledTimes(1)
    // The link returns and the firmware replays the down while the user still holds
    stack.key('speech', 'down', 0, 'DEV1')
    expect(stack.calls.filter(c => c.startsWith('asr.start'))).toHaveLength(2)
    stack.audio('DEV1') // the hold's stream resumes; ghost disarmed, sentinel tracking again
    stack.text('intermediate', '后半句续上')
    expect(stack.spies.feedPartial).toHaveBeenLastCalledWith('后半句续上')
  })
})

describe('VoiceAgent M keys', () => {
  it('runs one-shot actions on down', () => {
    const stack = fakeStack()
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, { keyBindings: () => ({ 1: 'enter', 2: 'copy' }) }, {})
    agent.start()
    stack.key('m', 'down', 1)
    stack.key('m', 'down', 2)
    expect(stack.spies.enter).toHaveBeenCalledWith(1)
    expect(stack.spies.copy).toHaveBeenCalled()
    expect(stack.calls).toEqual([])
  })

  it('pastes the accumulated finals on paste-last', () => {
    const stack = fakeStack()
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, { keyBindings: () => ({ 1: 'paste-last' }) }, {})
    agent.markEnginesReady()
    agent.start()
    stack.key('speech', 'down')
    stack.text('final', '第一句。')
    stack.text('final', '第二句。')
    stack.key('speech', 'up')
    stack.state('finished')
    stack.key('m', 'down', 1)
    expect(stack.spies.pasteText).toHaveBeenCalledWith('第一句。第二句。')
  })

  it('voice action pairs M down/up with a speech session', () => {
    const stack = fakeStack()
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, { keyBindings: () => ({ 2: 'voice' }) }, {})
    agent.markEnginesReady()
    agent.start()
    stack.key('m', 'down', 2, 'DEV1')
    expect(stack.calls).toContainEqual(expect.stringContaining('"func":"input"'))
    stack.key('m', 'up', 2)
    expect(stack.calls).toContain('asr.stop')
  })

  it('translate action pairs M down/up with a live-translation session', () => {
    const stack = fakeStack()
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, { keyBindings: () => ({ 3: 'translate' }) }, {})
    agent.markEnginesReady()
    agent.start()
    stack.key('m', 'down', 3, 'DEV1')
    expect(stack.calls).toContainEqual(expect.stringContaining('"func":"translate"'))
    stack.text('final', '你好', 'Hello')
    expect(stack.spies.feedFinal).toHaveBeenCalledWith('Hello')
    stack.key('m', 'up', 3)
    expect(stack.calls).toContain('asr.stop')
  })

  it('ai key runs a hold-to-talk session whose finals leave through onAiText, never the typer', () => {
    const stack = fakeStack()
    const logs: string[] = []
    const ai: Array<[string, string | undefined]> = []
    const taps: string[] = []
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, {
      log: (_lv, m) => { logs.push(m) },
      schedule: stack.schedule,
    }, { onAiText: (text, dev) => { ai.push([text, dev]) }, onAiTap: () => { taps.push('tap') } })
    agent.markEnginesReady()
    agent.start()
    stack.key('ai', 'down', 0, 'DEV1')
    stack.advance(300)
    expect(stack.calls).toContainEqual(expect.stringContaining('"func":"input"'))
    expect(stack.spies.sessionBegin).not.toHaveBeenCalled()
    stack.text('final', '你好，世界')
    stack.key('ai', 'up', 0, 'DEV1')
    expect(stack.calls).toContain('asr.stop')
    expect(stack.spies.feedFinal).not.toHaveBeenCalled()
    stack.state('finished')
    expect(ai).toEqual([['你好，世界', 'DEV1']])
    // A hold wakes at its hold judgment: the window must rise with the voice,
    // independent of the delivery chain's workspace state (2026-12-02 default-
    // workspace-deleted incident; reverses the old deliver-on-text-only raise).
    expect(taps).toEqual(['tap'])
    expect(logs.some(m => m.includes('AI 对话'))).toBe(true)
  })

  it('delivers accumulated text when another key replaces an in-flight AI session', () => {
    const stack = fakeStack()
    const ai: Array<[string, string | undefined]> = []
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, {
      log: () => {},
      schedule: stack.schedule,
    }, { onAiText: (text, dev) => { ai.push([text, dev]) } })
    agent.markEnginesReady()
    agent.start()
    stack.key('ai', 'down', 0, 'DEV1')
    stack.advance(300)
    stack.text('final', '帮我看下')
    stack.text('intermediate', '明天的会')
    // A speech press mid-flight replaces the AI session: its finals plus the
    // trailing hypothesis leave as one delivery instead of dying with the
    // cancelled connection. The delivery waits out the window for an in-flight
    // final; none arrives.
    stack.key('speech', 'down', 0, 'DEV1')
    stack.advance(300)
    expect(ai).toEqual([['帮我看下明天的会', 'DEV1']])
    expect(stack.spies.feedFinal).not.toHaveBeenCalled()
    expect(stack.calls).toContain('asr.cancel')
  })

  it('ai key stays inert when the device pref disables it', () => {
    const stack = fakeStack()
    const logs: string[] = []
    const ai: Array<[string, string | undefined]> = []
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, {
      log: (_lv, m) => { logs.push(m) },
      devicePrefs: () => ({ aiKeyAction: 'disabled' }),
    }, { onAiText: (text, dev) => { ai.push([text, dev]) } })
    agent.markEnginesReady()
    agent.start()
    stack.sdk.emit('message', JSON.stringify({ type: 'keyEvent', key: 'ai', action: 'click' }), 'DEV1')
    expect(stack.calls).toEqual([])
    expect(ai).toEqual([])
    expect(logs.some(m => m.includes('已禁用'))).toBe(true)
  })

  it('ai key click wakes without a session and the hold window opens none while released early', () => {
    const stack = fakeStack()
    const keys: Array<string | null> = []
    const taps: Array<string | undefined> = []
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, {
      schedule: stack.schedule,
    }, { onKey: k => keys.push(k), onAiTap: dev => taps.push(dev) })
    agent.markEnginesReady()
    agent.start()
    stack.key('ai', 'down', 0, 'DEV1')
    // The press alone wakes nothing: only the click decision does.
    expect(taps).toEqual([])
    stack.advance(299)
    stack.key('ai', 'up', 0, 'DEV1')
    stack.advance(1000)
    expect(stack.calls).toEqual([])
    expect(keys).toEqual([])
    expect(taps).toEqual(['DEV1'])
  })

  it('ai key click frame wakes once and never opens a session', () => {
    const stack = fakeStack()
    const taps: Array<string | undefined> = []
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, {
      schedule: stack.schedule,
    }, { onAiTap: dev => taps.push(dev) })
    agent.markEnginesReady()
    agent.start()
    stack.key('ai', 'click', 0, 'DEV1')
    stack.advance(1000)
    expect(taps).toEqual(['DEV1'])
    expect(stack.calls).toEqual([])
  })

  it('ai key ignores a click while the down/up pair owns the session and never fires on empty text', () => {
    const stack = fakeStack()
    const ai: Array<[string, string | undefined]> = []
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, { schedule: stack.schedule }, {
      onAiText: (text, dev) => { ai.push([text, dev]) },
    })
    agent.markEnginesReady()
    agent.start()
    stack.key('ai', 'down', 0, 'DEV1')
    stack.advance(300)
    stack.sdk.emit('message', JSON.stringify({ type: 'keyEvent', key: 'ai', action: 'click' }), 'DEV1')
    stack.key('ai', 'up', 0, 'DEV1')
    stack.state('finished')
    expect(ai).toEqual([])
    expect(stack.calls.filter(call => call.startsWith('asr.start:'))).toHaveLength(1)
  })

  it('stopping the agent disarms a pending ai hold so no session opens afterwards', () => {
    const stack = fakeStack()
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, { schedule: stack.schedule }, {})
    agent.markEnginesReady()
    agent.start()
    stack.key('ai', 'down', 0, 'DEV1')
    agent.stop()
    stack.advance(1000)
    expect(stack.calls).toEqual([])
  })

  it('disabled M keys are inert', () => {
    const stack = fakeStack()
    readyAgent(stack)
    stack.key('m', 'down', 9)
    expect(stack.calls).toEqual([])
    expect(stack.spies.enter).not.toHaveBeenCalled()
  })

  it('ignores hold frames and non-key messages', () => {
    const stack = fakeStack()
    readyAgent(stack)
    stack.key('m', 'hold', 1)
    stack.sdk.emit('message', JSON.stringify({ type: 'deviceInfo', sn: 'X' }), '')
    stack.sdk.emit('message', 'not json', '')
    expect(stack.calls).toEqual([])
  })

  it('lands the drained AI session and opens a new one when the key is held again', () => {
    let now = 1000
    const stack = fakeStack()
    const ai: Array<[string, string | undefined]> = []
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, {
      log: () => {}, schedule: stack.schedule, now: () => now,
    }, { onAiText: (text, dev) => { ai.push([text, dev]) } })
    agent.markEnginesReady()
    agent.start()
    stack.key('ai', 'down', 0, 'DEV1')
    stack.advance(300)
    stack.text('final', '第一句')
    stack.text('intermediate', '第二')
    stack.key('ai', 'up', 0, 'DEV1') // stop; the drain window holds `active`
    // Re-press inside the drain window: the gate yields to the press and the
    // hold timer restarts, landing what was said instead of dropping it. The
    // hold judgment reopens beginSession; the wait window then elapses with no
    // final in flight, so the drained content lands.
    stack.key('ai', 'down', 0, 'DEV1')
    stack.advance(300)
    stack.advance(300)
    expect(ai).toEqual([['第一句第二', 'DEV1']])
    expect(stack.calls).toContain('asr.cancel')
    // The replacement session carries its own speech through onAiText.
    stack.text('final', '句内容')
    stack.key('ai', 'up', 0, 'DEV1')
    now += 400 // past the restart's stale-terminal barrier
    stack.state('finished')
    expect(ai).toEqual([['第一句第二', 'DEV1'], ['句内容', 'DEV1']])
  })

  it('discards a tap-length AI press during the AI drain: no wake, no second stop', () => {
    const stack = fakeStack()
    const taps: string[] = []
    const ai: Array<[string, string | undefined]> = []
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, {
      log: () => {}, schedule: stack.schedule,
    }, { onAiTap: () => { taps.push('tap') }, onAiText: (text, dev) => { ai.push([text, dev]) } })
    agent.markEnginesReady()
    agent.start()
    stack.key('ai', 'down', 0, 'DEV1')
    stack.advance(300)
    stack.text('final', '第一句')
    stack.key('ai', 'up', 0, 'DEV1')
    stack.key('ai', 'down', 0, 'DEV1')
    stack.advance(100) // released before the hold threshold
    stack.key('ai', 'up', 0, 'DEV1')
    // One wake: the first hold's judgment fired it; the tap-length re-press
    // inside the drain window adds none.
    expect(taps).toEqual(['tap'])
    expect(stack.calls.filter(c => c === 'asr.stop')).toHaveLength(1)
    // The drained session still owns the state: its terminal delivers normally.
    stack.state('finished')
    expect(ai).toEqual([['第一句', 'DEV1']])
  })

  it('lands a draining speech session when the AI key takes over', () => {
    let now = 1000
    const stack = fakeStack()
    const ai: Array<[string, string | undefined]> = []
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, {
      log: () => {}, schedule: stack.schedule, now: () => now,
    }, { onAiText: (text, dev) => { ai.push([text, dev]) } })
    agent.markEnginesReady()
    agent.start()
    stack.key('speech', 'down', 0, 'DEV1')
    stack.text('intermediate', '你好')
    stack.key('speech', 'up', 0, 'DEV1') // drain window: the trailing text is not yet final
    stack.key('ai', 'down', 0, 'DEV1')
    stack.advance(300) // the AI hold judgment reopens beginSession: the wait window opens
    stack.advance(300) // no final in flight: the speech trailing hypothesis lands
    expect(stack.spies.feedFinal).toHaveBeenCalledWith('你好')
    expect(stack.spies.sessionEnd).toHaveBeenCalledTimes(1)
    expect(stack.calls).toContain('asr.cancel')
    expect(stack.calls.filter(c => c.startsWith('asr.start'))).toHaveLength(2)
    // The AI session's own content leaves through onAiText only.
    stack.text('final', '第二句')
    stack.key('ai', 'up', 0, 'DEV1')
    now += 400 // past the restart's stale-terminal barrier
    stack.state('finished')
    expect(ai).toEqual([['第二句', 'DEV1']])
  })

  it('keeps an AI tap during a speech drain silent while the speech terminal still lands', () => {
    const stack = fakeStack()
    const taps: string[] = []
    const seen: import('../src/asr-session.ts').AsrSessionState[] = []
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, {
      log: () => {}, schedule: stack.schedule,
    }, { onAiTap: () => { taps.push('tap') }, onState: (st) => { seen.push(st) } })
    agent.markEnginesReady()
    agent.start()
    stack.key('speech', 'down', 0, 'DEV1')
    stack.key('speech', 'up', 0, 'DEV1')
    stack.key('ai', 'down', 0, 'DEV1')
    stack.advance(100)
    stack.key('ai', 'up', 0, 'DEV1')
    expect(taps).toEqual([])
    expect(stack.calls.filter(c => c === 'asr.stop')).toHaveLength(1)
    stack.state('finished')
    expect(seen).toContain('finished')
  })

  it('still ignores the AI key while a session is genuinely recording', () => {
    const stack = fakeStack()
    const logs: string[] = []
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, {
      log: (_lv, m) => { logs.push(m) }, schedule: stack.schedule,
    }, {})
    agent.markEnginesReady()
    agent.start()
    stack.key('speech', 'down', 0, 'DEV1') // recording, not draining
    stack.key('ai', 'down', 0, 'DEV1')
    stack.advance(300)
    expect(stack.calls.filter(c => c.startsWith('asr.start'))).toHaveLength(1)
    expect(logs.some(m => m.includes('忽略 AI 键按下'))).toBe(true)
  })

  it('takes the plain-start path when the drained terminal lands inside the hold window', () => {
    const stack = fakeStack()
    const ai: Array<[string, string | undefined]> = []
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, {
      log: () => {}, schedule: stack.schedule,
    }, { onAiText: (text, dev) => { ai.push([text, dev]) } })
    agent.markEnginesReady()
    agent.start()
    stack.key('ai', 'down', 0, 'DEV1')
    stack.advance(300)
    stack.text('final', '第一句')
    stack.key('ai', 'up', 0, 'DEV1')
    stack.key('ai', 'down', 0, 'DEV1')
    // The drained session finishes before the hold timer fires: its content
    // leaves through the terminal path and the press starts plainly.
    stack.state('finished')
    stack.advance(300)
    expect(ai).toEqual([['第一句', 'DEV1']])
    expect(stack.calls).not.toContain('asr.cancel')
    expect(stack.calls.filter(c => c.startsWith('asr.start'))).toHaveLength(2)
  })

  it('swallows a stale terminal from the replaced AI session inside the barrier', () => {
    let now = 1000
    const stack = fakeStack()
    const ai: Array<[string, string | undefined]> = []
    const seen: import('../src/asr-session.ts').AsrSessionState[] = []
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, {
      log: () => {}, schedule: stack.schedule, now: () => now,
    }, { onAiText: (text, dev) => { ai.push([text, dev]) }, onState: (st) => { seen.push(st) } })
    agent.markEnginesReady()
    agent.start()
    stack.key('ai', 'down', 0, 'DEV1')
    stack.advance(300)
    stack.text('final', '第一句')
    stack.key('ai', 'up', 0, 'DEV1')
    stack.key('ai', 'down', 0, 'DEV1')
    stack.advance(300) // restart lands '第一句' and cancels the old connection
    expect(ai).toEqual([['第一句', 'DEV1']])
    // A rogue late terminal from the replaced session must not clear the new
    // one inside the barrier window.
    stack.sessions[0]!.dispatch('state', 'cancelled')
    expect(seen).not.toContain('cancelled')
    stack.text('final', '新句')
    stack.key('ai', 'up', 0, 'DEV1')
    now += 400
    stack.state('finished')
    expect(ai).toEqual([['第一句', 'DEV1'], ['新句', 'DEV1']])
  })

  it('does not re-append a finalized sentence when a re-press lands the AI session', () => {
    const stack = fakeStack()
    const ai: Array<[string, string | undefined]> = []
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, {
      log: () => {}, schedule: stack.schedule,
    }, { onAiText: (text, dev) => { ai.push([text, dev]) } })
    agent.markEnginesReady()
    agent.start()
    stack.key('ai', 'down', 0, 'DEV1')
    stack.advance(300)
    // The engine converges through the intermediate before finalizing it; the
    // final supersedes the hypothesis, which a re-press landing must not
    // concatenate back onto the finals.
    stack.text('intermediate', '这句话很长')
    stack.text('final', '这句话很长。')
    stack.key('ai', 'up', 0, 'DEV1')
    stack.key('ai', 'down', 0, 'DEV1')
    stack.advance(300)
    expect(ai).toEqual([['这句话很长。', 'DEV1']])
  })

  it('does not re-type a finalized sentence when a speech re-press lands it', () => {
    const stack = fakeStack()
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, {
      log: () => {}, schedule: stack.schedule,
    }, {})
    agent.markEnginesReady()
    agent.start()
    stack.key('speech', 'down', 0, 'DEV1')
    stack.text('intermediate', '你好世界')
    stack.text('final', '你好世界。')
    stack.key('speech', 'up', 0, 'DEV1')
    stack.key('speech', 'down', 0, 'DEV1')
    // The live feed already typed the final; the landing must not feed the
    // stale hypothesis again as a second copy.
    expect(stack.spies.feedFinal).toHaveBeenCalledTimes(1)
    expect(stack.spies.feedFinal).toHaveBeenLastCalledWith('你好世界。')
    expect(stack.spies.sessionEnd).toHaveBeenCalledTimes(1)
  })
})

describe('start-failure error feedback', () => {
  it('fires the error callback on every key press whose ASR session fails to start', () => {
    const failStack = fakeStack()
    let failCount = 0
    const failFactory = () => {
      const session = fakeAsrSession(failStack.calls)
      const orig = session.start as (p: unknown) => number
      ;(session as { start: (p: unknown) => number }).start = (params: unknown) => {
        orig.call(session, params)
        failCount += 1
        return failCount
      }
      return session
    }
    const errors: string[] = []
    const agent = new VoiceAgent(failStack.sdk, failFactory, failStack.typer, { log: () => {} }, {
      onError: (code, message) => { errors.push(String(code) + ':' + String(message)) },
    })
    agent.markEnginesReady()
    agent.start()
    failStack.key('speech', 'down')
    failStack.key('speech', 'up')
    failStack.key('speech', 'down')
    failStack.key('speech', 'up')
    expect(errors).toHaveLength(2)
    expect(errors[0]).toContain('语音服务连接失败')
  })
})

describe('per-device preferences', () => {
  it('speech key starts a translation session when the device pref selects translate', () => {
    const stack = fakeStack()
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, {
      log: () => {},
      devicePrefs: dev => dev === 'DEV1'
        ? { speechKeyMode: 'translate', translationSource: 'en', translationTarget: 'zh' }
        : undefined,
    }, {})
    agent.markEnginesReady()
    agent.start()
    stack.key('speech', 'down', 0, 'DEV1')
    stack.key('speech', 'up', 0, 'DEV1')
    stack.state('finished')
    expect(stack.calls).toContainEqual(expect.stringContaining('"func":"translate"'))
    expect(stack.calls).toContainEqual(expect.stringContaining('"translationSource":"en"'))
    expect(stack.calls).toContainEqual(expect.stringContaining('"translationTarget":"zh"'))
    expect(stack.calls).toContainEqual('asr.stop')
  })

  it('reads the per-device language overlay per device and falls back to the global value', () => {
    const stack = fakeStack()
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, {
      log: () => {},
      language: () => 'zh',
      devicePrefs: dev => dev === 'DEV2' ? { language: 'en' } : undefined,
    }, {})
    agent.markEnginesReady()
    agent.start()
    stack.key('speech', 'down', 0, 'DEV1')
    stack.key('speech', 'up', 0, 'DEV1')
    stack.state('finished')
    stack.key('speech', 'down', 0, 'DEV2')
    stack.key('speech', 'up', 0, 'DEV2')
    stack.state('finished')
    expect(stack.calls).toContainEqual(expect.stringContaining('"lang":"en"'))
    expect(stack.calls).toContainEqual(expect.stringContaining('"lang":"en"'))
  })

  it('overrides M-key bindings per device and keeps the global binding elsewhere', () => {
    const stack = fakeStack()
    const agent = new VoiceAgent(stack.sdk, stack.asrFactory, stack.typer, {
      log: () => {},
      keyBindings: () => ({ 1: 'disabled' }),
      devicePrefs: dev => dev === 'DEV1' ? { keyBindings: { 1: 'enter' } } : undefined,
    }, {})
    agent.markEnginesReady()
    agent.start()
    stack.key('m', 'down', 1, 'DEV1')
    expect(stack.spies.enter).toHaveBeenCalledTimes(1)
    stack.key('m', 'down', 1, 'DEV9')
    expect(stack.spies.enter).toHaveBeenCalledTimes(1)
  })
})
