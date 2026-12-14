/** Browser entry for the optional voice-mouse Remote contribution and settings surfaces. */
import type { Context } from '@deepseek-ai/cordis'
import voiceMouseRemote from '@deepseek-ai/dsh-experimental-api-voice-mouse/remote'
import { mountVoiceMouseUi } from './mount.ts'

export { inject } from './mount.ts'
export type { VoiceMouseInjected } from './mount.ts'

/**
 * Activate the experimental voice-mouse contribution.
 * @param ctx - Client runtime.
 * @returns complete UI and Remote disposer.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  return await mountVoiceMouseUi(ctx, voiceMouseRemote)
}
