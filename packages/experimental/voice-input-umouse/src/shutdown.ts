/**
 * Three-stage shutdown for the vendor libraries. koffi cross-thread delivery
 * blocks the library thread until the JS callback returns, so destroying
 * synchronously can deadlock against an in-flight delivery (vendor-measured
 * hang, 2026-08-18): unregister callbacks first, let the event loop drain the
 * in-flight trampoline queue, then close each library.
 */

/** The three vendor handles this plugin owns, in shutdown order. */
export interface ShutdownTargets {
  /** uMouseSdk binding: `unregisterCallbacks()` then `stop()`. */
  umouse: { unregisterCallbacks(): void; stop(): void }
  /** AsrTools binding: `clearCallbacks()` then `destroy()`; cancel an active session first. */
  /** Typer binding: `setLogCallback(null)` then `shutdown()`. */
  typer: { setLogCallback(cb: null): void; shutdown(): void }
}

/** Test seams for the drain wait. */
export interface ShutdownInternals {
  /** Replaces the 50 ms drain delay; defaults to `setTimeout`. */
  wait?: () => Promise<void>
}

/**
 * Run the three-stage teardown: detach callbacks, drain in-flight deliveries,
 * then destroy each library. Every stage swallows per-target errors so one
 * broken handle cannot block the rest.
 * @param targets - the vendor handles to tear down.
 * @param internals - test seam for the drain wait.
 * @returns after every library is closed (or its close failed harmlessly).
 */
export async function shutdownVendor(targets: ShutdownTargets, internals: ShutdownInternals = {}): Promise<void> {
  const wait = internals.wait ?? (() => new Promise<void>((resolve) => {
    setTimeout(resolve, 50)
  }))
  // Stage 1: detach callbacks so library threads stop entering JS.
  try {
    targets.umouse.unregisterCallbacks()
  } catch { /* already stopped */ }
  try {
  } catch { /* already cleared */ }
  try {
    targets.typer.setLogCallback(null)
  } catch { /* no callback registered */ }
  // Stage 2: let the event loop drain in-flight trampoline deliveries.
  await wait()
  // Stage 3: close each library.
  try {
    targets.umouse.stop()
  } catch { /* double stop is tolerated */ }
  try {
  } catch { /* state probe failed; destroy anyway */ }
  try {
  } catch { /* already destroyed */ }
  try {
    targets.typer.shutdown()
  } catch { /* already shut down */ }
}
