/**
 * Swappable owner of the vendor typer instance. The agent and the service hold
 * this handle instead of the {@link Typer} itself so an Accessibility-grant
 * recovery can replace the underlying instance in place: the running host
 * process keeps its BLE device stack, session state, and login intact, and only
 * the injection context — whose trust verdict went stale before the grant — is
 * rebuilt.
 *
 * The handle also owns the suspended state: a stack booted while macOS had not
 * granted Accessibility never initializes the vendor instance, because the
 * dylib pins the first `typer_probe` verdict for the whole process lifetime and
 * an evaluation made untrusted would cost a host restart after the grant. A
 * suspended handle answers every operation with {@link TYPING_ACCESS_DENIED}
 * without touching the vendor lib at all, and the first successful swap lifts
 * the suspension.
 * @module voice-input-umouse/typer-handle
 */

import type { Typer } from '@deepseek-ai/dsh-experimental-device-sdk'

/**
 * The vendor code for "input injection denied" — Accessibility trust missing on
 * macOS, an elevated target window refusing SendInput (UIPI) on Windows. The
 * suspended state answers with it because injection is exactly what it lacks.
 */
export const TYPING_ACCESS_DENIED = -4

/**
 * Whether a stack booted under these facts must suspend its typer: darwin only
 * (Windows has no process-pinned verdict to protect), and only when the
 * desktop shell's boot-time signal said untrusted — an absent signal is a
 * plain host, a dev run, or an older shell, all of which keep today's
 * boot-time init.
 * @param platform - `process.platform` or a test double.
 * @param env - `process.env` or a test double.
 * @returns true when the typer must stay uninitialized until the grant.
 */
export function bootSuspendsTyper(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): boolean {
  return platform === 'darwin' && env.DSH_AX_TRUSTED === '0'
}

/**
 * The method surface the voice stack calls on a typer. Structural: the vendor
 * instance, this handle, and test doubles all satisfy it, so the agent depends
 * on the operations rather than the concrete class.
 */
export interface TyperSurface {
  sessionBegin(mode?: number): number
  sessionEnd(): number
  sessionAbort(): number
  feedPartial(utf8: string): number
  feedFinal(utf8: string): number
  typeText(utf8: string): number
  pasteText(utf8: string): number
  enter(count?: number): number
  copy(): number
  keyTap(vks: number[]): number
}

/**
 * Result of one swap attempt.
 * - `swapped`: the new instance verified and the old one was shut down.
 * - `busy`: a session is active; the caller should retry after it settles.
 * - `failed`: the replacement did not verify; the old instance is untouched.
 */
export type TyperSwapResult = 'swapped' | 'busy' | 'failed'

/** Builds a replacement vendor instance. */
export type TyperFactory = () => Typer

/** Session-idleness probe guarding a swap against in-flight utterances. */
export type TyperIdleProbe = () => boolean

/** Verdict gate: the fresh instance must probe injection-permitted before the swap commits. */
export type TyperTrustProbe = (typer: Typer) => boolean

/** Swappable typer owner forwarding the agent's calls to the current instance. */
export class TyperHandle implements TyperSurface {
  private current: Typer
  private suspended: boolean

  /**
   * @param initial - instance the stack booted with.
   * @param options - `suspended` boots the handle never-initialized: the vendor
   *  lib stays untouched (zero trust evaluations in this process) until a swap
   *  lands, which is the only path that can lift the suspension.
   */
  constructor(initial: Typer, options: { suspended?: boolean } = {}) {
    this.current = initial
    this.suspended = options.suspended === true
  }

  /** The instance every forwarding method currently targets. */
  get instance(): Typer { return this.current }

  /** Whether the handle is still waiting for its first trusted swap. */
  get isSuspended(): boolean { return this.suspended }

  /**
   * Atomically replace the vendor instance. The candidate is probed before its
   * typing thread spawns, and only a trusted candidate is initialized and
   * committed — a failed swap never leaves the stack without a working typer.
   * A successful swap also lifts a suspension: the gate's probe was the
   * process's first trust evaluation and it happened on the granted side.
   * @param factory - builds the replacement.
   * @param isIdle - refuses the swap while an utterance is being typed.
   * @param isTrusted - the verdict gate on the fresh instance.
   * @returns the swap outcome; `swapped` means all later calls hit the new instance.
   */
  swap(factory: TyperFactory, isIdle: TyperIdleProbe, isTrusted: TyperTrustProbe): TyperSwapResult {
    if (!isIdle()) return 'busy'
    let candidate: Typer
    try {
      candidate = factory()
    } catch {
      return 'failed'
    }
    try {
      if (!isTrusted(candidate)) {
        // The OS still serves this process a stale verdict: discard the
        // candidate (no thread has spawned — probe precedes init) and keep the
        // old instance serving.
        return 'failed'
      }
      candidate.init()
    } catch {
      try { candidate.shutdown() } catch { /* best-effort teardown of a half-built candidate */ }
      return 'failed'
    }
    const previous = this.current
    this.current = candidate
    this.suspended = false
    try { previous.shutdown() } catch { /* the committed swap tolerates a stuck old thread */ }
    return 'swapped'
  }

  sessionBegin(mode?: number): number { return this.suspended ? TYPING_ACCESS_DENIED : this.current.sessionBegin(mode) }
  sessionEnd(): number { return this.suspended ? TYPING_ACCESS_DENIED : this.current.sessionEnd() }
  sessionAbort(): number { return this.suspended ? TYPING_ACCESS_DENIED : this.current.sessionAbort() }
  feedPartial(utf8: string): number { return this.suspended ? TYPING_ACCESS_DENIED : this.current.feedPartial(utf8) }
  feedFinal(utf8: string): number { return this.suspended ? TYPING_ACCESS_DENIED : this.current.feedFinal(utf8) }
  typeText(utf8: string): number { return this.suspended ? TYPING_ACCESS_DENIED : this.current.typeText(utf8) }
  pasteText(utf8: string): number { return this.suspended ? TYPING_ACCESS_DENIED : this.current.pasteText(utf8) }
  enter(count?: number): number { return this.suspended ? TYPING_ACCESS_DENIED : this.current.enter(count) }
  copy(): number { return this.suspended ? TYPING_ACCESS_DENIED : this.current.copy() }
  keyTap(vks: number[]): number { return this.suspended ? TYPING_ACCESS_DENIED : this.current.keyTap(vks) }
}
