import { describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { ScreenToolController } from '../src/screentool'
import type { ScreenToolHostEvent } from '../src/screentool'
import type { ScreenTool } from '@deepseek-ai/dsh-experimental-device-sdk'

type LogEntry = { level: 0 | 1 | 2; message: string }

function fakeSct(): { sct: ScreenTool; spies: Record<string, ReturnType<typeof vi.fn>> } {
  const sct = new EventEmitter() as unknown as ScreenTool
  const spies = {
    setHelperPath: vi.fn(() => 0),
    connectAsync: vi.fn(() => 0),
    setAppIcon: vi.fn(() => 0),
    queryState: vi.fn(() => 0),
    setConfig: vi.fn(() => 0),
    startCapture: vi.fn(() => 0),
    close: vi.fn(),
  }
  Object.assign(sct, spies)
  return { sct, spies }
}

function harness(canCapture?: () => string | undefined) {
  const { sct, spies } = fakeSct()
  const logs: LogEntry[] = []
  const events: ScreenToolHostEvent[] = []
  const controller = new ScreenToolController({
    sct,
    helperPath: 'C:/payload/helper/screenhelper.exe',
    iconPath: 'C:/app/DSH Mouse.exe',
    log: (level, message) => { logs.push({ level, message }) },
    onHostEvent: (event) => { events.push(event) },
    ...canCapture === undefined ? {} : { canCapture },
  })
  const emit = (frame: Record<string, unknown>, payload: Buffer | null = null): void => { sct.emit('event', JSON.stringify(frame), payload) }
  return { controller, sct, spies, logs, events, emit }
}

describe('ScreenToolController', () => {
  it('starts by pointing at the helper and connecting eagerly', () => {
    const { controller, spies } = harness()
    controller.start()
    expect(spies.setHelperPath).toHaveBeenCalledWith('C:/payload/helper/screenhelper.exe')
    expect(spies.connectAsync).toHaveBeenCalledTimes(1)
  })

  it('forwards capture triggers with the caller source tag', () => {
    const { controller, spies } = harness()
    expect(controller.startCapture('mouse')).toBe(0)
    expect(spies.startCapture).toHaveBeenCalledWith('mouse')
  })

  it('swallows a refused trigger with its own log and no SDK call', () => {
    const { controller, spies, logs } = harness(() => '未登录')
    expect(controller.startCapture('mouse')).toBe(0)
    expect(spies.startCapture).not.toHaveBeenCalled()
    expect(logs.at(-1)?.level).toBe(1)
    expect(logs.at(-1)?.message).toContain('未登录，截图已忽略')
  })

  it('reads the admission policy per press', () => {
    let refused = false
    const { controller, spies } = harness(() => (refused ? '未登录' : undefined))
    controller.startCapture('mouse')
    expect(spies.startCapture).toHaveBeenCalledTimes(1)
    refused = true
    expect(controller.startCapture('mouse')).toBe(0)
    expect(spies.startCapture).toHaveBeenCalledTimes(1)
  })

  it('re-asserts the app icon and queries state on every connect', () => {
    const { spies, emit, events } = harness()
    emit({ type: 'connected' })
    expect(spies.setAppIcon).toHaveBeenCalledWith('C:/app/DSH Mouse.exe')
    expect(spies.queryState).toHaveBeenCalledTimes(1)
    expect(events).toEqual([{ kind: 'connected' }])
  })

  it('reports helper disconnects to the host', () => {
    const { emit, events } = harness()
    emit({ type: 'connected' })
    emit({ type: 'disconnected', reason: 'pipe closed' })
    expect(events).toEqual([{ kind: 'connected' }, { kind: 'disconnected' }])
  })

  it('routes the permission verdict and refused captures', () => {
    const { emit, events, logs } = harness()
    emit({ type: 'state_report', pins_alive: 0, perm_screen: false })
    emit({ type: 'error', code: 'permission_screen_required', message: 'Screen Recording permission is required before capture' })
    expect(events).toEqual([
      { kind: 'permission-state', screen: false },
      { kind: 'capture-error', code: 'permission_screen_required' },
    ])
    const text = logs.map(entry => entry.message).join('\n')
    expect(text).toContain('截图错误（code permission_screen_required')
  })

  it('skips the permission verdict when the helper reports none', () => {
    const { emit, events } = harness()
    emit({ type: 'state_report', pins_alive: 0, capturing: false })
    expect(events).toEqual([])
  })

  it('keeps pins alive at teardown and closes the helper otherwise', () => {
    const { controller, spies, emit } = harness()
    emit({ type: 'state_report', pins_alive: 2, capturing: false, helper_ver: '1.3.0' })
    emit({ type: 'pin_closed' })
    controller.dispose()
    expect(spies.close).toHaveBeenCalledWith('keep_detached')
  })

  it('closes the helper with no pins outstanding', () => {
    const { controller, spies, emit } = harness()
    emit({ type: 'pin_opened' })
    emit({ type: 'pin_closed' })
    controller.dispose()
    expect(spies.close).toHaveBeenCalledWith('close_now')
  })

  it('disposes exactly once', () => {
    const { controller, spies } = harness()
    controller.dispose()
    controller.dispose()
    expect(spies.close).toHaveBeenCalledTimes(1)
  })

  it('logs only the type for payload-bearing events (red line)', () => {
    const { logs, emit } = harness()
    emit({ type: 'translation_result', imgurl: 'https://secret.example/x', text: '识别内容' })
    emit({ type: 'word_started', source: 'scroll' })
    const text = logs.map(entry => entry.message).join('\n')
    expect(text).toContain('事件 translation_result')
    expect(text).not.toContain('secret.example')
    expect(text).not.toContain('识别内容')
  })

  it('routes the word lifecycle with the payload copy and a sanitized filename', () => {
    const { events, emit, spies, logs } = harness()
    emit({ type: 'word_started' })
    const payload = Buffer.from('PK\x03\x04docx')
    // Path separators drop, so the name stays one file inside the save dir.
    emit({ type: 'word_result', filename: 'sub\\dir/词 result.docx' }, payload)
    emit({ type: 'word_failed', code: 'convert_timeout' })
    expect(events).toContainEqual({ kind: 'word-started' })
    expect(events).toContainEqual({ kind: 'word-result', filename: 'subdir词 result.docx', payload })
    expect(events).toContainEqual({ kind: 'word-failed', code: 'convert_timeout' })
    // The DOCX bytes never reach the log channel.
    expect(spies.startCapture).not.toHaveBeenCalled()
    const text = logs.map(entry => entry.message).join('\n')
    expect(text).not.toContain('PK')
  })

  it.each([null, Buffer.alloc(0)])('ends a conversion when its result is empty (%#)', (payload) => {
    const { events, emit } = harness()
    emit({ type: 'word_started' })
    emit({ type: 'word_result', filename: 'r.docx' }, payload)
    expect(events).toEqual([{ kind: 'word-started' }, { kind: 'word-failed', code: 'empty_payload' }])
  })

  it('parses the services receipt and reports auth expiry', () => {
    const { events, emit } = harness()
    emit({ type: 'services_changed', services: { ocr: true, translate: false, word: true } })
    emit({ type: 'service_auth_expired', service: 'word', reason: 'unauthorized' })
    expect(events).toContainEqual({ kind: 'services-changed', services: { ocr: true, translate: false, word: true } })
    expect(events).toContainEqual({ kind: 'service-auth-expired', service: 'word' })
  })

  it('forwards configuration JSON verbatim to the vendor call', () => {
    const { controller, spies } = harness()
    expect(controller.setConfig('{"services":{}}')).toBe(0)
    expect(spies.setConfig).toHaveBeenCalledWith('{"services":{}}')
  })

  it('drops an unparseable frame with a warn instead of throwing', () => {
    const { sct, logs } = harness()
    expect(() => { sct.emit('event', '{not json') }).not.toThrow()
    expect(logs.at(-1)?.level).toBe(1)
    expect(logs.at(-1)?.message).toContain('无法解析的事件帧')
  })

  it('warns through the vendor log channel for library errors', () => {
    const { sct, logs } = harness()
    sct.emit('log', 3, 'helper io error')
    expect(logs.at(-1)?.level).toBe(1)
    expect(logs.at(-1)?.message).toContain('helper io error')
  })
})
