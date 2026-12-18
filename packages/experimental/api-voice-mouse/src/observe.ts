/** Whole-state device stream generation over the `ctx.voiceMouse` seam. */

import { WakeWaiter } from '@deepseek-ai/dsh-timeout'
import type { VoiceMouseService } from '@deepseek-ai/dsh-experimental-voice-input-umouse'
import type { VoiceMouseFrame } from './types.ts'

/**
 * Stream the device-table and provisioning projection: one snapshot frame on
 * open, then one after every service change notification. Whole-set frames;
 * there is no natural end, and the Remote stream carrier owns cancellation.
 * @param service - the active device-stack projection.
 * @param signal - generation cancellation owned by the Remote stream carrier.
 * @returns the snapshot frame sequence for one generation.
 */
export async function* streamVoiceMouse(
  service: VoiceMouseService,
  signal: AbortSignal,
): AsyncIterable<VoiceMouseFrame> {
  signal.throwIfAborted()
  const waiter = new WakeWaiter()
  // Subscribe before the first read so a change between the read and the
  // wait cannot be missed.
  const unsubscribe = service.subscribe(() => { waiter.wake() })
  const abort = (): void => { waiter.wake() }
  signal.addEventListener('abort', abort, { once: true })
  try {
    while (true) {
      const snapshot = service.getSnapshot()
      yield {
        type: 'snapshot',
        devices: snapshot.devices,
        provisioning: snapshot.provisioning,
        dpiOptions: snapshot.dpiOptions,
        voice: snapshot.voice,
        ...snapshot.injectionPermitted === undefined ? {} : { injectionPermitted: snapshot.injectionPermitted },
        ...snapshot.screenRecordingPermitted === undefined ? {} : { screenRecordingPermitted: snapshot.screenRecordingPermitted },
        ...snapshot.aiIntent === undefined ? {} : { aiIntent: snapshot.aiIntent },
        ...snapshot.aiWake === undefined ? {} : { aiWake: snapshot.aiWake },
        ...snapshot.linkWake === undefined ? {} : { linkWake: snapshot.linkWake },
        ...snapshot.wordProgress === undefined ? {} : { wordProgress: snapshot.wordProgress },
        ...snapshot.notice === undefined ? {} : { notice: snapshot.notice },
        textSelection: snapshot.textSelection,
      }
      await waiter.wait(signal)
      if (signal.aborted) return
    }
  } finally {
    unsubscribe()
    signal.removeEventListener('abort', abort)
  }
}
