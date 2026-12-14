/**
 * React-free client voice-mouse state: the device table and provisioning
 * statuses fed by `voiceMouse.watch` frames. Pure data plus subscriptions —
 * transport wiring stays in the client service, UI stays in slot components.
 * @module @deepseek-ai/dsh-experimental-api-voice-mouse/client/model
 */
import { notifySubscribers } from '@deepseek-ai/dsh-client-store';
/** Owns the device rows and provisioning statuses behind the snapshot. */
export class ClientVoiceMouseModel {
    devices = [];
    provisioning = [];
    dpiOptions = [];
    aiIntent;
    error;
    listeners = new Set();
    snapshotCache = { devices: [], provisioning: [], dpiOptions: [] };
    snapshotDirty = false;
    getSnapshot() {
        if (this.snapshotDirty) {
            this.snapshotCache = {
                devices: this.devices,
                provisioning: this.provisioning,
                dpiOptions: this.dpiOptions,
                ...this.aiIntent === undefined ? {} : { aiIntent: this.aiIntent },
                ...this.error === undefined ? {} : { error: this.error },
            };
            this.snapshotDirty = false;
        }
        return this.snapshotCache;
    }
    subscribe(listener) {
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
    }
    /**
     * Replace the whole set from one watch frame.
     * @param frame - whole-state frame payload without the stream tag.
     */
    replaced(frame) {
        this.devices = frame.devices;
        this.provisioning = frame.provisioning;
        this.dpiOptions = frame.dpiOptions;
        this.aiIntent = frame.aiIntent;
        this.error = undefined;
        this.invalidate();
    }
    /**
     * Record a terminal stream failure.
     * @param message - terminal failure detail; rows clear alongside it.
     */
    failed(message) {
        this.error = message;
        this.devices = [];
        this.provisioning = [];
        this.dpiOptions = [];
        this.aiIntent = undefined;
        this.invalidate();
    }
    invalidate() {
        this.snapshotDirty = true;
        notifySubscribers(this.listeners, 'voice-mouse.client.snapshot');
    }
}
//# sourceMappingURL=model.js.map