/**
 * Coalescing sleep for the observation generators: an abortable window that
 * coalesces bursts into bounded frames; the wake-flag waiter the generators
 * share is `WakeWaiter` from dsh-timeout.
 * @module @deepseek-ai/dsh-api-job-controller/wake
 */

/**
 * Sleep for the coalescing window, or return at once when aborted.
 * @param ms - window in milliseconds.
 * @param signal - generation cancellation.
 * @returns settles after the window or on abort.
 */
export function sleep(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve()
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms)
    function done(): void {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    signal.addEventListener('abort', done, { once: true })
  })
}
