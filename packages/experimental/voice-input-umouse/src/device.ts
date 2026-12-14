/**
 * Mouse device table: online-device snapshots derived from uMouseSdk events.
 * The table deduplicates heartbeat frames, classifies real serial numbers
 * (transient `usb-…`/`ble-…` identities are not SNs), flags low battery, and
 * surfaces SDK warnings with pairing-repair deduplication.
 */

import type { UMouseSdk, UmDeviceListing } from '@deepseek-ai/dsh-experimental-device-sdk'

/** One online device as tracked by the table. */
export interface DeviceEntry {
  /** Device identity: the SN once resolved, or a transient id before that. */
  id: string
  /** Real serial number, or null while the identity is still transient. */
  sn: string | null
  /** Battery percentage (0–100) when the last heartbeat carried one. */
  battery: number | null
  /** Active transport. */
  mode: 'USB' | 'BLE' | '?'
  /** Meeting status from the heartbeat payload. */
  status: 'normal' | 'meeting' | 'unknown'
  /** Last hardware-reported DPI value resolved through the deployment gear map; null while no broadcast matched one. */
  dpi: number | null
  /** True at or below the low-battery threshold. */
  lowBattery: boolean
}

/** Warning kinds the table deduplicates or forwards. */
export type DeviceWarning =
  | { kind: 'pairing-broken'; text: string }
  | { kind: 'queue-overflow'; text: string }
  | { kind: 'sdk'; code: string; text: string }
  | { kind: 'cross-identity'; text: string }

/** Consumer callbacks for table changes; all fire on the SDK dispatch thread. */
export interface DeviceTableCallbacks {
  /** A device appeared or its displayed fields changed (heartbeat-deduplicated). */
  onUpdated(entry: DeviceEntry): void
  /** A device went offline. */
  onRemoved(id: string): void
  /** A real SN came online for the first time in this run (drives cloud config). */
  onSnReady(sn: string): void
  /** A deduplicated warning worth surfacing. */
  onWarning(warning: DeviceWarning): void
}

/** Behavior knobs; every field has a default and tests may inject clocks. */
export interface DeviceTableOptions {
  /** Battery percentage at or below which `lowBattery` is set; default 20. */
  lowBatteryThreshold?: number
  /** Replaces `Date.now` for warning deduplication windows. */
  now?: () => number
  /** Pairing-warning repeat suppression window; default 10 minutes. */
  warningDedupMs?: number
  /** Poll fallback period for identity upgrades; default 2000 ms. */
  pollMs?: number
  /** DPI value → firmware gear byte; a `dpiChanged` level resolves against it. */
  dpiMap?: Record<number, number>
  /** Replaces the poll timer factory (defaults to `setInterval`, unref'd). */
  setInterval?: (handler: () => void, ms: number) => { unref?: () => void }
  clearInterval?: (timer: { unref?: () => void }) => void
}

const TRANSIENT_PREFIXES = ['usb-', 'ble-']

/** Behavior knobs of the ghost-connection rescan cycle; every field has a default. */
export interface GhostRescanOptions {
  /** Delay before the first emptiness check; default 20000 ms (the SDK's own scan gets first chance). */
  firstCheckMs?: number
  /** Interval between SDK restarts while the table stays empty; default 20000 ms. */
  intervalMs?: number
  /** Replaces the timer factories (defaults to `setInterval`/`clearInterval`, unref'd). */
  setInterval?: (handler: () => void, ms: number) => { unref?: () => void }
  clearTimeout?: (timer: { unref?: () => void }) => void
}

/** Restart one SDK through its safe teardown order. Exposed for tests. */
export function restartSdk(sdk: UMouseSdk, deviceLimit: number): void {
  // Callbacks come off first: a C-side dispatch blocked on JS while the main
  // thread joins the SDK's threads in stop() would deadlock (binding-documented).
  sdk.unregisterCallbacks()
  sdk.stop()
  // um_sdk_init resets SDK state, so pre-start configuration is re-fed.
  sdk.setDeviceLimit(null, deviceLimit)
  sdk.start(1)
}

/**
 * Restart the SDK while no device has ever appeared, recovering from a BLE
 * ghost connection: after a hard-killed previous process the mouse still
 * holds the old link and does not re-advertise, so this process's scan
 * threads find nothing (2.4G USB transport re-enumerates and needs no such
 * help). The DLL exposes no rescan API, so the restart — which recreates the
 * scan threads — is the only in-process recovery. The cycle stops at the
 * first device, after a restart error, and via the returned disposer.
 * @param sdk - the started uMouseSdk instance.
 * @param table - the device table subscribed to it (re-subscribed around each restart).
 * @param deviceLimit - pre-start `setDeviceLimit` re-feed for restarts.
 * @param onRestart - observer for each restart attempt (logging).
 * @param onError - observer for a failed restart; the cycle stops there and never rethrows into the timer.
 * @param options - timing and timer seams.
 * @returns the disposer stopping the cycle.
 */
export function startGhostRescan(
  sdk: UMouseSdk,
  table: MouseDeviceTable,
  deviceLimit: number,
  onRestart: () => void,
  onError: (error: unknown) => void,
  options: GhostRescanOptions = {},
): () => void {
  const firstCheckMs = options.firstCheckMs ?? 20_000
  const intervalMs = options.intervalMs ?? 20_000
  const schedule: (handler: () => void, ms: number) => { unref?: () => void }
    = options.setInterval ?? ((handler, ms) => setInterval(handler, ms))
  const clear = options.clearTimeout ?? ((timer) => { clearInterval(timer as unknown as ReturnType<typeof setInterval>) })
  let timer: { unref?: () => void } | null = null
  let stopped = false
  const stop = (): void => {
    if (stopped) return
    stopped = true
    if (timer !== null) clear(timer)
  }
  const scheduleTick = (ms: number): void => {
    // The seam defaults to `setInterval`, and a tick that re-arms without
    // dropping the previous handle stacks live intervals — every tick leaked
    // one more, so a never-connecting device compounded restarts exponentially
    // (~2/min doubling to hundreds) and killed each SDK before a BLE scan
    // could even start. Clear the outgoing handle first.
    if (timer !== null) clear(timer)
    const next = schedule(tick, ms)
    timer = next
    next.unref?.()
  }
  const tick = (): void => {
    if (stopped) return
    if (table.list().length > 0 || sdk.deviceCount() > 0) {
      stop()
      return
    }
    onRestart()
    try {
      // Only the SDK restarts; the JS event layer is untouched. Calling
      // table.stop() here would removeAllListeners('message') and silently
      // kill the voice agent's key handler alongside the table's own.
      restartSdk(sdk, deviceLimit)
    } catch (error) {
      // A failed restart leaves the SDK in an unknown state; stop the cycle
      // instead of crash-looping the timer.
      stop()
      onError(error)
      return
    }
    scheduleTick(intervalMs)
  }
  scheduleTick(firstCheckMs)
  return stop
}

/**
 * True when `id` is a resolved serial number rather than a transient identity.
 * @param id - device id as the SDK reports it.
 * @returns whether `id` is a real SN.
 */
export function isRealSn(id: string): boolean {
  return id.length > 0 && !TRANSIENT_PREFIXES.some(p => id.startsWith(p))
}

interface DeviceTableResolved extends Required<Omit<DeviceTableOptions, 'setInterval' | 'clearInterval' | 'dpiMap'>> {
  setInterval: NonNullable<DeviceTableOptions['setInterval']>
  clearInterval: NonNullable<DeviceTableOptions['clearInterval']>
}

/**
 * Track online devices from one SDK instance.
 */
export class MouseDeviceTable {
  private readonly entries = new Map<string, DeviceEntry>()
  private readonly seenSns = new Set<string>()
  private readonly pairingWarnedAt = new Map<string, number>()
  // Saved listener references: stop() removes only the table's own SDK
  // subscriptions via off(), never other consumers' listeners on the shared
  // EventEmitter (removeAllListeners would silently kill the voice agent's
  // key handler alongside the table's own).
  private readonly onConnectedRef = (id: string, mode: number): void => { this.onConnected(id, mode) }
  private readonly onDisconnectedRef = (id: string): void => { this.remove(id) }
  private readonly onMessageRef = (json: string, id: string): void => { this.onMessage(json, id) }
  private readonly dpiMap: Record<number, number> | undefined
  private readonly r: DeviceTableResolved
  private pollTimer: { unref?: () => void } | null = null
  private started = false

  /**
   * @param sdk - the uMouseSdk binding instance to subscribe to.
   * @param callbacks - consumer callbacks for changes and warnings.
   * @param options - thresholds, clocks, timer seams, and the DPI gear map.
   */
  constructor(
    private readonly sdk: UMouseSdk,
    private readonly callbacks: DeviceTableCallbacks,
    options: DeviceTableOptions = {},
  ) {
    this.dpiMap = options.dpiMap
    this.r = {
      lowBatteryThreshold: options.lowBatteryThreshold ?? 20,
      now: options.now ?? Date.now,
      warningDedupMs: options.warningDedupMs ?? 10 * 60 * 1000,
      pollMs: options.pollMs ?? 2000,
      setInterval: options.setInterval ?? ((handler, ms) => setInterval(handler, ms)),
      clearInterval: options.clearInterval ?? ((timer) =>{  clearInterval(timer as unknown as ReturnType<typeof setInterval>) }),
    }
  }

  /** Subscribe to SDK events and start the identity-upgrade poll. */
  start(): void {
    if (this.started) return
    this.started = true
    this.sdk.on('connected', this.onConnectedRef)
    this.sdk.on('disconnected', this.onDisconnectedRef)
    this.sdk.on('message', this.onMessageRef)
    this.pollTimer = this.r.setInterval(() =>{  this.poll() }, this.r.pollMs)
    this.pollTimer.unref?.()
    this.poll()
  }

  /** Unsubscribe (listener removal only; SDK teardown is the shutdown module's job). */
  stop(): void {
    if (!this.started) return
    this.started = false
    if (this.pollTimer !== null) this.r.clearInterval(this.pollTimer)
    this.pollTimer = null
    this.sdk.off('connected', this.onConnectedRef)
    this.sdk.off('disconnected', this.onDisconnectedRef)
    this.sdk.off('message', this.onMessageRef)
  }

  /**
   * Current device snapshot in arrival order.
   * @returns a detached copy of every tracked entry.
   */
  list(): DeviceEntry[] {
    return [...this.entries.values()]
  }

  /**
   * Serial numbers that already fired {@link DeviceTableCallbacks.onSnReady},
   * in first-seen order; the login-transition re-provisioning walks them.
   * @returns a detached copy of every seen SN.
   */
  seenSnList(): string[] {
    return [...this.seenSns]
  }

  private onConnected(id: string, mode: number): void {
    this.upsert(id, {
      mode: mode === 1 ? 'BLE' : 'USB',
    })
  }

  private poll(): void {
    let devices: UmDeviceListing[]
    try {
      devices = this.sdk.deviceList()
    } catch {
      return // SDK not started yet; the next poll retries
    }
    const seen = new Set<string>()
    const newRealIds: string[] = []
    for (const d of devices) {
      seen.add(d.id)
      if (isRealSn(d.id) && !this.entries.has(d.id)) newRealIds.push(d.id)
      this.upsert(d.id, d.mode === '?' ? {} : { mode: d.mode })
    }
    let inheritedDpi: number | null = null
    for (const id of [...this.entries.keys()]) {
      if (seen.has(id)) continue
      const entry = this.entries.get(id)
      // An identity upgrade retires a transient entry in favor of the
      // resolved-SN row: the connection's dpiChanged broadcast rides the
      // identity it arrived under, and it never repeats, so the resolved
      // row must inherit the value or it is lost until the next hardware
      // key press.
      if (entry?.sn === null && entry.dpi !== null) inheritedDpi = entry.dpi
      this.remove(id)
    }
    // Transfer only on an unambiguous upgrade: exactly one resolved row
    // arrived in this poll and it carries no broadcast of its own.
    if (inheritedDpi !== null && newRealIds.length === 1) {
      const heir = this.entries.get(newRealIds[0] as string)
      if (heir !== undefined && heir.dpi === null) this.upsert(newRealIds[0] as string, { dpi: inheritedDpi })
    }
  }

  private remove(id: string): void {
    const entry = this.entries.get(id)
    if (this.entries.delete(id)) {
      // Clear the SN's ready-dedup so reconnection re-fires onSnReady, which
      // re-runs the catalog projection for the restored device set.
      if (entry?.sn !== null && entry?.sn !== undefined) this.seenSns.delete(entry.sn)
      this.callbacks.onRemoved(id)
    }
  }

  private upsert(id: string, patch: { mode?: 'USB' | 'BLE' | undefined; battery?: number | undefined; status?: 'normal' | 'meeting' | 'unknown' | undefined; dpi?: number | undefined }): void {
    const previous = this.entries.get(id)
    const battery = patch.battery ?? previous?.battery ?? null
    const dpi = patch.dpi ?? previous?.dpi ?? null
    const next: DeviceEntry = {
      id,
      sn: isRealSn(id) ? id : previous?.sn ?? null,
      battery,
      mode: patch.mode ?? previous?.mode ?? '?',
      status: patch.status ?? previous?.status ?? 'unknown',
      dpi,
      lowBattery: battery !== null && battery <= this.r.lowBatteryThreshold,
    }
    const changed = previous === undefined
      || previous.sn !== next.sn
      || previous.battery !== next.battery
      || previous.mode !== next.mode
      || previous.status !== next.status
      || previous.dpi !== next.dpi
      || previous.lowBattery !== next.lowBattery
    this.entries.set(id, next)
    if (changed) this.callbacks.onUpdated(next)
    if (next.sn !== null && previous?.sn !== next.sn && !this.seenSns.has(next.sn)) {
      this.seenSns.add(next.sn)
      this.callbacks.onSnReady(next.sn)
    }
  }

  private onMessage(json: string, id: string): void {
    let o: { type?: unknown; [k: string]: unknown }
    try {
      o = JSON.parse(json) as { type?: unknown; [k: string]: unknown }
    } catch {
      return
    }
    if (o.type === 'deviceInfo') {
      const sn = typeof o.sn === 'string' && o.sn !== '' ? o.sn : id
      const patch: { battery?: number | undefined; status?: 'normal' | 'meeting' | 'unknown' | undefined } = {
        battery: typeof o.battery === 'number' ? Math.max(0, Math.min(100, Math.round(o.battery))) : undefined,
        status: o.status === 'meeting' ? 'meeting' : o.status === 'normal' ? 'normal' : undefined,
      }
      // A heartbeat rides one device's stream, so its status belongs to that
      // device. A stream already resolved to one real identity reporting
      // another one — or an ownerless frame — is a firmware/protocol anomaly:
      // honoring the sn would fabricate a parasitic row the poll
      // reconciliation deletes and the next heartbeat recreates, re-firing
      // onSnReady and gateway refreshes each cycle. Attribute to the owning
      // stream and warn once for evidence; a transient stream announcing its
      // resolved sn stays the identity-upgrade path below.
      if ((isRealSn(id) || id === '') && sn !== id) {
        if (id !== '') this.upsert(id, patch)
        this.warnCrossIdentity(id, sn)
        return
      }
      this.upsert(sn, patch)
      return
    }
    if (o.type === 'warning') {
      this.onWarning(o, id)
      return
    }
    if (o.type === 'queueOverflow') {
      const dropped = typeof o.dropped === 'number' ? o.dropped : 0
      if (dropped > 0) {
        this.callbacks.onWarning({ kind: 'queue-overflow', text: `设备事件消费滞后，丢弃离散事件 ${dropped} 条` })
      }
      return
    }
    if (o.type === 'dpiChanged') {
      // Connect/hardware-key broadcasts: resolve the level through the gear
      // map (byte match first, else a 0-based ordinal); unresolved levels
      // keep the previous value so the UI never shows a guessed DPI.
      if (typeof o.level === 'number') {
        const dpi = this.resolveDpi(o.level)
        if (dpi !== null) this.upsert(id, { dpi })
      }
      return
    }
    // keyEvent/meeting*/raw frames belong to the agent state machine, not the table.
  }

  /**
   * Resolve one `dpiChanged` level to a DPI value: a gear-byte match wins,
   * else the level is read as a 0-based ordinal into the ascending gears
   * (deployment contract: the firmware's level order mirrors the gear map's
   * ascending order — 0,1,2,3 → 800,1200,1600,2400 on the shipped map).
   * @param level - raw broadcast level.
   * @returns the DPI value, or null when the level matches nothing known.
   */
  private resolveDpi(level: number): number | null {
    const map = this.dpiMap
    if (map === undefined) return null
    for (const [dpi, byte] of Object.entries(map)) {
      if (byte === level) return Number(dpi)
    }
    const gears = Object.keys(map).map(Number).sort((a, b) => a - b)
    if (Number.isInteger(level) && level >= 0 && level < gears.length) return gears[level] ?? null
    return null
  }

  private onWarning(o: { [k: string]: unknown }, id: string): void {
    const code = typeof o.code === 'string' ? o.code : ''
    const text = typeof o.text === 'string' ? o.text : JSON.stringify(o).slice(0, 120)
    if (code !== 'pairingBroken') {
      this.callbacks.onWarning({ kind: 'sdk', code: code || 'unknown', text })
      return
    }
    const data = (o.data ?? {}) as { address?: unknown; name?: unknown; endpoint?: unknown }
    const who = typeof data.address === 'string' && data.address !== ''
      ? data.address
      : typeof data.name === 'string' && data.name !== ''
        ? data.name
        : id || 'unknown'
    const last = this.pairingWarnedAt.get(who) ?? 0
    const now = this.r.now()
    if (now - last < this.r.warningDedupMs) return
    this.pairingWarnedAt.set(who, now)
    this.callbacks.onWarning({ kind: 'pairing-broken', text: `「${who}」${text}` })
  }

  /** Cross-identity dedup: `${stream}->${sn}` → last warn instant. */
  private readonly crossIdentityWarnedAt = new Map<string, number>()

  /**
   * Report one cross-identity heartbeat once per dedup window: the stream and
   * the sn it reported both go into the text, preserving the vendor-side
   * evidence (which firmware stream carries which foreign sn).
   * @param id - the stream's device id, empty for an ownerless frame.
   * @param sn - the foreign serial number the frame carried.
   */
  private warnCrossIdentity(id: string, sn: string): void {
    const key = `${id}->${sn}`
    const now = this.r.now()
    const last = this.crossIdentityWarnedAt.get(key) ?? 0
    if (now - last < this.r.warningDedupMs) return
    this.crossIdentityWarnedAt.set(key, now)
    this.callbacks.onWarning({
      kind: 'cross-identity',
      text: `已忽略跨身份心跳：流 ${id === '' ? '(无身份)' : id} 报出另一 SN ${sn}`,
    })
  }
}
