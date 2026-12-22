/**
 * ScreenTool capture controller: owns the vendor client-library handle for the
 * host process. The helper process carries every capture surface (selection,
 * annotation, pins, scroll), so this controller only eagerly connects it,
 * routes connection events into the verbose log, keeps the helper visually
 * ours (app icon), delivers the cloud-service authorization the plugin
 * fetched, and runs the exit teardown — pins alive at teardown detach with
 * the helper instead of being closed under the user.
 *
 * Event red line: helper events may carry service tokens, result links, and
 * image or recognition content in their payloads; the router logs the event
 * type and a small set of lifecycle fields only, never the JSON body or the
 * payload.
 *
 * @module voice-input-umouse/screentool
 */

import type { ScreenTool } from '@deepseek-ai/dsh-experimental-device-sdk'

/** Helper connect timeout; a first capture that spawns the helper pays this once. */
const CONNECT_TIMEOUT_MS = 8_000

/**
 * One host-actionable helper event, already stripped to its safe fields. The
 * word-result payload Buffer is a completed copy the consumer may retain.
 */
export type ScreenToolHostEvent =
  | { readonly kind: 'connected' }
  | { readonly kind: 'disconnected' }
  | { readonly kind: 'services-changed'; readonly services: { readonly ocr: boolean; readonly translate: boolean; readonly word: boolean } }
  | { readonly kind: 'service-auth-expired'; readonly service: string }
  | { readonly kind: 'word-started' }
  | { readonly kind: 'word-result'; readonly filename: string; readonly payload: Buffer }
  | { readonly kind: 'word-failed'; readonly code: string }
  | { readonly kind: 'connect-failed'; readonly code: string }
  | { readonly kind: 'permission-state'; readonly screen: boolean }
  | { readonly kind: 'capture-error'; readonly code: string }

/** Constructor dependencies; every one is a test seam. */
export interface ScreenToolControllerDeps {
  /** Vendor binding instance with its event/log listeners attachable. */
  sct: ScreenTool
  /** Helper executable path passed to `setHelperPath`. */
  helperPath: string
  /** Helper window icon source; the host's own executable reuses the app icon. */
  iconPath: string
  /** Verbose log sink (0 info, 1 warn, 2 error). */
  log: (level: 0 | 1 | 2, message: string) => void
  /**
   * Trigger admission policy read per press: a string refuses the trigger
   * (logged as the refusal reason) and swallows the press; undefined allows it.
   * The login policy itself lives in the plugin wiring, not here.
   */
  canCapture?: () => string | undefined
  /**
   * Host-actionable events (services receipts, auth expiry, word lifecycle,
   * helper-launch failures). Invoked on the binding's trampoline — handlers
   * must hand any heavy work (file writes, network) to the event loop.
   */
  onHostEvent?: (event: ScreenToolHostEvent) => void
}

/** One routed helper event frame; the controller keeps the safe fields only. */
interface RoutedEvent {
  type: string
  reason?: unknown
  code?: unknown
  message?: unknown
  filename?: unknown
  service?: unknown
  http_status?: unknown
  pins_alive?: unknown
  capturing?: unknown
  helper_ver?: unknown
  capabilities?: unknown[]
  services?: unknown
  perm_screen?: unknown
}

export class ScreenToolController {
  private readonly sct: ScreenTool
  private disposed = false
  /** Live pin count: a state_report baseline plus pin_opened/pin_closed deltas. */
  private pinsAlive = 0

  constructor(private readonly deps: ScreenToolControllerDeps) {
    this.sct = deps.sct
    this.sct.on('event', (json: string, payload: Buffer | null) => { this.routeEvent(json, payload) })
    this.sct.on('log', (level: number, message: string) => {
      // The SDK's internal diagnostics carry the word-task lifecycle (task
      // ids, raw status replies) the host events never expose; info level
      // forwards into the verbose sink, debug stays out. The SDK's own red
      // line keeps tokens and result links out of this channel.
      if (level >= 1) this.deps.log(level >= 2 ? 1 : 0, `screentool: ${message}`)
    })
  }

  /** Configure the helper path and eagerly connect: a mouse screenshot key must
   * open the capture overlay instantly, never pay a cold helper spawn. */
  start(): void {
    const rc = this.sct.setHelperPath(this.deps.helperPath)
    if (rc !== 0) {
      this.deps.log(2, `screentool: helper 路径下发失败（${rc}）`)
      return
    }
    this.sct.connectAsync(CONNECT_TIMEOUT_MS)
  }

  /**
   * Trigger one capture; the caller (the agent's M-key action) decides how to
   * treat the return code — SCT_ERR.BUSY is the SDK's repeat-press contract.
   * A refused admission policy returns 0 with its own log line: the press was
   * handled, so the agent stays silent instead of reporting a dispatch failure.
   * @param trigger source tag the SDK echoes into its analytics.
   * @returns the vendor return code, or 0 for a policy-refused press.
   */
  startCapture(trigger: string): number {
    const refusal = this.deps.canCapture?.()
    if (refusal !== undefined) {
      this.deps.log(1, `screentool: ${refusal}，截图已忽略`)
      return 0
    }
    return this.sct.startCapture(trigger)
  }

  /**
   * Deliver the cloud-service authorization snapshot (or any runtime config).
   * `services` whole-replaces, so the caller always sends the complete
   * snapshot; the receipt arrives through `services-changed`.
   * @param utf8Json complete configuration JSON, without a top-level `type`.
   * @returns the vendor return code.
   */
  setConfig(utf8Json: string): number {
    return this.sct.setConfig(utf8Json)
  }

  /** Exit teardown: pins alive keep the helper detached (they survive the app);
   * otherwise the helper closes with the host. Idempotent. */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    const policy = this.pinsAlive > 0 ? 'keep_detached' : 'close_now'
    if (this.pinsAlive > 0) {
      this.deps.log(0, `screentool: 退出保留贴图 ${this.pinsAlive} 张（helper 游离）`)
    }
    this.sct.close(policy)
  }

  /**
   * Route one helper event frame. Handler discipline: this runs on the binding's
   * trampoline (synchronous, library thread behind it), so nothing here may
   * block or throw.
   */
  private routeEvent(json: string, payload: Buffer | null): void {
    let event: RoutedEvent
    try {
      event = JSON.parse(json) as RoutedEvent
    } catch {
      this.deps.log(1, 'screentool: 无法解析的事件帧，已丢弃')
      return
    }
    const type = typeof event.type === 'string' ? event.type : '?'
    switch (type) {
      case 'hello_ack':
        this.deps.log(0, `screentool: helper 握手成功（ver ${String(event.helper_ver ?? '?')}，能力 ${(Array.isArray(event.capabilities) ? event.capabilities : []).join('/')}）`)
        return
      case 'connected':
        // Re-assert on every (re)connect: a relaunched helper starts with its
        // default icon, and the query seeds the pin baseline for teardown.
        this.sct.setAppIcon(this.deps.iconPath)
        this.sct.queryState()
        this.deps.log(0, 'screentool: helper 已连接')
        this.deps.onHostEvent?.({ kind: 'connected' })
        return
      case 'disconnected':
        this.deps.log(1, `screentool: helper 连接断开（${String(event.reason ?? '?')}）`)
        this.deps.onHostEvent?.({ kind: 'disconnected' })
        return
      case 'connect_failed':
        this.deps.log(1, `screentool: helper 连接失败（code ${String(event.code ?? '?')}：${typeof event.message === 'string' ? event.message.slice(0, 120) : '?'}）`)
        this.deps.onHostEvent?.({ kind: 'connect-failed', code: typeof event.code === 'string' ? event.code : '' })
        return
      case 'state_report':
        if (typeof event.pins_alive === 'number') this.pinsAlive = event.pins_alive
        // The macOS helper reports its Screen Recording TCC verdict here after
        // every connect/query; a false verdict refuses every capture with a
        // permission_required session end, so the projection must see it.
        if (typeof event.perm_screen === 'boolean') this.deps.onHostEvent?.({ kind: 'permission-state', screen: event.perm_screen })
        return
      case 'pin_opened':
        this.pinsAlive += 1
        return
      case 'pin_closed':
        this.pinsAlive = Math.max(0, this.pinsAlive - 1)
        return
      case 'session_started':
      case 'session_ended':
        this.deps.log(0, `screentool: 截图会话 ${type === 'session_started' ? '开始' : `结束（${String(event.reason ?? '?')}）`}`)
        return
      case 'services_changed': {
        // The receipt names each service's availability; never echo links.
        const record = event.services as Record<string, unknown> | null
        const boolean = (value: unknown): boolean => value === true
        this.deps.onHostEvent?.({
          kind: 'services-changed',
          services: {
            ocr: boolean(record?.ocr),
            translate: boolean(record?.translate),
            word: boolean(record?.word),
          },
        })
        return
      }
      case 'service_auth_expired':
        this.deps.log(1, `screentool: 授权失效（${String(event.service ?? '?')}），等待重取`)
        this.deps.onHostEvent?.({ kind: 'service-auth-expired', service: typeof event.service === 'string' ? event.service : '' })
        return
      case 'word_started':
        this.deps.log(0, 'screentool: 文档转换开始')
        this.deps.onHostEvent?.({ kind: 'word-started' })
        return
      case 'word_result': {
        // The payload is the finished DOCX copy; the consumer hands it to the
        // event loop for writing — never log or serialize it.
        const filename = typeof event.filename === 'string' && event.filename !== ''
          ? event.filename.replace(/[\\/\u0000]/gu, '') : 'screenshot.docx'
        if (payload === null || payload.length === 0) {
          this.deps.log(1, 'screentool: 文档转换结果为空')
          this.deps.onHostEvent?.({ kind: 'word-failed', code: 'empty_payload' })
          return
        }
        this.deps.onHostEvent?.({ kind: 'word-result', filename, payload })
        return
      }
      case 'word_failed':
        this.deps.log(1, `screentool: 文档转换失败（${String(event.code ?? '?')}）`)
        this.deps.onHostEvent?.({ kind: 'word-failed', code: typeof event.code === 'string' ? event.code : '' })
        return
      case 'service_error':
        // Pairs with word_failed above; the envelope's service/code/http_status
        // are the diagnosable facts (the SDK never puts content here).
        this.deps.log(1, `screentool: 服务错误（${String(event.service ?? '?')}，code ${String(event.code ?? '?')}，http ${String(event.http_status ?? '?')}）`)
        return
      case 'error':
        // A refused capture (permission_screen_required on macOS) ends the
        // session before any UI; the code is the only actionable fact.
        this.deps.log(1, `screentool: 截图错误（code ${typeof event.code === 'string' ? event.code : '?'}：${typeof event.message === 'string' ? event.message.slice(0, 120) : '?'}）`)
        this.deps.onHostEvent?.({ kind: 'capture-error', code: typeof event.code === 'string' ? event.code : '' })
        return
      default:
        // The remaining types (capture_confirmed, ocr_*, translation_result,
        // language_*, theme_list) either carry payload content the helper
        // already displayed or answer queries this host never asks; the type
        // alone is the loggable fact.
        this.deps.log(0, `screentool: 事件 ${type}`)
    }
  }
}
