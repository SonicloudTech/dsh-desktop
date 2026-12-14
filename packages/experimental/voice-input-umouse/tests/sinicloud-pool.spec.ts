import { describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import type WebSocket from 'ws'
import { SiniCloudAsrPool } from '../src/sinicloud/asr-pool'
import { SiniCloudTokenClient } from '../src/sinicloud/token'

/** Fake ws socket with send/close capture. */
function fakeSocket() {
  const socket = new EventEmitter() as unknown as WebSocket & { closed: boolean; close: () => void }
  Object.assign(socket, { closed: false, close: () => { socket.closed = true } })
  return socket
}

function harness() {
  const sockets: ReturnType<typeof fakeSocket>[] = []
  const connects: Array<{ url: string; headers: Record<string, string> }> = []
  const timers: Array<{ ms: number; fn: () => void }> = []
  const invalidate = vi.fn()
  const tokenClient = new SiniCloudTokenClient({
    asrTokenProvider: async () => ({ token: 'tok', expiresAtMs: Date.now() + 3_600_000 }),
  })
  const pool = new SiniCloudAsrPool(tokenClient, 'user-1', 'ws://pool.test/talentStreamAsr', {
    connect: (url, headers) => {
      connects.push({ url, headers: { ...headers } })
      const socket = fakeSocket()
      sockets.push(socket)
      return socket
    },
    schedule: (ms, fn) => {
      timers.push({ ms, fn })
      return () => { const i = timers.findIndex(t => t.fn === fn); if (i >= 0) timers.splice(i, 1) }
    },
  })
  ;(pool as unknown as { tokenClient: { invalidate(): void } }).tokenClient.invalidate = invalidate
  const flush = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve() }
  const fire = (ms: number) => {
    for (let i = timers.length - 1; i >= 0; i -= 1) {
      if (timers[i]!.ms <= ms) timers.splice(i, 1)[0]!.fn()
    }
  }
  const completeHandshake = async (query = 'lanid=0') => {
    pool.warm(query)
    await flush()
    sockets.at(-1)!.emit('open')
    sockets.at(-1)!.emit('message', JSON.stringify({ errCode: '1000', sid: 's' }))
  }
  return { pool, sockets, connects, timers, invalidate, flush, fire, completeHandshake }
}

describe('SiniCloudAsrPool', () => {
  it('hands a ready standby to acquire and starts rebuilding one', async () => {
    const h = harness()
    await h.completeHandshake()
    const got = h.pool.acquire('lanid=0')
    expect(got).toBeDefined()
    expect(got!.socket).toBe(h.sockets[0])
    // handed socket is detached and not closed
    expect((got!.socket as unknown as { closed: boolean }).closed).toBe(false)
    // rebuild began: a new connect was issued for the next standby
    await h.flush()
    expect(h.connects.length).toBeGreaterThanOrEqual(2)
  })

  it('returns undefined while the standby is still handshaking', async () => {
    const h = harness()
    h.pool.warm('lanid=0')
    await h.flush()
    h.sockets[0]!.emit('open') // transport up, 1000 not yet
    expect(h.pool.acquire('lanid=0')).toBeUndefined()
  })

  it('a standby closed mid-handshake cannot crash the process with its late error', async () => {
    const h = harness()
    h.pool.warm('lanid=0')
    await h.flush()
    const socket = h.sockets[0]!
    // Real ws semantics: close() during CONNECTING aborts the handshake and
    // emits 'error' one macrotask later; a listener-less emit would throw
    // uncaught and take down the host process.
    socket.close = () => {
      socket.closed = true
      setTimeout(() => socket.emit('error', new Error('WebSocket was closed before the connection was established')), 0)
    }
    expect(h.pool.acquire('lanid=0')).toBeUndefined() // not ready → closeQuietly path
    await new Promise(resolve => setTimeout(resolve, 10)) // the late error lands on the sink
    // reaching here unthrown is the regression; the pool still serves a press
    await h.completeHandshake()
    expect(h.pool.acquire('lanid=0')).toBeDefined()
  })

  it('closes an idle standby after the idle window, and the next acquire rebuilds', async () => {
    const h = harness()
    await h.completeHandshake()
    h.fire(30_000)
    expect((h.sockets[0]! as unknown as { closed: boolean }).closed).toBe(true)
    // The pool is empty now, but the miss itself warms a replacement: this
    // press builds its own connection, the next one hits the fresh standby.
    expect(h.pool.acquire('lanid=0')).toBeUndefined()
    await h.flush()
    expect(h.connects.length).toBe(2)
    h.sockets[1]!.emit('open')
    h.sockets[1]!.emit('message', JSON.stringify({ errCode: '1000', sid: 's' }))
    expect(h.pool.acquire('lanid=0')).toBeDefined()
  })

  it('drops a standby that breaks before hand-off, without throwing', async () => {
    const h = harness()
    await h.completeHandshake()
    h.sockets[0]!.emit('close')
    expect(h.pool.acquire('lanid=0')).toBeUndefined()
    // and a later warm can build a fresh one
    await h.completeHandshake()
    expect(h.pool.acquire('lanid=0')).toBeDefined()
  })

  it('rejects a standby built for another query and rebuilds for the new one', async () => {
    const h = harness()
    await h.completeHandshake('lanid=0')
    const got = h.pool.acquire('lanid=1')
    expect(got).toBeUndefined()
    // mismatched acquire closed the old standby and warmed the requested language
    await h.flush()
    expect(h.connects.at(-1)!.url).toContain('lanid=1')
  })

  it('keys standbys by the full query, so a translate session never adopts a plain one', async () => {
    const h = harness()
    const translateQuery = 'lanid=0&lid=1&fromlan=zh&tolan=en'
    await h.completeHandshake(translateQuery)
    // a plain speech session must not take the translation-mode standby
    expect(h.pool.acquire('lanid=0')).toBeUndefined()
    // let the miss-triggered plain rebuild settle first…
    await h.flush()
    // …then a translate warm replaces it, and the matching session takes it
    await h.completeHandshake(translateQuery)
    const got = h.pool.acquire(translateQuery)
    expect(got).toBeDefined()
    expect(h.connects.at(-1)!.url).toBe(`ws://pool.test/talentStreamAsr?${translateQuery}`)
  })

  it('invalidates the token when an idle standby receives 4010', async () => {
    const h = harness()
    await h.completeHandshake()
    h.sockets[0]!.emit('message', JSON.stringify({ errCode: '4010' }))
    expect(h.invalidate).toHaveBeenCalledTimes(1)
    expect(h.pool.acquire('lanid=0')).toBeUndefined()
  })

  it('authenticates the standby through headers, not the url', async () => {
    const h = harness()
    await h.completeHandshake()
    expect(h.connects[0]!.url).toBe('ws://pool.test/talentStreamAsr?lanid=0')
    expect(h.connects[0]!.headers['X-SC-Authorization']).toBe('tok')
    expect(h.connects[0]!.headers['X-SC-User-Id']).toBe('user-1')
  })

  it('dispose closes the standby and stops warming', async () => {
    const h = harness()
    await h.completeHandshake()
    const count = h.connects.length
    h.pool.dispose()
    expect((h.sockets[0]! as unknown as { closed: boolean }).closed).toBe(true)
    h.pool.warm('lanid=0')
    await h.flush()
    expect(h.connects.length).toBe(count)
  })
})
