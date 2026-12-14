/**
 * Typed emitter base for the recognition-session event surface: a closed
 * listener table instead of `EventEmitter`'s `any`-typed signatures, so both
 * implementations and test fakes stay fully typed.
 * @module voice-input-umouse/asr-session
 */

import type { AsrSessionState } from './asr-session.ts'

/** Listener tables for the four session events. */
export interface AsrSessionListenerSets {
  state: Set<(state: AsrSessionState) => void>
  intermediate: Set<(text: string) => void>
  final: Set<(text: string, translation?: string) => void>
  error: Set<(code: string, message: string) => void>
}

/**
 * Minimal typed emitter: `on` returns the disposer, matching the registration
 * conventions of {@link AsrSessionEvents}.
 */
export class TypedAsrEmitter {
  private readonly listeners: AsrSessionListenerSets = {
    state: new Set(),
    intermediate: new Set(),
    final: new Set(),
    error: new Set(),
  }

  /** Observe session states; the disposer removes the listener.
   * @param event - the literal `'state'`.
   * @param listener - receives each state change.
   * @returns unsubscribe function.
   */
  on(event: 'state', listener: (state: AsrSessionState) => void): () => void
  /** Observe rolling intermediates and finished sentences.
   * @param event - the literal `'intermediate'`.
   * @param listener - receives the sentence text; finals also carry that
   * sentence's translation when the session runs live translation.
   * @returns unsubscribe function.
   */
  on(event: 'intermediate', listener: (text: string) => void): () => void
  /** Observe finished sentences.
   * @param event - the literal `'final'`.
   * @param listener - receives the sentence text and, during live
   * translation, that sentence's translation.
   * @returns unsubscribe function.
   */
  on(event: 'final', listener: (text: string, translation?: string) => void): () => void
  /** Observe terminal failure detail.
   * @param event - the literal `'error'`.
   * @param listener - receives the error label and message.
   * @returns unsubscribe function.
   */
  on(event: 'error', listener: (code: string, message: string) => void): () => void
  on(event: keyof AsrSessionListenerSets, listener: (...args: never[]) => void): () => void {
    this.listeners[event].add(listener as never)
    return () => { this.listeners[event].delete(listener as never) }
  }

  /** Deliver one state to its listeners. */
  protected emitState(state: AsrSessionState): void {
    for (const listener of [...this.listeners.state]) listener(state)
  }

  /** Deliver one intermediate. */
  protected emitIntermediate(text: string): void {
    for (const listener of [...this.listeners.intermediate]) listener(text)
  }

  /** Deliver one final sentence, with its translation when the session provides one. */
  protected emitFinal(text: string, translation?: string): void {
    for (const listener of [...this.listeners.final]) listener(text, translation)
  }

  /** Deliver one error detail. */
  protected emitError(code: string, message: string): void {
    for (const listener of [...this.listeners.error]) listener(code, message)
  }

  /**
   * Deliver one state from outside the session implementation; test fakes and
   * adapters use this to drive the agent without subclassing.
   * @param event - the literal `'state'`.
   * @param state - the state to deliver.
   */
  dispatch(event: 'state', state: AsrSessionState): void
  /**
   * Deliver one intermediate or finished sentence from outside the session.
   * @param event - the literal `'intermediate'` or `'final'`.
   * @param text - the sentence text to deliver.
   * @param translation - that sentence's translation during live translation.
   */
  dispatch(event: 'intermediate' | 'final', text: string, translation?: string): void
  /**
   * Deliver one terminal failure from outside the session.
   * @param event - the literal `'error'`.
   * @param code - the error label to deliver.
   * @param message - the error detail to deliver.
   */
  dispatch(event: 'error', code: string, message: string): void
  dispatch(event: keyof AsrSessionListenerSets, ...args: [AsrSessionState] | [string]   | [string, string]): void {
    if (event === 'state') {
      this.emitState(args[0] as [AsrSessionState] extends [infer S] ? S : never)
    } else if (event === 'error') {
      const [code, message] = args as [string, string]
      this.emitError(code, message)
    } else if (event === 'final') {
      const [text, translation] = args as [string, string?]
      this.emitFinal(text, translation)
    } else {
      this.emitIntermediate((args as [string])[0])
    }
  }
}
