import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { isRealSn, MouseDeviceTable, startGhostRescan, type DeviceEntry, type DeviceWarning } from '../src/device'
import type { UMouseSdk, UmDeviceListing } from '@deepseek-ai/dsh-experimental-device-sdk'

/** Minimal fake of the vendor binding surface the table consumes. */
function fakeSdk(devices: UmDeviceListing[] = []) {
  const sdk = new EventEmitter() as unknown as UMouseSdk & { _devices: UmDeviceListing[] }
  ;(sdk as { _devices: UmDeviceListing[] })._devices = devices
  sdk.deviceList = () => (sdk as { _devices: UmDeviceListing[] })._devices
  return sdk
}

function recorder() {
  const updated: DeviceEntry[] = []
  const removed: string[] = []
  const sns: string[] = []
  const warnings: DeviceWarning[] = []
  return {
    updated,
    removed,
    sns,
    warnings,
    callbacks: {
      onUpdated: (e: DeviceEntry) => updated.push(e),
      onRemoved: (id: string) => removed.push(id),
      onSnReady: (sn: string) => sns.push(sn),
      onWarning: (w: DeviceWarning) => warnings.push(w),
    },
  }
}

const noTimers = { setInterval: (): { unref?: () => void } => ({}), clearInterval: () => {} }

describe('isRealSn', () => {
  it('accepts resolved serial numbers', () => {
    expect(isRealSn('FFFFA52107002008')).toBe(true)
    expect(isRealSn('000AEB20')).toBe(true)
  })
  it('rejects transient identities and empty ids', () => {
    expect(isRealSn('usb-AB12')).toBe(false)
    expect(isRealSn('ble-00:11')).toBe(false)
    expect(isRealSn('')).toBe(false)
  })
})

describe('MouseDeviceTable', () => {
  it('resolves dpiChanged levels through the gear map (byte first, then 0-based ordinal)', () => {
    const sdk = fakeSdk()
    const rec = recorder()
    const table = new MouseDeviceTable(sdk, rec.callbacks, {
      ...noTimers,
      dpiMap: { 800: 21, 1200: 32, 1600: 42, 2400: 63 },
    })
    table.start()
    sdk.emit('message', JSON.stringify({ type: 'dpiChanged', level: 32 }), 'FFFFA52107002008')
    expect(rec.updated.at(-1)).toMatchObject({ id: 'FFFFA52107002008', dpi: 1200 })
    // The connect broadcast's level is a 0-based gear index: 0,1,2,3 → 800,1200,1600,2400.
    sdk.emit('message', JSON.stringify({ type: 'dpiChanged', level: 0 }), 'FFFFA52107002008')
    expect(rec.updated.at(-1)).toMatchObject({ dpi: 800 })
    // Connect bursts repeat a frame; a repeated level is idempotent and a
    // differing later frame wins as the settled value.
    sdk.emit('message', JSON.stringify({ type: 'dpiChanged', level: 1 }), 'FFFFA52107002008')
    sdk.emit('message', JSON.stringify({ type: 'dpiChanged', level: 1 }), 'FFFFA52107002008')
    expect(rec.updated.at(-1)).toMatchObject({ dpi: 1200 })
    sdk.emit('message', JSON.stringify({ type: 'dpiChanged', level: 3 }), 'FFFFA52107002008')
    expect(rec.updated.at(-1)).toMatchObject({ dpi: 2400 })
  })

  it('keeps the previous dpi when a level matches nothing', () => {
    const sdk = fakeSdk()
    const rec = recorder()
    const table = new MouseDeviceTable(sdk, rec.callbacks, {
      ...noTimers,
      dpiMap: { 800: 21, 1200: 32, 1600: 42, 2400: 63 },
    })
    table.start()
    sdk.emit('message', JSON.stringify({ type: 'dpiChanged', level: 42 }), 'SN1')
    // Out-of-range, negative, and fractional levels resolve to nothing.
    for (const level of [99, 4, -1, 1.5]) {
      sdk.emit('message', JSON.stringify({ type: 'dpiChanged', level }), 'SN1')
    }
    expect(table.list().at(0)).toMatchObject({ dpi: 1600 })
  })

  it('carries a transient entry\'s broadcast dpi across its identity upgrade', () => {
    const sdk = fakeSdk([{ id: 'usb-AB12', mode: 'USB' }])
    const rec = recorder()
    const table = new MouseDeviceTable(sdk, rec.callbacks, {
      ...noTimers,
      dpiMap: { 800: 21, 1200: 32, 1600: 42, 2400: 63 },
    })
    table.start()
    // Identification timed out: the connect broadcast rode the transient id.
    sdk.emit('message', JSON.stringify({ type: 'dpiChanged', level: 1 }), 'usb-AB12')
    expect(table.list()[0]).toMatchObject({ id: 'usb-AB12', dpi: 1200 })
    // The next poll upgrades the identity to the resolved SN.
    sdk._devices = [{ id: 'SN1', mode: 'USB' }]
    table.stop()
    table.start()
    expect(table.list()).toHaveLength(1)
    expect(table.list()[0]).toMatchObject({ id: 'SN1', sn: 'SN1', dpi: 1200 })
  })

  it('keeps dpi across heartbeats that carry no dpi field', () => {
    const sdk = fakeSdk()
    const rec = recorder()
    const table = new MouseDeviceTable(sdk, rec.callbacks, {
      ...noTimers,
      dpiMap: { 800: 21, 1200: 32, 1600: 42, 2400: 63 },
    })
    table.start()
    sdk.emit('message', JSON.stringify({ type: 'dpiChanged', level: 21 }), 'SN1')
    sdk.emit('message', JSON.stringify({ type: 'deviceInfo', sn: 'SN1', battery: 55, status: 'normal' }), 'SN1')
    expect(table.list().at(0)).toMatchObject({ dpi: 800, battery: 55 })
  })

  it('tracks connect/disconnect with mode', () => {
    const sdk = fakeSdk()
    const rec = recorder()
    const table = new MouseDeviceTable(sdk, rec.callbacks, noTimers)
    table.start()
    sdk.emit('connected', 'FFFFA52107002008', 1)
    expect(rec.updated.at(-1)).toMatchObject({ id: 'FFFFA52107002008', sn: 'FFFFA52107002008', mode: 'BLE' })
    sdk.emit('disconnected', 'FFFFA52107002008', 1)
    expect(rec.removed).toEqual(['FFFFA52107002008'])
    expect(table.list()).toEqual([])
  })

  it('fires onSnReady exactly once per SN', () => {
    const sdk = fakeSdk()
    const rec = recorder()
    const table = new MouseDeviceTable(sdk, rec.callbacks, noTimers)
    table.start()
    sdk.emit('connected', 'AAAA', 0)
    sdk.emit('connected', 'AAAA', 1)
    expect(rec.sns).toEqual(['AAAA'])
  })

  it('does not treat transient identities as SNs', () => {
    const sdk = fakeSdk()
    const rec = recorder()
    const table = new MouseDeviceTable(sdk, rec.callbacks, noTimers)
    table.start()
    sdk.emit('connected', 'usb-AB12', 0)
    expect(rec.sns).toEqual([])
    expect(table.list()[0]).toMatchObject({ id: 'usb-AB12', sn: null })
  })

  it('updates battery/status from heartbeats but dedups unchanged frames', () => {
    const sdk = fakeSdk()
    const rec = recorder()
    const table = new MouseDeviceTable(sdk, rec.callbacks, noTimers)
    table.start()
    sdk.emit('connected', 'AAAA', 0)
    const before = rec.updated.length
    const info = { type: 'deviceInfo', sn: 'AAAA', battery: 74, deviceType: 'usb', status: 'normal' }
    sdk.emit('message', JSON.stringify(info), 'AAAA')
    sdk.emit('message', JSON.stringify(info), 'AAAA')
    sdk.emit('message', JSON.stringify(info), 'AAAA')
    expect(rec.updated.length - before).toBe(1)
    expect(rec.updated.at(-1)).toMatchObject({ battery: 74, status: 'normal', lowBattery: false })
    sdk.emit('message', JSON.stringify({ ...info, battery: 18 }), 'AAAA')
    expect(rec.updated.at(-1)).toMatchObject({ battery: 18, lowBattery: true })
  })

  it('ignores a cross-identity heartbeat: no parasitic row, status lands on the stream, warning once per window', () => {
    let now = 5000
    const sdk = fakeSdk()
    const rec = recorder()
    const table = new MouseDeviceTable(sdk, rec.callbacks, { ...noTimers, now: () => now, warningDedupMs: 1000 })
    table.start()
    sdk.emit('connected', 'FF0126A55600000A', 1)
    // A stream resolved to one real SN reporting another one: the ghost frame
    // poll reconciliation would otherwise delete and the next heartbeat
    // recreate, re-firing onSnReady and gateway refreshes each cycle.
    const ghost = { type: 'deviceInfo', sn: '2D7C121342111941', battery: 47, status: 'normal' }
    sdk.emit('message', JSON.stringify(ghost), 'FF0126A55600000A')
    sdk.emit('message', JSON.stringify(ghost), 'FF0126A55600000A')
    expect(table.list()).toHaveLength(1)
    expect(table.list()[0]).toMatchObject({ id: 'FF0126A55600000A', battery: 47, mode: 'BLE' })
    expect(rec.sns).toEqual(['FF0126A55600000A'])
    expect(rec.warnings.filter(w => w.kind === 'cross-identity')).toHaveLength(1)
    now += 1500
    sdk.emit('message', JSON.stringify(ghost), 'FF0126A55600000A')
    expect(rec.warnings.filter(w => w.kind === 'cross-identity')).toHaveLength(2)
  })

  it('drops an ownerless deviceInfo carrying a foreign sn instead of fabricating a row', () => {
    const sdk = fakeSdk()
    const rec = recorder()
    const table = new MouseDeviceTable(sdk, rec.callbacks, noTimers)
    table.start()
    sdk.emit('message', JSON.stringify({ type: 'deviceInfo', sn: 'BBBB1111', battery: 50, status: 'normal' }), '')
    expect(table.list()).toEqual([])
    expect(rec.sns).toEqual([])
    expect(rec.warnings.filter(w => w.kind === 'cross-identity')).toHaveLength(1)
  })

  it('keeps the message-borne identity upgrade: a transient stream announcing its resolved sn', () => {
    const sdk = fakeSdk()
    const rec = recorder()
    const table = new MouseDeviceTable(sdk, rec.callbacks, noTimers)
    table.start()
    sdk.emit('connected', 'usb-AB12', 0)
    sdk.emit('message', JSON.stringify({ type: 'deviceInfo', sn: 'AAAA', battery: 60, status: 'normal' }), 'usb-AB12')
    expect(table.list().some(e => e.id === 'AAAA' && e.sn === 'AAAA')).toBe(true)
    expect(rec.sns).toContain('AAAA')
    expect(rec.warnings).toEqual([])
  })

  it('marks low battery at or below the threshold', () => {
    const sdk = fakeSdk()
    const rec = recorder()
    const table = new MouseDeviceTable(sdk, rec.callbacks, { ...noTimers, lowBatteryThreshold: 30 })
    table.start()
    sdk.emit('connected', 'AAAA', 0)
    sdk.emit('message', JSON.stringify({ type: 'deviceInfo', sn: 'AAAA', battery: 30, deviceType: 'usb', status: 'normal' }), 'AAAA')
    expect(table.list()[0]?.lowBattery).toBe(true)
  })

  it('dedups pairing warnings inside the window and repeats after it', () => {
    let now = 1000
    const sdk = fakeSdk()
    const rec = recorder()
    const table = new MouseDeviceTable(sdk, rec.callbacks, { ...noTimers, now: () => now, warningDedupMs: 1000 })
    table.start()
    const warn = JSON.stringify({ type: 'warning', code: 'pairingBroken', text: '配对失效', data: { address: 'C0:88:1', name: 'uMouse' } })
    sdk.emit('message', warn, '')
    sdk.emit('message', warn, '')
    expect(rec.warnings.filter(w => w.kind === 'pairing-broken')).toHaveLength(1)
    now += 1500
    sdk.emit('message', warn, '')
    expect(rec.warnings.filter(w => w.kind === 'pairing-broken')).toHaveLength(2)
  })

  it('forwards generic SDK warnings and queue overflow only when events drop', () => {
    const sdk = fakeSdk()
    const rec = recorder()
    const table = new MouseDeviceTable(sdk, rec.callbacks, noTimers)
    table.start()
    sdk.emit('message', JSON.stringify({ type: 'warning', code: 'deviceCountHigh', text: '设备过多' }), '')
    sdk.emit('message', JSON.stringify({ type: 'queueOverflow', evicted: 10, dropped: 0 }), '')
    sdk.emit('message', JSON.stringify({ type: 'queueOverflow', evicted: 10, dropped: 3 }), '')
    expect(rec.warnings).toHaveLength(2)
    expect(rec.warnings[0]).toMatchObject({ kind: 'sdk', code: 'deviceCountHigh' })
    expect(rec.warnings[1]).toMatchObject({ kind: 'queue-overflow' })
  })

  it('poll upgrades a transient identity to its SN and removes vanished devices', () => {
    const sdk = fakeSdk([{ id: 'usb-AB12', mode: 'USB' }])
    const rec = recorder()
    const table = new MouseDeviceTable(sdk, rec.callbacks, noTimers)
    table.start()
    expect(table.list()[0]).toMatchObject({ id: 'usb-AB12', sn: null })
    sdk._devices = [{ id: 'AAAA', mode: 'USB' }]
    // Re-poll via a fresh table tick: call start's poll through a connected event is not enough;
    // simulate the poll by restarting (stop+start re-polls immediately).
    table.stop()
    table.start()
    expect(table.list()).toHaveLength(1)
    expect(table.list()[0]).toMatchObject({ id: 'AAAA', sn: 'AAAA' })
    expect(rec.sns).toEqual(['AAAA'])
  })

  it('ignores key events and dpi broadcasts', () => {
    const sdk = fakeSdk()
    const rec = recorder()
    const table = new MouseDeviceTable(sdk, rec.callbacks, noTimers)
    table.start()
    sdk.emit('message', JSON.stringify({ type: 'keyEvent', key: 'speech', action: 'down' }), 'AAAA')
    sdk.emit('message', JSON.stringify({ type: 'dpiChanged', level: 2 }), 'AAAA')
    sdk.emit('message', 'not json', 'AAAA')
    expect(rec.updated).toEqual([])
    expect(rec.warnings).toEqual([])
  })

  it('stop removes listeners', () => {
    const sdk = fakeSdk()
    const rec = recorder()
    const table = new MouseDeviceTable(sdk, rec.callbacks, noTimers)
    table.start()
    table.stop()
    expect(sdk.listenerCount('connected')).toBe(0)
    expect(sdk.listenerCount('message')).toBe(0)
  })

  it('stop only removes the table own listeners, not other consumers on the shared SDK', () => {
    // 语音代理在同一条 SDK EventEmitter 上挂了自己的 message 监听器；
    // table.stop() 必须只摘自己的，不能误杀外来的。
    const sdk = fakeSdk()
    const rec = recorder()
    const table = new MouseDeviceTable(sdk, rec.callbacks, noTimers)
    table.start()
    const foreignMessage = vi.fn()
    const foreignConnected = vi.fn()
    sdk.on('message', foreignMessage)
    sdk.on('connected', foreignConnected)
    table.stop()
    expect(sdk.listenerCount('connected')).toBe(1)  // 外来的 connected 还在
    expect(sdk.listenerCount('message')).toBe(1)    // 外来的 message 还在
    expect(sdk.listenerCount('disconnected')).toBe(0) // table 自己的已摘
    sdk.emit('message', '{}', 'AAAA')
    expect(foreignMessage).toHaveBeenCalledOnce()
  })
})

describe('startGhostRescan', () => {
  /** Fake sdk plus the restart surface; records the safe-teardown call order. */
  function rescanSdk(devices: UmDeviceListing[] = [], failOn?: string) {
    const calls: string[] = []
    const record = (name: string): void => { calls.push(name) }
    return Object.assign(fakeSdk(devices), {
      calls,
      deviceCount: () => devices.length,
      unregisterCallbacks: () => { record('unregister'); if (failOn === 'unregister') throw new Error('boom') },
      stop: () => { record('stop'); if (failOn === 'stop') throw new Error('boom') },
      setDeviceLimit: (): number => { record('limit'); if (failOn === 'limit') throw new Error('boom'); return 0 },
      start: () => { record('start') },
    })
  }

  /** Manual timer queue: capture tick handlers to fire them on demand. */
  function manualTimers() {
    let handler: (() => void) | undefined
    const timers: { unref?(): void }[] = []
    return {
      timers,
      fire: () => { handler?.() },
      opts: {
        setInterval: (h: () => void) => { handler = h; const t = { unref: () => undefined }; timers.push(t); return t },
        clearTimeout: (t: { unref?: () => void }) => { handler = undefined; timers.splice(timers.indexOf(t), 1) },
      },
    }
  }

  it('restarts the SDK through the safe order while the table stays empty', () => {
    const sdk = rescanSdk()
    const table = new MouseDeviceTable(sdk, recorder().callbacks, noTimers)
    table.start()
    const timers = manualTimers()
    const stop = startGhostRescan(sdk, table, 8, () => {}, () => {}, { firstCheckMs: 1, intervalMs: 1, ...timers.opts })
    timers.fire()
    expect((sdk as { calls: string[] }).calls).toEqual(['unregister', 'stop', 'limit', 'start'])
    stop()
  })

  it('re-arming a tick drops the previous interval instead of stacking them', () => {
    const sdk = rescanSdk()
    const table = new MouseDeviceTable(sdk, recorder().callbacks, noTimers)
    table.start()
    const timers = manualTimers()
    const stop = startGhostRescan(sdk, table, 8, () => {}, () => {}, { firstCheckMs: 1, intervalMs: 1, ...timers.opts })
    // A device that never appears makes every tick re-arm: the outgoing
    // interval must be cleared first, or each tick leaks one more live
    // interval and restarts compound exponentially.
    for (let index = 0; index < 10; index += 1) timers.fire()
    expect(timers.timers.length).toBe(1)
    stop()
    expect(timers.timers.length).toBe(0)
  })

  it('stops itself once a device appears', () => {
    const sdk = rescanSdk()
    const table = new MouseDeviceTable(sdk, recorder().callbacks, noTimers)
    table.start()
    const timers = manualTimers()
    const stop = startGhostRescan(sdk, table, 8, () => {}, () => {}, { firstCheckMs: 1, intervalMs: 1, ...timers.opts })
    // 设备上线：表格出现条目后，tick 应直接停循环，不再复位
    sdk.emit('connected', 'FF0126A55600000A', 1)
    timers.fire()
    expect((sdk as { calls: string[] }).calls).toEqual([])
    expect(timers.timers.length).toBe(0) // 自停并清掉了定时器
    stop()
  })

  it('stops the cycle without rethrowing when a restart fails', () => {
    const sdk = rescanSdk([], 'stop')
    const table = new MouseDeviceTable(sdk, recorder().callbacks, noTimers)
    table.start()
    const timers = manualTimers()
    const errors: unknown[] = []
    const stop = startGhostRescan(sdk, table, 8, () => {}, error => errors.push(error), { firstCheckMs: 1, intervalMs: 1, ...timers.opts })
    expect(() => timers.fire()).not.toThrow()
    expect(errors).toHaveLength(1)
    expect(timers.timers.length).toBe(0) // 失败即停并清掉了定时器
    stop()
  })
})
