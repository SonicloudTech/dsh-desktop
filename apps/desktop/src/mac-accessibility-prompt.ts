/**
 * Startup Accessibility guidance for voice typing (macOS only).
 *
 * Voice typing injects keystrokes into other apps, which macOS permits only
 * for apps the user trusted in Privacy & Security › Accessibility; the OS
 * drops injection silently otherwise, so an untrusted app types nothing while
 * recognition still works. This module checks both channels after boot, guides
 * the user once per run, and — after the user grants the permission — closes
 * the loop without an app restart: the Host's fresh probe confirms
 * effectiveness, and a granted-but-stale Host is restarted in a planned way
 * that never takes the fatal-exit path.
 * @module desktop/mac-accessibility-prompt
 */

/** Locale strings the prompt renders. */
export interface MacAccessibilityMessages {
  readonly title: string
  readonly body: string
  readonly detail: string
  readonly grant: string
  readonly dismiss: string
}

/** How long a bubble notice holds: an instant confirmation vs a long window. */
export type MacAccessibilityNoticeHold = 'brief' | 'window'

/** Permission transitions localized by the live voice bubble. */
export type MacAccessibilityNotice = 'permissionActive' | 'restartingTyping' | 'reconnectingMouse'

/** Injected surface; production wires Electron APIs, tests wire fakes. */
export interface MacAccessibilityPromptDeps {
  /** Locale strings the dialog renders. */
  readonly messages: MacAccessibilityMessages
  /** Replaces `process.platform`. */
  readonly platform: NodeJS.Platform
  /**
   * Replaces the prompt-less `systemPreferences.isTrustedAccessibilityClient`
   * read. Deliberately prompt-less and narrow: triggering the native TCC
   * alert would stack a second, system-styled dialog on top of ours, and its
   * registration service is redundant — macOS lists an app in the
   * Accessibility pane from its trust queries alone (verified on-device), so
   * this closure must never ask the OS to prompt.
   */
  readonly isTrusted: () => boolean
  /**
 * The Host's fresh injection verdict; `undefined` reads as "no answer yet"
 * (Host starting, or an older Host without the endpoint).
 */
  readonly probeInjection: () => Promise<boolean | undefined>
  /**
 * Ask the Host to swap its vendor typer instance in place: the no-restart
 * recovery tier. `undefined` reads as "endpoint absent" (same advisory rule).
 */
  readonly rebuildTyper: () => Promise<'swapped' | 'busy' | 'failed' | undefined>
  /** Whether a planned Host restart is safe right now (false during an update install). */
  readonly canRestart: () => boolean
  /**
   * Push a transient notice onto the voice bubble (permission taking effect,
   * mouse reconnecting). Optional: absent simply skips the user-facing hint.
   */
  readonly notify?: (key: MacAccessibilityNotice, hold: MacAccessibilityNoticeHold) => void
  /** Non-modal message box; resolves with the clicked button index. */
  readonly show: (options: {
    readonly type: 'info' | 'warning'
    readonly title: string
    readonly message: string
    readonly detail: string
    readonly buttons: readonly [string, string]
    readonly defaultId: number
    readonly cancelId: number
  }) => Promise<{ readonly response: number }>
  /** Opens the Accessibility pane deep link. */
  readonly openSettings: () => Promise<void> | void
  /** Planned Host restart: stop, respawn, and re-navigate; never fatal. */
  readonly restartHost: () => Promise<void>
  /** Diagnostic line into host.log, matching the lifecycle style. */
  readonly log: (line: string) => void
  /** Timer seam; defaults to an unref'd `setTimeout`. */
  readonly schedule?: (ms: number, fn: () => void) => () => void
  /** Clock seam for the pending window; defaults to `Date.now`. */
  readonly now?: () => number
}

/** Delay before the first check, so the welcome window and the first-run
 *  bluetooth/microphone prompts have each had the screen. */
const INITIAL_DELAY_MS = 6_000
/** How long to wait for the Host to answer the probe before judging by the
 *  main-process trust read alone. */
const HOST_WAIT_MS = 30_000
/** Poll spacing while the user might be granting the permission. */
const PENDING_POLL_MS = 2_000
/** The guidance stays armed this long after "grant"; silence ends it. */
const PENDING_MAX_MS = 15 * 60_000
/** Poll spacing while a respawned Host absorbs the tccd propagation delay. */
const SETTLE_POLL_MS = 500
/** Upper bound on that settle window. */
const SETTLE_MAX_MS = 6_000

/**
 * Install the guidance. One dialog per process run (module latch): the
 * delayed startup check and any external trigger (a denied key press) share it.
 * @param deps - injected surface.
 * @returns `trigger` — re-evaluate now and guide if still untrusted and the
 *  dialog has not shown this run; the closure loop attaches to the dialog.
 */
export function installMacAccessibilityPrompt(deps: MacAccessibilityPromptDeps): { trigger: () => void; dispose: () => void } {
  if (deps.platform !== 'darwin') {
    deps.log('mac accessibility: not darwin, guidance skipped')
    return { trigger: () => {}, dispose: () => {} }
  }
  const schedule = deps.schedule ?? ((ms: number, fn: () => void) => {
    const timer = setTimeout(fn, ms)
    timer.unref?.()
    return () => { clearTimeout(timer) }
  })
  const now = deps.now ?? (() => Date.now())
  const delay = (ms: number): Promise<void> => new Promise((resolve) => { schedule(ms, resolve) })
  let shown = false
  let busy = false
  let disposed = false

  const readHost = async (): Promise<boolean | undefined> => {
    try { return await deps.probeInjection() } catch { return undefined }
  }

  /** Wait for the Host endpoint up to the cap; undefined past it. */
  const waitForHost = async (): Promise<boolean | undefined> => {
    const deadline = now() + HOST_WAIT_MS
    for (;;) {
      const verdict = await readHost()
      if (verdict !== undefined) return verdict
      if (now() >= deadline) return undefined
      await delay(SETTLE_POLL_MS)
    }
  }

  const evaluate = async (): Promise<void> => {
    // A trust flip re-opens a closed guidance: once this process reads
    // trusted, a denied press's trigger() must reach the recovery path, so
    // the one-shot dialog latch clears. While still untrusted the latch
    // stands — re-guiding on every denied press would nag.
    if (deps.isTrusted()) shown = false
    if (busy || shown) return
    busy = true
    try {
      // The main-process read is the only channel consulted before a grant:
      // the first AXIsProcessTrusted evaluation inside the Host caches its
      // verdict for that process's whole lifetime on macOS, so asking the Host
      // while untrusted would pin "denied" and cost a Host restart later. The
      // Host's verdict is only requested once this process already reads
      // trusted, keeping the Host's cache clean until it can only say yes.
      const trusted = deps.isTrusted()
      if (!trusted) {
        deps.log('mac accessibility: trusted=false (host verdict deliberately not requested — cache protection)')
        await guide()
        return
      }
      const hostVerdict = await waitForHost()
      deps.log(`mac accessibility: trusted=true hostInjection=${hostVerdict === undefined ? 'unknown' : String(hostVerdict)}`)
      // Trusted here and an unknown Host answer means the endpoint is absent
      // (older Host); a false answer is the stale-cache anomaly the closure
      // handles. Only the false case leads onward.
      if (hostVerdict !== false) return
      await handleStaleHost()
    } finally { busy = false }
  }

  /**
   * The Host answered false while this process reads trusted: its cache went
   * stale (it evaluated before the grant) or the responsibility attribution
   * diverged. Delegates to the same recovery the closure uses after a grant.
   */
  const handleStaleHost = async (): Promise<void> => {
    void pendingLoop()
  }

  const guide = async (): Promise<void> => {
    if (shown) return
    shown = true
    const messages = deps.messages
    const result = await deps.show({
      type: 'warning', title: messages.title, message: messages.body, detail: messages.detail,
      buttons: [messages.grant, messages.dismiss] as const, defaultId: 0, cancelId: 1,
    }).catch(() => ({ response: 1 }))
    if (result.response !== 0) {
      deps.log('mac accessibility: guidance dismissed')
      return
    }
    // The click opens the pane directly — the app is already listed there
    // (macOS lists apps from their trust queries at launch, verified
    // on-device), so triggering the native TCC registration alert would only
    // stack a second, system-styled dialog that repeats the same ask.
    await Promise.resolve(deps.openSettings()).catch(() => undefined)
    deps.log('mac accessibility: guidance accepted, waiting for the grant')
    void pendingLoop()
  }

  const pendingLoop = async (): Promise<void> => {
    const deadline = now() + PENDING_MAX_MS
    let hostProbed = false
    // Set on any busy swap; the deadline branch escalates to a restart when
    // the whole window went by without a single idle attempt landing.
    let blockedByBusy = false
    for (;;) {
      if (disposed) return
      // Cache protection: while this process still reads untrusted the user
      // has not enabled the permission yet, so asking the Host would evaluate
      // and pin "denied" in its cache. Poll only this process's live read
      // until it flips true; the Host's first-ever probe then happens after
      // the grant and can only be served "allowed".
      if (!deps.isTrusted()) {
        if (now() >= deadline) {
          deps.log('mac accessibility: pending window expired without a grant')
          return
        }
        await delay(PENDING_POLL_MS)
        continue
      }
      if (!hostProbed) {
        hostProbed = true
        deps.log('mac accessibility: OS grants injection; requesting the host verdict')
      }
      const hostVerdict = await readHost()
      if (hostVerdict === true) {
        deps.log('mac accessibility: grant effective without restart')
        return
      }
      if (now() >= deadline) {
        // Busy-blocked the whole window: the swap never found an idle gap, so
        // only a restart can pick the grant up. The plain "no grant" expiry
        // keeps its silent return.
        if (blockedByBusy && deps.canRestart()) {
          deps.notify?.('restartingTyping', 'window')
          deps.log('mac accessibility: pending window expired busy-blocked; restarting the host')
          try {
            await deps.restartHost()
          } catch (error) {
            deps.log(`mac accessibility: planned host restart failed: ${String(error)}`)
            return
          }
          await settleLoop()
        } else {
          deps.log('mac accessibility: pending window expired without a grant')
        }
        return
      }
      // The OS granted while the running Host still cannot inject — its
      // process cached a stale verdict (pre-protection builds evaluated
      // before the grant). An unknown Host verdict keeps waiting; the Host
      // may just be mid-restart.
      if (hostVerdict === false) {
        const recovery = await recoverInPlace()
        if (recovery === 'recovered' || disposed) return
        // A busy swap is "not now": keep polling — the utterance ends and the
        // next attempt may land. Only a genuine fallback reaches the restart
        // tier; a window spent entirely busy escalates at the deadline above.
        if (recovery === 'busy') {
          blockedByBusy = true
          await delay(PENDING_POLL_MS)
          continue
        }
        if (!deps.canRestart()) {
          deps.log('mac accessibility: host restart deferred — an update owns the backend right now')
          return
        }
        // The notice rides the bubble before the poll pauses for the swap; the
        // page's own hold keeps it visible across the reconnect gap.
        deps.notify?.('reconnectingMouse', 'window')
        deps.log('mac accessibility: grant effective for the OS, restarting the host to pick it up')
        try {
          await deps.restartHost()
        } catch (error) {
          deps.log(`mac accessibility: planned host restart failed: ${String(error)}`)
          return
        }
        await settleLoop()
        return
      }
      await delay(PENDING_POLL_MS)
    }
  }

  /**
   * The no-restart tier: swap the Host's vendor typer instance in place. The
   * BLE stack, sessions, and login stay untouched; only the injection context
   * — the part whose cached verdict went stale — is rebuilt.
   * @returns `recovered` when the swap landed and injection is confirmed;
   * `busy` when an utterance is in flight (retry on a later poll); `fallback`
   * when the in-place tier cannot apply (absent endpoint, unverified
   * candidate, or a swap that did not flip the probe).
   */
  const recoverInPlace = async (): Promise<'recovered' | 'busy' | 'fallback'> => {
    let outcome: 'swapped' | 'busy' | 'failed' | undefined
    try { outcome = await deps.rebuildTyper() } catch { outcome = undefined }
    if (outcome === undefined) {
      deps.log('mac accessibility: in-place rebuild unavailable (older host), falling back')
      return 'fallback'
    }
    if (outcome === 'busy') {
      deps.log('mac accessibility: in-place rebuild deferred — an utterance is in flight')
      return 'busy'
    }
    if (outcome !== 'swapped') {
      deps.log('mac accessibility: in-place rebuild did not verify (stale verdict is process-wide); falling back')
      return 'fallback'
    }
    // The swap's gate proved the candidate injects; confirm through the same
    // channel the closure trusts so the log line is the familiar one.
    deps.notify?.('permissionActive', 'brief')
    if (await readHost() === true) {
      deps.log('mac accessibility: grant effective after in-place typer rebuild (no restart, mouse untouched)')
      return 'recovered'
    }
    deps.log('mac accessibility: rebuild reported swapped but the probe still denies; falling back')
    return 'fallback'
  }

  const settleLoop = async (): Promise<void> => {
    const deadline = now() + SETTLE_MAX_MS
    for (;;) {
      const hostVerdict = await readHost()
      if (hostVerdict === true) {
        deps.log('mac accessibility: grant effective after host restart')
        return
      }
      if (now() >= deadline) {
        deps.log(`mac accessibility: host still cannot inject after restart (verdict=${String(hostVerdict)})`)
        return
      }
      await delay(SETTLE_POLL_MS)
    }
  }

  const initialTimer = schedule(INITIAL_DELAY_MS, () => { void evaluate() })
  return {
    trigger: () => { void evaluate() },
    // Ends the pending loop on quit: a closed backend would otherwise answer
    // undefined forever and the loop would poll to its 15-minute timeout.
    dispose: () => {
      disposed = true
      initialTimer()
    },
  }
}
