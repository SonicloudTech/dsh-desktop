/**
 * Voice-mouse client half: installs `ctx.voiceMouseClient` (device rows,
 * provisioning statuses, DPI dispatch) over the generated `voiceMouse`
 * Remote namespace. The plugin resolves both Remote faces it drives while
 * its own context is current, because stream (re)opens run on caller
 * stacks — a React event, a carrier retry — whose dynamic context has not
 * declared `remote.voiceMouse`.
 * @module @deepseek-ai/dsh-experimental-api-voice-mouse/client
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-experimental-api-voice-mouse/remote'
import { ClientVoiceMouseModel } from './model.ts'
import { ClientVoiceMouse } from './service.ts'

export type { VoiceMouseSnapshot, VoiceMouseSource } from './model.ts'
// The `ctx.voiceMouseClient` contract. Its module also carries the Context
// augmentation that declares `ctx.voiceMouseClient`, which reaches consumers
// only through this export: declaration emit drops the value import above.
export type { IVoiceMouseClient } from './service.ts'
export type {
  VoiceMouseAiIntent, VoiceMouseDevice, VoiceMouseFrame, VoiceMouseSetDpiRequest, VoiceMouseSetDpiValue,
  VoiceMouseStatus, VoiceMouseVoice,
} from '../types.ts'

/** Required Client Remote services. */
export const inject = ['remote', 'remote.voiceMouse']

/**
 * Install the client voice-mouse service.
 * @param ctx - Client root Context.
 */
export function apply(ctx: Context): void {
  // Read the namespace now, not inside `startWatch`: see the module JSDoc.
  const { remote } = ctx
  const { voiceMouse } = remote
  new ClientVoiceMouse(ctx, { $stream: options => remote.$stream(options), voiceMouse }, new ClientVoiceMouseModel())
}
