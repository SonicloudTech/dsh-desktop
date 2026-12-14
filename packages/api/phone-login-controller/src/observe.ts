/** Whole-state login stream generation over the `ctx.phoneLogin` seam. */

import { WakeWaiter } from '@deepseek-ai/dsh-timeout'
import type { PhoneLoginService } from '@deepseek-ai/dsh-phone-login'
import type { PhoneLoginFrame } from './types.ts'

/**
 * Yield the login state as snapshot frames: the first on open, one more after
 * every service transition (load, verification, expiry, sign-out). Frames
 * replace the whole state, and the Remote stream carrier owns cancellation.
 * @param service - the active login service.
 * @param signal - generation cancellation owned by the Remote stream carrier.
 * @returns the frame sequence for one generation.
 */
export async function* streamPhoneLogin(
  service: PhoneLoginService,
  signal: AbortSignal,
): AsyncIterable<PhoneLoginFrame> {
  signal.throwIfAborted()
  const waiter = new WakeWaiter()
  // Registration precedes the first read so a transition during the read still
  // wakes the next frame.
  const stop = service.subscribe(() => { waiter.wake() })
  const onAbort = (): void => { waiter.wake() }
  signal.addEventListener('abort', onAbort, { once: true })
  try {
    for (;;) {
      const { session, ended } = service.getState()
      yield { type: 'snapshot', session, ended }
      await waiter.wait(signal)
      if (signal.aborted) return
    }
  } finally {
    stop()
    signal.removeEventListener('abort', onAbort)
  }
}
