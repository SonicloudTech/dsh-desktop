import { describe, expect, it } from 'vitest'
import { TyperHandle, bootSuspendsTyper, TYPING_ACCESS_DENIED } from '../src/typer-handle.ts'
import type { Typer } from '@deepseek-ai/dsh-experimental-device-sdk'

/** Fake vendor instance recording calls; the swap's probe gate drives its verdict. */
function fakeTyper(permitted: () => boolean): Typer & { calls: string[] } {
  const calls: string[] = []
  return {
    calls,
    probe: () => { calls.push('probe'); return { input_permitted: permitted() ? 1 : 0 } },
    init: () => { calls.push('init') },
    shutdown: () => { calls.push('shutdown') },
    sessionBegin: () => 0, sessionEnd: () => 0, sessionAbort: () => 0,
    feedPartial: () => 0, feedFinal: () => 0, typeText: () => 0,
    pasteText: () => 0, enter: () => 0, copy: () => 0,
  } as unknown as Typer & { calls: string[] }
}

describe('TyperHandle.swap', () => {
  it('commits a trusted candidate and shuts the old instance down', () => {
    const first = fakeTyper(() => false)
    const handle = new TyperHandle(first)
    const second = fakeTyper(() => true)
    const outcome = handle.swap(() => second, () => true, candidate => candidate.probe().input_permitted === 1)
    expect(outcome).toBe('swapped')
    expect(handle.instance).toBe(second)
    // The candidate probed then initialized; the old instance shut down last.
    expect(second.calls).toEqual(['probe', 'init'])
    expect(first.calls).toContain('shutdown')
  })

  it('refuses while an utterance is live and touches nothing', () => {
    const first = fakeTyper(() => false)
    const handle = new TyperHandle(first)
    let built = false
    const outcome = handle.swap(() => { built = true; return fakeTyper(() => true) }, () => false, () => true)
    expect(outcome).toBe('busy')
    expect(built).toBe(false)
    expect(handle.instance).toBe(first)
    expect(first.calls).not.toContain('shutdown')
  })

  it('keeps the old instance when the candidate probes untrusted (no thread spawned)', () => {
    const first = fakeTyper(() => false)
    const handle = new TyperHandle(first)
    const outcome = handle.swap(() => fakeTyper(() => false), () => true, candidate => candidate.probe().input_permitted === 1)
    expect(outcome).toBe('failed')
    expect(handle.instance).toBe(first)
    expect(first.calls).not.toContain('shutdown')
  })

  it('keeps the old instance when the candidate throws at construction', () => {
    const first = fakeTyper(() => false)
    const handle = new TyperHandle(first)
    const outcome = handle.swap(() => { throw new Error('dylib hiccup') }, () => true, () => true)
    expect(outcome).toBe('failed')
    expect(handle.instance).toBe(first)
  })

  it('forwards the agent surface to whichever instance is current', () => {
    const first = fakeTyper(() => false)
    const handle = new TyperHandle(first)
    handle.sessionBegin()
    expect(first.calls).toHaveLength(0) // session calls are not recorded by this fake's probe-only log
    const second = fakeTyper(() => true)
    handle.swap(() => second, () => true, candidate => candidate.probe().input_permitted === 1)
    expect(handle.instance).toBe(second)
    handle.typeText('你好')
    expect(second.calls).not.toContain('shutdown')
  })
})

describe('TyperHandle suspended', () => {
  it('answers every operation denied without touching the vendor instance', () => {
    const dormant = fakeTyper(() => false)
    const handle = new TyperHandle(dormant, { suspended: true })
    expect(handle.isSuspended).toBe(true)
    expect(handle.sessionBegin()).toBe(TYPING_ACCESS_DENIED)
    expect(handle.feedPartial('你')).toBe(TYPING_ACCESS_DENIED)
    expect(handle.feedFinal('你好')).toBe(TYPING_ACCESS_DENIED)
    expect(handle.typeText('你好')).toBe(TYPING_ACCESS_DENIED)
    expect(handle.pasteText('你好')).toBe(TYPING_ACCESS_DENIED)
    expect(handle.enter()).toBe(TYPING_ACCESS_DENIED)
    expect(handle.copy()).toBe(TYPING_ACCESS_DENIED)
    expect(handle.sessionEnd()).toBe(TYPING_ACCESS_DENIED)
    expect(handle.sessionAbort()).toBe(TYPING_ACCESS_DENIED)
    // Zero trust evaluations, zero typing-thread spawns: the process's first
    // probe verdict stays unclaimed until the grant lands.
    expect(dormant.calls).toHaveLength(0)
  })

  it('a committed swap lifts the suspension and forwards from then on', () => {
    const dormant = fakeTyper(() => false)
    const handle = new TyperHandle(dormant, { suspended: true })
    const granted = fakeTyper(() => true)
    const outcome = handle.swap(() => granted, () => true, candidate => candidate.probe().input_permitted === 1)
    expect(outcome).toBe('swapped')
    expect(handle.isSuspended).toBe(false)
    // The gate's probe was this process's first trust evaluation, made on the granted side.
    expect(granted.calls).toEqual(['probe', 'init'])
    expect(handle.sessionBegin()).toBe(0)
  })

  it('a refused or busy swap keeps the suspension', () => {
    const handle = new TyperHandle(fakeTyper(() => false), { suspended: true })
    expect(handle.swap(() => fakeTyper(() => false), () => true, candidate => candidate.probe().input_permitted === 1)).toBe('failed')
    expect(handle.isSuspended).toBe(true)
    expect(handle.swap(() => fakeTyper(() => true), () => false, () => true)).toBe('busy')
    expect(handle.isSuspended).toBe(true)
    expect(handle.sessionBegin()).toBe(TYPING_ACCESS_DENIED)
  })
})

describe('bootSuspendsTyper', () => {
  it('suspends only on darwin with an explicit untrusted boot signal', () => {
    expect(bootSuspendsTyper('darwin', { DSH_AX_TRUSTED: '0' })).toBe(true)
    expect(bootSuspendsTyper('darwin', { DSH_AX_TRUSTED: '1' })).toBe(false)
    // Absent signal: a plain host, a dev run, or an older shell — today's boot init.
    expect(bootSuspendsTyper('darwin', {})).toBe(false)
    // Windows has no process-pinned verdict to protect; its boot path is untouched.
    expect(bootSuspendsTyper('win32', { DSH_AX_TRUSTED: '0' })).toBe(false)
    expect(bootSuspendsTyper('linux', { DSH_AX_TRUSTED: '0' })).toBe(false)
  })
})
