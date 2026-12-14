/**
 * The `ctx.voiceMouseClient` client service: one reference-counted
 * `voiceMouse.watch` stream shared by every viewer (the toolbar chip and the
 * settings page), so overlapping consumers see one stream and one model, and
 * the DPI dispatch passthrough. Errors surface through the snapshot; the
 * caller owns presentation.
 * @module @deepseek-ai/dsh-experimental-api-voice-mouse/client/service
 */
import { Service, type Context } from '@deepseek-ai/cordis';
import { type ClientRemote } from '@deepseek-ai/dsh-api-gateway/client';
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol';
import type { VoiceMouseFrame, VoiceMouseSetDpiRequest, VoiceMouseSetDpiValue } from '../types.ts';
import type { ClientVoiceMouseModel, VoiceMouseSource } from './model.ts';
/** The generated `voiceMouse` namespace face the service drives. */
export interface VoiceMouseRemote {
    /**
     * Open one whole-state watch generation.
     * @param signal - generation cancellation.
     * @returns the snapshot frame sequence of one generation.
     */
    watch(signal?: AbortSignal): AsyncIterable<VoiceMouseFrame>;
    /**
     * Dispatch one DPI value to one device.
     * @param request - target device serial number and DPI value.
     * @returns the dispatch receipt, or the business/transport failure.
     */
    setDpi(request: VoiceMouseSetDpiRequest): Promise<RemoteResult<VoiceMouseSetDpiValue>>;
}
/** Remote faces the service drives: the Gateway stream factory and the namespace. */
export interface VoiceMouseRemotes {
    readonly $stream: ClientRemote['$stream'];
    readonly voiceMouse: VoiceMouseRemote;
}
/** The client voice-mouse service face. */
export interface IVoiceMouseClient {
    /** Device rows and provisioning statuses. */
    readonly state: VoiceMouseSource;
    /**
     * Keep the whole-state stream current; reference-counted, so the chip and
     * the settings page share one stream and the rows leave with the last.
     * @returns stop function releasing this watcher's reference.
     */
    watch(): () => void;
    /**
     * Dispatch one DPI value from the settings surface. Pure RPC passthrough:
     * device state converges through the watch stream, and the caller owns
     * error presentation.
     * @param sn - target device serial number.
     * @param dpi - DPI value the deployment gear map knows.
     * @returns the dispatch receipt, or the business/transport failure.
     */
    setDpi(sn: string, dpi: number): Promise<RemoteResult<VoiceMouseSetDpiValue>>;
}
declare module '@deepseek-ai/cordis' {
    interface Context {
        /** React-free client voice-mouse state and DPI dispatch. */
        voiceMouseClient: IVoiceMouseClient;
    }
}
/** Owns the bare snapshot and the shared watch stream. */
export declare class ClientVoiceMouse extends Service implements IVoiceMouseClient {
    private readonly remote;
    private readonly model;
    readonly state: VoiceMouseSource;
    private entry;
    /**
     * @param ctx - client root Context.
     * @param remote - the Gateway stream factory plus the generated `voiceMouse` namespace, both resolved by the caller.
     * @param model - shared client voice-mouse model.
     */
    constructor(ctx: Context, remote: VoiceMouseRemotes, model: ClientVoiceMouseModel);
    setDpi(sn: string, dpi: number): Promise<RemoteResult<VoiceMouseSetDpiValue>>;
    watch(): () => void;
    /** Release closures bind the exact entry they were minted for, never the current occupant. */
    private releaser;
    private startWatch;
}
//# sourceMappingURL=service.d.ts.map