import { describe, expect, it } from 'vitest'
import { installMacAccessibilityPrompt } from '../src/mac-accessibility-prompt.ts'
import type { MacAccessibilityPromptDeps, MacAccessibilityMessages } from '../src/mac-accessibility-prompt.ts'

/** Manual clock plus a task queue the tests drain; the module's seams make its timing observable. */
function harness(overrides: Partial<MacAccessibilityPromptDeps> = {}) {
  let clock = 0
  const tasks: Array<{ due: number; fn: () => void; stopped: boolean }> = []
  const schedule = (ms: number, fn: () => void): (() => void) => {
    const task = { due: clock + ms, fn, stopped: false }
    tasks.push(task)
    return () => { task.stopped = true }
  }
  const run = async (ms: number): Promise<void> => {
    const target = clock + ms
    for (;;) {
      // One macrotask gap per wave: awaited continuations settle fully and arm
      // their next timer before the pump looks for more due work.
      await new Promise((resolve) => { setImmediate(resolve) })
      const due = tasks.filter(task => !task.stopped && task.due <= target).sort((a, b) => a.due - b.due)[0]
      if (due === undefined) break
      clock = due.due
      due.stopped = true
      due.fn()
    }
    clock = target
  }
  const calls = {
    trusted: [] as Array<boolean>,
    show: [] as unknown[],
    notices: [] as Array<{ text: string; hold: 'brief' | 'window' }>,
    restarts: 0,
    logs: [] as string[],
  }
  const deps: MacAccessibilityPromptDeps = {
    messages: { title: 'T', body: 'B', detail: 'D', grant: 'G', dismiss: 'X' } satisfies MacAccessibilityMessages,
    platform: overrides.platform ?? 'darwin',
    isTrusted: () => { calls.trusted.push(false); return overrides.isTrusted ? overrides.isTrusted() : false },
    probeInjection: overrides.probeInjection ?? (async () => undefined),
    rebuildTyper: overrides.rebuildTyper ?? (async () => undefined),
    canRestart: overrides.canRestart ?? (() => true),
    show: overrides.show ?? (async (options) => { calls.show.push(options); return { response: 0 } }),
    openSettings: overrides.openSettings ?? (() => {}),
    restartHost: overrides.restartHost ?? (async () => { calls.restarts += 1 }),
    notify: (text, hold) => { calls.notices.push({ text, hold }) },
    log: (line) => { calls.logs.push(line) },
    schedule,
    now: () => clock,
  }
  return { deps, calls, run, clock: () => clock }
}

describe('installMacAccessibilityPrompt', () => {
  it('skips entirely off darwin', async () => {
    const h = harness({ platform: 'linux' as NodeJS.Platform })
    installMacAccessibilityPrompt(h.deps)
    await h.run(60_000)
    expect(h.calls.show).toHaveLength(0)
    expect(h.calls.logs).toContain('mac accessibility: not darwin, guidance skipped')
  })

  it('stays silent when both channels already permit injection', async () => {
    const h = harness({ isTrusted: () => true, probeInjection: async () => true })
    installMacAccessibilityPrompt(h.deps)
    await h.run(60_000)
    expect(h.calls.show).toHaveLength(0)
    expect(h.calls.logs.join('\n')).toContain('trusted=true hostInjection=true')
  })

  it('guides once per run when the OS denies, and the click opens the pane without any native TCC alert', async () => {
    const trusted = false
    const h = harness({ isTrusted: () => trusted, probeInjection: async () => false })
    const installed = installMacAccessibilityPrompt(h.deps)
    await h.run(6_000)
    expect(h.calls.show).toHaveLength(1)
    // The trust read is strictly prompt-less: triggering the native TCC alert
    // would stack a second, system-styled dialog repeating the same ask.
    expect(h.calls.trusted.every(read => read === false)).toBe(true)
    await h.run(2_000)
    // The external trigger shares the latch: no second dialog.
    installed.trigger()
    await h.run(2_000)
    expect(h.calls.show).toHaveLength(1)
    expect(h.calls.logs.join('\n')).toContain('guidance accepted')
  })

  it('closing the loop without a restart when the host probe flips true after the grant', async () => {
    let trusted = false
    let host = false
    const h = harness({
      isTrusted: () => trusted,
      // Once the OS granted, the running host's fresh probe sees it too (the
      // live-query case): the closure must confirm without any restart.
      probeInjection: async () => { if (trusted) host = true; return host },
    })
    installMacAccessibilityPrompt(h.deps)
    await h.run(6_000)
    expect(h.calls.show).toHaveLength(1)
    // The user enables the permission in System Settings after the dialog.
    trusted = true
    await h.run(2_000)
    expect(h.calls.restarts).toBe(0)
    expect(h.calls.logs.join('\n')).toContain('grant effective without restart')
  })

  it('restarts the host once when the OS granted but the running host still cannot inject', async () => {
    let host = false
    let trusted = false
    let restartsSeen = 0
    const h = harness({
      isTrusted: () => trusted,
      probeInjection: async () => host,
      restartHost: async () => { restartsSeen += 1; host = true },
    })
    installMacAccessibilityPrompt(h.deps)
    await h.run(6_000)
    trusted = true
    await h.run(2_000)
    expect(restartsSeen).toBe(1)
    // The settle loop confirms the respawned host injects.
    await h.run(6_000)
    expect(h.calls.logs.join('\n')).toContain('grant effective after host restart')
    expect(restartsSeen).toBe(1)
  })

  it('never restarts while the OS still denies; the pending window just expires', async () => {
    const h = harness({ isTrusted: () => false, probeInjection: async () => false })
    installMacAccessibilityPrompt(h.deps)
    await h.run(6_000)
    expect(h.calls.show).toHaveLength(1)
    await h.run(15 * 60_000 + 2_000)
    expect(h.calls.restarts).toBe(0)
    expect(h.calls.logs.join('\n')).toContain('pending window expired')
  })

  it('judges by the OS read when the host endpoint never answers', async () => {
    const h = harness({ isTrusted: () => true, probeInjection: async () => undefined })
    installMacAccessibilityPrompt(h.deps)
    await h.run(6_000 + 30_000)
    expect(h.calls.show).toHaveLength(0)
    expect(h.calls.logs.join('\n')).toContain('trusted=true hostInjection=unknown')
  })

  it('a denied press can trigger the guidance before the delayed startup check', async () => {
    const h = harness({ isTrusted: () => false, probeInjection: async () => false })
    const installed = installMacAccessibilityPrompt(h.deps)
    installed.trigger()
    await h.run(100)
    expect(h.calls.show).toHaveLength(1)
  })

  it('recovers in place first: a swapped rebuild avoids the host restart entirely', async () => {
    let trusted = false
    let host = false
    const rebuilds: Array<'swapped' | 'busy' | 'failed' | undefined> = []
    const h = harness({
      isTrusted: () => trusted,
      // The running host stays stale (the pre-grant probe cached the denial)…
      probeInjection: async () => host,
      // …but the in-place rebuild lands: the fresh instance injects.
      rebuildTyper: async () => { rebuilds.push('swapped'); host = true; return 'swapped' },
    })
    installMacAccessibilityPrompt(h.deps)
    await h.run(6_000)
    expect(h.calls.show).toHaveLength(1)
    // The user enables the permission in System Settings after the dialog.
    trusted = true
    await h.run(2_000)
    expect(rebuilds).toEqual(['swapped'])
    expect(h.calls.restarts).toBe(0)
    expect(h.calls.logs.join('\n')).toContain('in-place typer rebuild')
  })

  it('a busy rebuild (utterance in flight) does not restart; the next poll retries', async () => {
    let trusted = false
    let rebuildCalls = 0
    const h = harness({
      isTrusted: () => trusted,
      probeInjection: async () => false,
      rebuildTyper: async () => { rebuildCalls += 1; return 'busy' },
      // The fallback tier stays refused so the busy path cannot leak into it.
      canRestart: () => false,
    })
    installMacAccessibilityPrompt(h.deps)
    await h.run(6_000)
    // The user enables the permission in System Settings; a busy rebuild
    // defers, the next 2-second poll retries it — two rebuild attempts need
    // ~4s more.
    trusted = true
    await h.run(10_000)
    expect(h.calls.restarts).toBe(0)
    expect(rebuildCalls).toBeGreaterThanOrEqual(2)
    expect(h.calls.logs.join('\n')).toContain('utterance is in flight')
  })

  it('a failed rebuild escalates to the host restart', async () => {
    let trusted = false
    const h = harness({
      isTrusted: () => trusted,
      probeInjection: async () => false,
      rebuildTyper: async () => 'failed',
    })
    installMacAccessibilityPrompt(h.deps)
    await h.run(6_000)
    // The user enables the permission in System Settings after the dialog.
    trusted = true
    await h.run(2_000)
    expect(h.calls.restarts).toBe(1)
    expect(h.calls.logs.join('\n')).toContain('stale verdict is process-wide')
  })

  it('holds off the restart while an update owns the backend', async () => {
    let trusted = false
    const h = harness({
      isTrusted: () => trusted,
      probeInjection: async () => false,
      rebuildTyper: async () => 'failed',
      canRestart: () => false,
    })
    installMacAccessibilityPrompt(h.deps)
    await h.run(6_000)
    // The user enables the permission in System Settings after the dialog.
    trusted = true
    await h.run(2_000)
    expect(h.calls.restarts).toBe(0)
    expect(h.calls.logs.join('\n')).toContain('update owns the backend')
  })

  it('dispose ends the pending loop instead of polling a closed backend', async () => {
    const trusted = false
    const probes = { count: 0 }
    const h = harness({
      isTrusted: () => trusted,
      probeInjection: async () => { probes.count += 1; return false },
      // Refuse the restart tier too: dispose must stop the loop, not detour it.
      canRestart: () => false,
    })
    const installed = installMacAccessibilityPrompt(h.deps)
    await h.run(6_000)
    const before = probes.count
    installed.dispose()
    await h.run(10_000)
    expect(probes.count).toBe(before)
    expect(h.calls.restarts).toBe(0)
  })

  it('never probes the host while untrusted (cache protection)', async () => {
    const probes: number[] = []
    // Clicking "grant" in the dialog does NOT enable the permission; the user
    // does that later in System Settings, so this read stays false throughout.
    const h = harness({
      isTrusted: () => false,
      probeInjection: async () => { probes.push(1); return false },
    })
    installMacAccessibilityPrompt(h.deps)
    await h.run(6_000)
    expect(h.calls.show).toHaveLength(1)
    await h.run(20_000)
    expect(probes).toHaveLength(0)
    expect(h.calls.logs.join('\n')).toContain('cache protection')
  })

  it('requests the first host verdict only after the OS read flips true', async () => {
    let granted = false
    const probes: number[] = []
    const h = harness({
      isTrusted: () => granted,
      probeInjection: async () => { probes.push(1); return true },
    })
    installMacAccessibilityPrompt(h.deps)
    await h.run(6_000)
    // Dialog accepted, user still walking to System Settings: no host probe.
    expect(probes).toHaveLength(0)
    // The user enables the permission between polls.
    granted = true
    await h.run(4_000)
    expect(probes.length).toBeGreaterThanOrEqual(1)
    expect(h.calls.restarts).toBe(0)
    expect(h.calls.logs.join('\n')).toContain('grant effective without restart')
  })

  it('notifies brief for the in-place recovery and window for the restart tier', async () => {
    let trusted = false
    let host = false
    const h = harness({
      isTrusted: () => trusted,
      probeInjection: async () => host,
      rebuildTyper: async () => { host = true; return 'swapped' },
    })
    installMacAccessibilityPrompt(h.deps)
    await h.run(6_000)
    trusted = true
    await h.run(2_000)
    // The instant confirmation is brief: it must clear in seconds, not linger.
    expect(h.calls.notices).toContainEqual({ text: '辅助功能已生效', hold: 'brief' })
    expect(h.calls.restarts).toBe(0)
  })

  it('the restart tier notifies a window notice spanning the reconnect gap', async () => {
    let trusted = false
    let host = false
    const h = harness({
      isTrusted: () => trusted,
      probeInjection: async () => host,
      rebuildTyper: async () => 'failed',
      restartHost: async () => { host = true },
    })
    installMacAccessibilityPrompt(h.deps)
    await h.run(6_000)
    trusted = true
    await h.run(2_000)
    expect(h.calls.notices).toContainEqual({ text: '权限已开启，正在重连鼠标（约 20 秒）…', hold: 'window' })
  })

  it('dismissal keeps the latch and never enters the closure', async () => {
    const h = harness({
      isTrusted: () => false, probeInjection: async () => false,
      show: async (options) => { h.calls.show.push(options); return { response: 1 } },
    })
    installMacAccessibilityPrompt(h.deps)
    await h.run(6_000)
    expect(h.calls.show).toHaveLength(1)
    await h.run(60_000)
    expect(h.calls.restarts).toBe(0)
    expect(h.calls.logs.join('\n')).toContain('guidance dismissed')
  })

  it('a trust flip re-opens a dismissed latch: a denied press recovers without a second dialog', async () => {
    let trusted = false
    let hostAllows = false
    let rebuilds = 0
    const h = harness({
      isTrusted: () => trusted,
      probeInjection: async () => hostAllows,
      rebuildTyper: async () => { rebuilds += 1; hostAllows = true; return 'swapped' },
      show: async (options) => { h.calls.show.push(options); return { response: 1 } },
    })
    const prompt = installMacAccessibilityPrompt(h.deps)
    await h.run(6_000)
    expect(h.calls.show).toHaveLength(1) // the user dismisses the guidance
    // The user grants the permission on their own later; the next denied
    // press re-arms the closure, which must recover without re-guiding.
    trusted = true
    prompt.trigger()
    await h.run(5_000)
    expect(h.calls.show).toHaveLength(1)
    expect(rebuilds).toBeGreaterThanOrEqual(1)
    expect(h.calls.restarts).toBe(0)
    expect(h.calls.logs.join('\n')).toContain('grant effective after in-place')
  })

  it('a window spent busy-blocked escalates to the host restart at the deadline', async () => {
    let rebuilds = 0
    const h = harness({
      isTrusted: () => true,
      probeInjection: async () => false,
      rebuildTyper: async () => { rebuilds += 1; return 'busy' },
    })
    installMacAccessibilityPrompt(h.deps)
    await h.run(6_000)
    await h.run(15 * 60_000)
    expect(rebuilds).toBeGreaterThanOrEqual(2)
    expect(h.calls.restarts).toBe(1)
    expect(h.calls.notices.some(n => n.hold === 'window' && n.text.includes('重启'))).toBe(true)
    expect(h.calls.logs.join('\n')).toContain('busy-blocked')
  })

  it('a busy-blocked window without restart rights expires silently', async () => {
    const h = harness({
      isTrusted: () => true,
      probeInjection: async () => false,
      rebuildTyper: async () => 'busy',
      canRestart: () => false,
    })
    installMacAccessibilityPrompt(h.deps)
    await h.run(6_000)
    await h.run(15 * 60_000)
    expect(h.calls.restarts).toBe(0)
    expect(h.calls.logs.join('\n')).toContain('pending window expired without a grant')
  })
})
