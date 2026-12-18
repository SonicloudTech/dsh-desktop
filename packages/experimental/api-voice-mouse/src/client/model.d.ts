/**
 * React-free client voice-mouse state: the device table and provisioning
 * statuses fed by `voiceMouse.watch` frames. Pure data plus subscriptions —
 * transport wiring stays in the client service, UI stays in slot components.
 * @module @deepseek-ai/dsh-experimental-api-voice-mouse/client/model
 */
import type { VoiceMouseAiIntent, VoiceMouseDevice, VoiceMouseStatus } from '../types.ts';
/** Immutable client voice-mouse state. */
export interface VoiceMouseSnapshot {
    /** Latest whole-set device rows; empty before the first frame. */
    readonly devices: readonly VoiceMouseDevice[];
    /** Latest provisioning outcome per half. */
    readonly provisioning: readonly VoiceMouseStatus[];
    /** DPI values the deployment gear map knows, ascending. */
    readonly dpiOptions: readonly number[];
    /** Latest AI-key voice intent; absent before the first one this run. */
    readonly aiIntent?: VoiceMouseAiIntent;
    /** Terminal stream failure; absent while the stream is live or unsettled. */
    readonly error?: string;
    /** Whether macOS Screen Recording is granted to the capture helper; darwin-only projection, absent elsewhere and before the first frame. */
    readonly screenRecordingPermitted?: boolean;
}
/** Bare observable source for the client voice-mouse snapshot. */
export interface VoiceMouseSource {
    /** Read the identity-stable current snapshot. */
    getSnapshot(): VoiceMouseSnapshot;
    /**
     * Subscribe to snapshot changes.
     * @param listener - invalidation callback.
     * @returns unsubscribe function.
     */
    subscribe(listener: () => void): () => void;
}
/** Owns the device rows and provisioning statuses behind the snapshot. */
export declare class ClientVoiceMouseModel implements VoiceMouseSource {
    private devices;
    private provisioning;
    private dpiOptions;
    private aiIntent;
    private error;
    private readonly listeners;
    private snapshotCache;
    private snapshotDirty;
    getSnapshot(): VoiceMouseSnapshot;
    subscribe(listener: () => void): () => void;
    /**
     * Replace the whole set from one watch frame.
     * @param frame - whole-state frame payload without the stream tag.
     */
    replaced(frame: {
        devices: readonly VoiceMouseDevice[];
        provisioning: readonly VoiceMouseStatus[];
        dpiOptions: readonly number[];
        aiIntent?: VoiceMouseAiIntent;
    }): void;
    /**
     * Record a terminal stream failure.
     * @param message - terminal failure detail; rows clear alongside it.
     */
    failed(message: string): void;
    private invalidate;
}
//# sourceMappingURL=model.d.ts.map