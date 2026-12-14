/**
 * The `ctx.voiceMouseClient` client service: one reference-counted
 * `voiceMouse.watch` stream shared by every viewer (the toolbar chip and the
 * settings page), so overlapping consumers see one stream and one model, and
 * the DPI dispatch passthrough. Errors surface through the snapshot; the
 * caller owns presentation.
 * @module @deepseek-ai/dsh-experimental-api-voice-mouse/client/service
 */
import { Service } from '@deepseek-ai/cordis';
import { RemoteStreamCarrierError } from '@deepseek-ai/dsh-api-gateway/client';
/** Owns the bare snapshot and the shared watch stream. */
export class ClientVoiceMouse extends Service {
    remote;
    model;
    state;
    entry;
    /**
     * @param ctx - client root Context.
     * @param remote - the Gateway stream factory plus the generated `voiceMouse` namespace, both resolved by the caller.
     * @param model - shared client voice-mouse model.
     */
    constructor(ctx, remote, model) {
        super(ctx, 'voiceMouseClient');
        this.remote = remote;
        this.model = model;
        this.state = model;
        ctx.effect(() => async () => {
            const open = this.entry;
            this.entry = undefined;
            if (open === undefined)
                return;
            open.stopped = true;
            // Cordis awaits an async disposer, so the fiber stays unloading until
            // the carrier iterator has closed and a successor plugin instance
            // cannot overlap one.
            await open.dispose().catch(() => undefined);
        }, 'voice-mouse.client.stream');
    }
    setDpi(sn, dpi) {
        return this.remote.voiceMouse.setDpi({ sn, dpi });
    }
    watch() {
        const existing = this.entry;
        if (existing !== undefined && !existing.stopped) {
            existing.refs += 1;
            return this.releaser(existing);
        }
        const entry = this.startWatch();
        this.entry = entry;
        return this.releaser(entry);
    }
    /** Release closures bind the exact entry they were minted for, never the current occupant. */
    releaser(entry) {
        let released = false;
        return () => {
            if (released)
                return;
            released = true;
            entry.refs -= 1;
            if (entry.refs > 0)
                return;
            if (this.entry === entry)
                this.entry = undefined;
            entry.stopped = true;
            void entry.dispose();
        };
    }
    startWatch() {
        const name = 'voice-mouse watch';
        /* jscpd:ignore-start -- deliberate symmetry with job-controller's
           ref-counted stream scaffolding; extracting it into the stable gateway
           client API is deferred until a third consumer arrives. */
        const stream = this.remote.$stream({
            name,
            open: signal => this.remote.voiceMouse.watch(signal),
            // The whole state has no natural end while it is watched: an end after
            // the first frame is a carrier interruption (a Host reload closes the
            // generation) and the next generation's whole set loses nothing. An end
            // before the first frame is terminal.
            ended: accepted => accepted
                ? new RemoteStreamCarrierError(`${name} ended before release`)
                : new Error(`${name} ended before its first frame`),
        });
        const entry = {
            refs: 1,
            stopped: false,
            dispose: () => stream.dispose(),
        };
        void (async () => {
            try {
                for await (const item of stream) {
                    this.model.replaced(item.value);
                    item.accept();
                }
            }
            catch (error) {
                // A terminal stream failure leaves nothing current to show; the model
                // drops the rows rather than keeping a stale set on screen.
                if (!entry.stopped)
                    this.model.failed(String(error));
            }
            finally {
                entry.stopped = true;
                void entry.dispose();
            }
        })();
        /* jscpd:ignore-end */
        return entry;
    }
}
//# sourceMappingURL=service.js.map