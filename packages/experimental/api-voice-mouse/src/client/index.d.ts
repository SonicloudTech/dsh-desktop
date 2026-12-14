/**
 * Voice-mouse client half: installs `ctx.voiceMouseClient` (device rows,
 * provisioning statuses, DPI dispatch) over the generated `voiceMouse`
 * Remote namespace. The plugin resolves both Remote faces it drives while
 * its own context is current, because stream (re)opens run on caller
 * stacks — a React event, a carrier retry — whose dynamic context has not
 * declared `remote.voiceMouse`.
 * @module @deepseek-ai/dsh-experimental-api-voice-mouse/client
 */
import type { Context } from '@deepseek-ai/cordis';
export type { VoiceMouseSnapshot, VoiceMouseSource } from './model.ts';
export type { IVoiceMouseClient } from './service.ts';
export type { VoiceMouseAiIntent, VoiceMouseDevice, VoiceMouseFrame, VoiceMouseSetDpiRequest, VoiceMouseSetDpiValue, VoiceMouseStatus, VoiceMouseVoice, } from '../types.ts';
/** Required Client Remote services. */
export declare const inject: string[];
/**
 * Install the client voice-mouse service.
 * @param ctx - Client root Context.
 */
export declare function apply(ctx: Context): void;
//# sourceMappingURL=index.d.ts.map