/**
 * Host voice-mouse Remote owner: streams the online-device table and
 * per-SN provisioning statuses to browsers over the generated `voiceMouse`
 * namespace, and dispatches one DPI value to one device on a human's behalf.
 * @module @deepseek-ai/dsh-experimental-api-voice-mouse
 */

import { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-experimental-voice-input-umouse'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { streamVoiceMouse } from './observe.ts'
import type {
  VoiceMouseFrame, VoiceMouseProbeInjectionValue, VoiceMouseRebuildTyperValue,
  VoiceMouseSetDpiRequest, VoiceMouseSetDpiValue, VoiceMouseStateValue,
  VoiceMouseTextSelectionTranslateRequest, VoiceMouseTextSelectionTranslateValue,
} from './types.ts'

export type * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Host voice-mouse Remote namespace owner. */
    voiceMouseController: VoiceMouseController
  }
}

/** Host service backing the generated `ctx.remote.voiceMouse` namespace. */
export class VoiceMouseController extends TypertRemoteService {
  static inject = ['voiceMouse', 'typert']

  static Config = z.object({})

  /**
   * @param ctx - Host context carrying the active device-stack projection.
   * @param config - deployment policy (none today; the shape keeps the loader contract).
   */
  constructor(ctx: Context, config: Config) {
    super(ctx, 'voiceMouseController', { namespace: 'voiceMouse' })
    void config
  }

  /**
   * Stream the whole device-table and provisioning state: one frame on open,
   * then one after every change. The stream has no natural end; the carrier
   * closes it.
   * @param signal - stream lifetime.
   * @returns the snapshot frame sequence.
   */
  @Remote({ mode: 'stream' })
  watch(signal: AbortSignal): AsyncIterable<VoiceMouseFrame> {
    return streamVoiceMouse(this.ctx.voiceMouse, signal)
  }

  /**
   * Read the whole device-table and provisioning state once. The welcome
   * bridge speaks unary requests only, so the login gate polls this instead
   * of holding the stream open.
   * @returns the current snapshot without the stream frame tag.
   */
  @Remote('state')
  state(): VoiceMouseStateValue {
    const snapshot = this.ctx.voiceMouse.getSnapshot()
    return {
      devices: snapshot.devices,
      provisioning: snapshot.provisioning,
      dpiOptions: snapshot.dpiOptions,
      voice: snapshot.voice,
      ...snapshot.injectionPermitted === undefined ? {} : { injectionPermitted: snapshot.injectionPermitted },
      ...snapshot.aiIntent === undefined ? {} : { aiIntent: snapshot.aiIntent },
      ...snapshot.aiWake === undefined ? {} : { aiWake: snapshot.aiWake },
      ...snapshot.linkWake === undefined ? {} : { linkWake: snapshot.linkWake },
      ...snapshot.wordProgress === undefined ? {} : { wordProgress: snapshot.wordProgress },
      ...snapshot.notice === undefined ? {} : { notice: snapshot.notice },
      textSelection: snapshot.textSelection,
    }
  }

  /**
   * Re-run the vendor injection-capability probe and return the fresh verdict.
   * The desktop's permission closure polls this after guiding the user to the
   * Accessibility pane: this is the "can the running Host inject right now"
   * channel, as distinct from the main process's own trust read.
   * @returns the freshly probed permission.
   */
  @Remote('probeInjection')
  probeInjection(): VoiceMouseProbeInjectionValue {
    return { injectionPermitted: this.ctx.voiceMouse.reprobeInjection() ?? false }
  }

  /**
   * Swap the vendor typer instance inside the running Host: the no-restart
   * recovery tier for an Accessibility grant whose verdict went stale in the
   * process that evaluated before it. The desktop closure calls this first and
   * escalates to a Host restart only when it does not come back `swapped`.
   * @returns the swap outcome.
   */
  @Remote('rebuildTyper')
  rebuildTyper(): VoiceMouseRebuildTyperValue {
    return { outcome: this.ctx.voiceMouse.rebuildTyper() ?? 'failed' }
  }

  /**
   * Dispatch one DPI value to one online device through the firmware gear
   * map. The firmware does not acknowledge software settings, so the receipt
   * covers channel admission only; unmapped values and unknown serials are
   * rejected loud.
   * @param request - target device serial number and DPI value.
   * @returns the dispatch receipt.
   */
  @Remote('setDpi')
  setDpi(request: VoiceMouseSetDpiRequest): VoiceMouseSetDpiValue {
    try {
      this.ctx.voiceMouse.setDpi(request.sn, request.dpi)
      return { applied: true }
    } catch (error) {
      throw new RemoteError('voice-mouse/dpi-rejected', String(error), {
        sn: request.sn,
        dpi: request.dpi,
      })
    }
  }

  /**
   * Translate one captured selection through the SiniCloud text-translate
   * endpoint. Errors carry the provider's message; the desktop result window
   * falls back to echoing the original text.
   * @param request - text and direction.
   * @returns the translated text.
   */
  @Remote('textSelectionTranslate')
  async textSelectionTranslate(request: VoiceMouseTextSelectionTranslateRequest): Promise<VoiceMouseTextSelectionTranslateValue> {
    return { resultText: await this.ctx.voiceMouse.translateText(request.text, request.from, request.to) }
  }
}

/** Voice-mouse controller deployment policy. */
export interface Config {}

export default VoiceMouseController
