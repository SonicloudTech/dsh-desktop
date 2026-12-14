import { describe, expect, it } from 'vitest'
import { SiniCloudTokenClient } from '../src/sinicloud/token'

function providerDouble(grants: Array<{ token: string; expiresAtMs: number } | undefined>) {
  let call = 0
  return {
    calls: 0,
    provider: async () => {
      const grants_ = grants
      const result = grants_[Math.min(call, grants_.length - 1)]
      call += 1
      return result
    },
  }
}

describe('SiniCloudTokenClient', () => {
  it('caches the grant until near expiry', async () => {
    let now = 1_000_000
    const http = providerDouble([{ token: 'tok-1', expiresAtMs: now + 7_200_000 }])
    const client = new SiniCloudTokenClient({ now: () => now, asrTokenProvider: http.provider })
    await expect(client.fetchToken()).resolves.toMatchObject({ token: 'tok-1' })
    now += 60 * 60 * 1000
    await expect(client.fetchToken()).resolves.toMatchObject({ token: 'tok-1' })
  })

  it('refreshes when less than five minutes remain', async () => {
    let now = 1_000_000
    const http = providerDouble([
      { token: 'tok-1', expiresAtMs: now + 3_600_000 },
      { token: 'tok-2', expiresAtMs: now + 3_600_000 },
    ])
    const client = new SiniCloudTokenClient({ now: () => now, asrTokenProvider: http.provider })
    await client.fetchToken()
    now += 3_590 * 1000
    await expect(client.fetchToken()).resolves.toMatchObject({ token: 'tok-2' })
  })

  it('shares one in-flight request across concurrent callers', async () => {
    const now = 1_000_000
    let fetches = 0
    const client = new SiniCloudTokenClient({
      now: () => now,
      asrTokenProvider: async () => {
        fetches += 1
        await new Promise((resolve) => { setTimeout(resolve, 10) })
        return { token: 'tok-shared', expiresAtMs: now + 3_600_000 }
      },
    })
    const [first, second] = await Promise.all([client.fetchToken(), client.fetchToken()])
    expect(first.token).toBe('tok-shared')
    expect(second.token).toBe('tok-shared')
    expect(fetches).toBe(1)
  })

  it('throws a clear error when the login session cannot grant a token', async () => {
    const client = new SiniCloudTokenClient({
      now: Date.now,
      asrTokenProvider: async () => undefined,
    })
    await expect(client.fetchToken()).rejects.toThrow('未登录，语音功能不可用')
  })

  it('rejects a grant with an empty token', async () => {
    const client = new SiniCloudTokenClient({
      now: Date.now,
      asrTokenProvider: async () => ({ token: '', expiresAtMs: Date.now() + 3_600_000 }),
    })
    await expect(client.fetchToken()).rejects.toThrow('未登录，语音功能不可用')
  })

  it('invalidate clears the cache so the next fetch re-requests', async () => {
    const now = 1_000_000
    const http = providerDouble([
      { token: 'tok-1', expiresAtMs: now + 3_600_000 },
      { token: 'tok-2', expiresAtMs: now + 3_600_000 },
    ])
    const client = new SiniCloudTokenClient({ now: () => now, asrTokenProvider: http.provider })
    await expect(client.fetchToken()).resolves.toMatchObject({ token: 'tok-1' })
    client.invalidate()
    await expect(client.fetchToken()).resolves.toMatchObject({ token: 'tok-2' })
  })

  it('recovers after a provider throw', async () => {
    const now = 1_000_000
    let fail = true
    const client = new SiniCloudTokenClient({
      now: () => now,
      asrTokenProvider: async () => {
        if (fail) throw new Error('network')
        return { token: 'tok-recovered', expiresAtMs: now + 3_600_000 }
      },
    })
    await expect(client.fetchToken()).rejects.toThrow('未登录，语音功能不可用')
    fail = false
    await expect(client.fetchToken()).resolves.toMatchObject({ token: 'tok-recovered' })
  })
})
