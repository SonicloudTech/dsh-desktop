/**
 * Voice-mouse client half: installs `ctx.voiceMouseClient` (device rows,
 * provisioning statuses, DPI dispatch) over the generated `voiceMouse`
 * Remote namespace. The plugin resolves both Remote faces it drives while
 * its own context is current, because stream (re)opens run on caller
 * stacks — a React event, a carrier retry — whose dynamic context has not
 * declared `remote.voiceMouse`.
 * @module @deepseek-ai/dsh-experimental-api-voice-mouse/client
 */
import { ClientVoiceMouseModel } from "./model.js";
import { ClientVoiceMouse } from "./service.js";
/** Required Client Remote services. */
export const inject = ['remote', 'remote.voiceMouse'];
/**
 * Install the client voice-mouse service.
 * @param ctx - Client root Context.
 */
export function apply(ctx) {
    // Read the namespace now, not inside `startWatch`: see the module JSDoc.
    const { remote } = ctx;
    const { voiceMouse } = remote;
    new ClientVoiceMouse(ctx, { $stream: options => remote.$stream(options), voiceMouse }, new ClientVoiceMouseModel());
}
//# sourceMappingURL=index.js.map