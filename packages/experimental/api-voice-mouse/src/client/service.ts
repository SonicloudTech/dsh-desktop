/**
 * The `ctx.voiceMouseClient` client service: one reference-counted
 * `voiceMouse.watch` stream shared by every viewer (the toolbar chip and the
 * settings page), so overlapping consumers see one stream and one model, and
 * the DPI dispatch passthrough. Errors surface through the snapshot; the
 * caller owns presentation.
 * @module @deepseek-ai/dsh-experimental-api-voice-mouse/client/service
 */

import { Service, type Context } from '@deepseek-ai/cordis'
import { RemoteStreamCarrierError, type ClientRemote } from '@deepseek-ai/dsh-api-gateway/client'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { VoiceMouseFrame, VoiceMouseSetDpiRequest, VoiceMouseSetDpiValue } from '../types.ts'
import type { ClientVoiceMouseModel, VoiceMouseSource } from './model.ts'

/** The generated `voiceMouse` namespace face the service drives. */
export interface VoiceMouseRemote {
  /**
   * Open one whole-state watch generation.
   * @param signal - generation cancellation.
   * @returns the snapshot frame sequence of one generation.
   */
  watch(signal?: AbortSignal): AsyncIterable<VoiceMouseFrame>
  /**
   * Dispatch one DPI value to one device.
   * @param request - target device serial number and DPI value.
   * @returns the dispatch receipt, or the business/transport failure.
   */
  setDpi(request: VoiceMouseSetDpiRequest): Promise<RemoteResult<VoiceMouseSetDpiValue>>
}

/** Remote faces the service drives: the Gateway stream factory and the namespace. */
export interface VoiceMouseRemotes {
  readonly $stream: ClientRemote['$stream']
  readonly voiceMouse: VoiceMouseRemote
}

/** The client voice-mouse service face. */
export interface IVoiceMouseClient {
  /** Device rows and provisioning statuses. */
  readonly state: VoiceMouseSource
  /**
   * Keep the whole-state stream current; reference-counted, so the chip and
   * the settings page share one stream and the rows leave with the last.
   * @returns stop function releasing this watcher's reference.
   */
  watch(): () => void
  /**
   * Dispatch one DPI value from the settings surface. Pure RPC passthrough:
   * device state converges through the watch stream, and the caller owns
   * error presentation.
   * @param sn - target device serial number.
   * @param dpi - DPI value the deployment gear map knows.
   * @returns the dispatch receipt, or the business/transport failure.
   */
  setDpi(sn: string, dpi: number): Promise<RemoteResult<VoiceMouseSetDpiValue>>
}

/** One reference-counted stream. */
interface StreamEntry {
  refs: number
  stopped: boolean
  dispose: () => Promise<void>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** React-free client voice-mouse state and DPI dispatch. */
    voiceMouseClient: IVoiceMouseClient
  }
}

/** Owns the bare snapshot and the shared watch stream. */
export class ClientVoiceMouse extends Service implements IVoiceMouseClient {
  readonly state: VoiceMouseSource
  private entry: StreamEntry | undefined

  /**
   * @param ctx - client root Context.
   * @param remote - the Gateway stream factory plus the generated `voiceMouse` namespace, both resolved by the caller.
   * @param model - shared client voice-mouse model.
   */
  constructor(
    ctx: Context,
    private readonly remote: VoiceMouseRemotes,
    private readonly model: ClientVoiceMouseModel,
  ) {
    super(ctx, 'voiceMouseClient')
    this.state = model
    ctx.effect(() => async () => {
      const open = this.entry
      this.entry = undefined
      if (open === undefined) return
      open.stopped = true
      // Cordis awaits an async disposer, so the fiber stays unloading until
      // the carrier iterator has closed and a successor plugin instance
      // cannot overlap one.
      await open.dispose().catch(() => undefined)
    }, 'voice-mouse.client.stream')
  }

  setDpi(sn: string, dpi: number): Promise<RemoteResult<VoiceMouseSetDpiValue>> {
    return this.remote.voiceMouse.setDpi({ sn, dpi })
  }

  watch(): () => void {
    const existing = this.entry
    if (existing !== undefined && !existing.stopped) {
      existing.refs += 1
      return this.releaser(existing)
    }
    const entry = this.startWatch()
    this.entry = entry
    return this.releaser(entry)
  }

  /** Release closures bind the exact entry they were minted for, never the current occupant. */
  private releaser(entry: StreamEntry): () => void {
    let released = false
    return () => {
      if (released) return
      released = true
      entry.refs -= 1
      if (entry.refs > 0) return
      if (this.entry === entry) this.entry = undefined
      entry.stopped = true
      void entry.dispose()
    }
  }

  private startWatch(): StreamEntry {
    const name = 'voice-mouse watch'
    /* jscpd:ignore-start -- deliberate symmetry with job-controller's
       ref-counted stream scaffolding; extracting it into the stable gateway
       client API is deferred until a third consumer arrives. */
    const stream = this.remote.$stream<VoiceMouseFrame>({
      name,
      open: signal => this.remote.voiceMouse.watch(signal),
      // The whole state has no natural end while it is watched: an end after
      // the first frame is a carrier interruption (a Host reload closes the
      // generation) and the next generation's whole set loses nothing. An end
      // before the first frame is terminal.
      ended: accepted => accepted
        ? new RemoteStreamCarrierError(`${name} ended before release`)
        : new Error(`${name} ended before its first frame`),
    })
    const entry: StreamEntry = {
      refs: 1,
      stopped: false,
      dispose: () => stream.dispose(),
    }
    void (async () => {
      try {
        for await (const item of stream) {
          this.model.replaced(item.value)
          item.accept()
        }
      } catch (error) {
        // A terminal stream failure leaves nothing current to show; the model
        // drops the rows rather than keeping a stale set on screen.
        if (!entry.stopped) this.model.failed(String(error))
      } finally {
        entry.stopped = true
        void entry.dispose()
      }
    })()
    /* jscpd:ignore-end */
    return entry
  }
}
