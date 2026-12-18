/** Native onboarding reuses authenticated Web RPC and never reads credential values. */
import { describe, expect, it, vi } from 'vitest'
import { connectDesktopWelcome } from '../src/welcome-backend.ts'

interface TransportOptions {
  /** Phone-login namespace answer: absent, or its session state. */
  readonly phone?: 'absent' | { session: { phone: string; expiresAt: number } | null; ended?: 'signed-out' | 'expired' }
  /** Voice-mouse namespace answer: absent, serving error, offline (no resolved SN), or online. */
  readonly mouse?: 'absent' | 'error' | 'offline' | 'online'
  /** Live voice-session projection riding the voice-mouse state answer. */
  readonly voice?: Record<string, unknown>
  /** AI-key press wake riding the voice-mouse state answer. */
  readonly aiWake?: { seq: number; at?: number }
  /** M-key link wake riding the voice-mouse state answer. */
  readonly linkWake?: { seq: number; at?: number; url?: string }
  /** Word conversion riding the voice-mouse state answer. */
  readonly wordProgress?: Record<string, unknown>
  /** Host notice riding the voice-mouse state answer. */
  readonly notice?: Record<string, unknown>
}

function transport(preference?: string, options: TransportOptions = {}) {
  const keys = new Map<string, string>()
  const namespaces = [
    { ns: 'llm-deepseek', value: { apiKeyEnv: 'CUSTOM_DEEPSEEK_KEY' } },
    { ns: 'llm-pi-ai', value: { profiles: { example: { apiKeyEnv: 'EXAMPLE_API_KEY' } } } },
    { ns: 'locale', value: preference === undefined ? {} : { preference } },
  ]
  const absent = { code: 'gateway/invocation-unavailable', message: 'no active Remote method exports this endpoint' }
  const send = vi.fn<Parameters<typeof connectDesktopWelcome>[1]>(async (_input, init) => {
    if (init?.method !== 'POST') return new Response('index')
    const { rpcId, method, payload } = JSON.parse(init.body as string) as {
      rpcId: string
      method: string
      payload: { args: { ref: string; value: string; refs: string[]; phone: string; code: string } }
    }
    let value: unknown
    let failure: { code: string; message: string } | undefined
    if (method === 'account/getState') value = { links: { usageUrl: 'http://localhost/usage', topUpUrl: 'http://localhost/top_up' }, status: 'signed-out', attempt: null }
    else if (method === 'settings/describe') value = { namespaces }
    else if (method === 'llm/listConfigurableProviders') value = [{ settingsNs: 'llm-pi-ai', settingsPath: ['profiles', 'example'] }]
    else if (method === 'productAnalytics/enabled') value = true
    else if (method === 'productAnalytics/report') value = undefined
    else if (method === 'credentials/set') keys.set(payload.args.ref, payload.args.value)
    else if (method === 'phoneLogin/state') {
      if (options.phone === undefined || options.phone === 'absent') failure = absent
      else value = { session: options.phone.session, ended: options.phone.ended ?? null }
    }
    else if (method === 'phoneLogin/getCaptcha') value = { ok: true, captcha: { image: 'data:image/png;base64,T', key: 'K' } }
    else if (method === 'phoneLogin/requestCode') value = { ok: true, resendInSeconds: 60 }
    else if (method === 'phoneLogin/verify') {
      value = payload.args.code === '123456'
        ? { ok: true, session: { phone: '138****8000', expiresAt: 9 } }
        : { ok: false, reason: 'code-mismatch', message: '短信验证码错误' }
    }
    else if (method === 'phoneLogin/signOut') value = { session: null, ended: null }
    else if (method === 'voiceMouse/state') {
      if (options.mouse === undefined || options.mouse === 'absent') failure = absent
      else if (options.mouse === 'error') failure = { code: 'gateway/invocation-failed', message: 'plugin inert' }
      else value = {
        devices: options.mouse === 'online'
          ? [{ id: 'usb-1', sn: 'SN1', battery: 80, mode: 'USB' }]
          : [{ id: 'usb-1', sn: null, battery: null, mode: '?' }],
        provisioning: [], dpiOptions: [],
        ...(options.voice === undefined ? {} : { voice: options.voice }),
        ...(options.aiWake === undefined ? {} : { aiWake: options.aiWake }),
        ...(options.linkWake === undefined ? {} : { linkWake: options.linkWake }),
        ...(options.wordProgress === undefined ? {} : { wordProgress: options.wordProgress }),
        ...(options.notice === undefined ? {} : { notice: options.notice }),
      }
    }
    else value = Object.fromEntries(payload.args.refs.map(ref => [ref, { configured: keys.has(ref), writable: true }]))
    return Response.json(failure === undefined
      ? { type: 'server-response', rpcId, result: { ok: true, value } }
      : { type: 'server-response', rpcId, result: { ok: false, error: failure } })
  })
  return { send, keys, namespaces }
}

const url = 'http://127.0.0.1:19387/?token=fixture'

describe('desktop welcome Web operations', () => {
  it('authenticates through Web and stores only through the configured credential reference', async () => {
    const host = transport()
    const backend = await connectDesktopWelcome(url, host.send)
    expect(host.send).toHaveBeenCalledExactlyOnceWith(url, { credentials: 'include' })
    expect(await backend.analyticsEnabled()).toBe(true)
    expect(await backend.save('sk-example')).toEqual({ ok: true })
    expect(host.keys.get('CUSTOM_DEEPSEEK_KEY')).toBe('sk-example')
    expect(await backend.read()).toEqual({
      loggedIn: false, hasApiKey: true, writable: true, localePreference: null,
      phoneLoginActive: false, phoneSessionValid: false, mouseOnline: false,
    })
    for (const [input, init] of host.send.mock.calls.slice(1)) {
      expect(input).toMatch(/^http:\/\/127\.0\.0\.1:19387\/api\//u)
      expect(init).toMatchObject({ credentials: 'include', redirect: 'error' })
    }
  })

  it('reads the explicit language preference and recognizes another provider key', async () => {
    const host = transport('zh')
    host.keys.set('EXAMPLE_API_KEY', 'sk-other')
    const backend = await connectDesktopWelcome(url, host.send)
    expect(await backend.read()).toMatchObject({ localePreference: 'zh', hasApiKey: true })
    host.keys.clear()
    expect(await backend.read()).toMatchObject({ hasApiKey: false })
    expect(host.send.mock.calls.every(([, init]) => !(init?.body as string | undefined)?.includes('credentials/set'))).toBe(true)
  })

  it('reads language without querying account or model providers', async () => {
    const host = transport('zh')
    const backend = await connectDesktopWelcome(url, host.send)
    host.send.mockClear()
    expect(await backend.readLocalePreference()).toBe('zh')
    expect(host.send).toHaveBeenCalledOnce()
    expect(host.send.mock.calls[0]![0]).toContain('/api/settings/describe')
  })

  it('allows profiles without the official provider and retains custom key detection', async () => {
    const host = transport()
    host.namespaces.splice(0, 1)
    const backend = await connectDesktopWelcome(url, host.send)
    expect(await backend.read()).toMatchObject({ hasApiKey: false, writable: false })
    host.keys.set('EXAMPLE_API_KEY', 'custom-key')
    expect(await backend.read()).toMatchObject({ hasApiKey: true, writable: false })
    expect(await backend.save('official-key')).toEqual({ ok: false })
    expect(host.keys.has('undefined')).toBe(false)
  })

  it.each(['', 'bad key', 'key\n'])('rejects malformed keys without contacting a provider: %s', async (value) => {
    const host = transport()
    const backend = await connectDesktopWelcome(url, host.send)
    host.send.mockClear()
    expect(await backend.save(value)).toEqual({ ok: false })
    expect(host.send).not.toHaveBeenCalled()
  })

  it('keeps provider diagnostics out of failures and rejects unmatched RPC envelopes', async () => {
    const host = transport()
    const backend = await connectDesktopWelcome(url, host.send)
    host.send.mockRejectedValueOnce(new Error('private credential sk-must-not-leak'))
    expect(await backend.save('sk-example')).toEqual({ ok: false })
    host.send.mockResolvedValueOnce(Response.json({ type: 'server-response', rpcId: 'other', result: { ok: true } }))
    await expect(backend.read()).rejects.toThrow('Web RPC failed')
  })


  it('submits native analytics through authenticated RPC with a bounded request', async () => {
    const host = transport()
    const backend = await connectDesktopWelcome(url, host.send)
    const event = { eventName: 'desktop_app_launch' as const, timestamp: 100, attributes: {} }
    await backend.report(event)
    const [input, init] = host.send.mock.calls.at(-1)!
    expect(input).toBe('http://127.0.0.1:19387/api/productAnalytics/report')
    expect(init?.credentials).toBe('include')
    expect(init?.signal).toBeInstanceOf(AbortSignal)
    expect(JSON.parse(init!.body as string)).toMatchObject({ payload: { args: { event } } })
  })

  it('refuses an unauthenticated Web launch', async () => {
    const send = vi.fn<Parameters<typeof connectDesktopWelcome>[1]>(async () => new Response(null, { status: 401 }))
    await expect(connectDesktopWelcome(url, send)).rejects.toThrow('Web authentication failed')
  })
})

describe('desktop welcome phone and mouse probes', () => {
  it('reads the phone session and mouse-online facts while both namespaces serve', async () => {
    const host = transport(undefined, {
      phone: { session: { phone: '138****8000', expiresAt: 9 } },
      mouse: 'online',
    })
    const backend = await connectDesktopWelcome(url, host.send)
    expect(await backend.read()).toMatchObject({
      phoneLoginActive: true, phoneSessionValid: true, mouseOnline: true,
    })
    expect(await backend.phone.state()).toEqual({ session: { phone: '138****8000', expiresAt: 9 }, ended: null })
    expect(await backend.mouseOnline()).toBe(true)
  })

  it('treats an absent namespace as inactive and a transient identity as offline', async () => {
    const host = transport(undefined, { phone: 'absent', mouse: 'offline' })
    const backend = await connectDesktopWelcome(url, host.send)
    expect(await backend.phone.state()).toBeUndefined()
    expect(await backend.mouseOnline()).toBe(false)
    expect(await backend.read()).toMatchObject({ phoneLoginActive: false, phoneSessionValid: false, mouseOnline: false })
  })

  it('reads a serving error from the mouse namespace as offline instead of failing boot', async () => {
    const host = transport(undefined, { phone: 'absent', mouse: 'error' })
    const backend = await connectDesktopWelcome(url, host.send)
    expect(await backend.mouseOnline()).toBe(false)
    expect(await backend.read()).toMatchObject({ phoneLoginActive: false, phoneSessionValid: false, mouseOnline: false })
  })

  it('forwards verification and sign-out with validated wire results', async () => {
    const host = transport(undefined, { phone: { session: { phone: '138****8000', expiresAt: 9 } } })
    const backend = await connectDesktopWelcome(url, host.send)
    expect(await backend.phone.getCaptcha()).toEqual({ ok: true, captcha: { image: 'data:image/png;base64,T', key: 'K' } })
    expect(await backend.phone.requestCode('13800138000', 'K', 'AB')).toEqual({ ok: true, resendInSeconds: 60 })
    expect(await backend.phone.verify('13800138000', '000000'))
      .toEqual({ ok: false, reason: 'code-mismatch', message: '短信验证码错误' })
    expect(await backend.phone.verify('13800138000', '123456'))
      .toEqual({ ok: true, session: { phone: '138****8000', expiresAt: 9 } })
    expect(await backend.phone.signOut()).toEqual({ session: null, ended: null })
    await backend.phone.signOutIfActive()
    expect(host.send.mock.calls.filter(([input]) => input.includes('phoneLogin/signOut'))).toHaveLength(2)
  })

  it('signs out an absent namespace without a sign-out request and fails loud on other gateway errors', async () => {
    const absent = transport(undefined, { phone: 'absent' })
    const backend = await connectDesktopWelcome(url, absent.send)
    absent.send.mockClear()
    await backend.phone.signOutIfActive()
    expect(absent.send.mock.calls.some(([input]) => input.includes('phoneLogin/signOut'))).toBe(false)
    absent.send.mockResolvedValueOnce(Response.json({
      type: 'server-response', rpcId: 'fixture', result: { ok: false, error: { code: 'gateway/internal', message: 'boom' } },
    }))
    await expect(backend.read()).rejects.toThrow('Web RPC failed')
  })

  it('rejects malformed phone-login wire values', async () => {
    const host = transport(undefined, { phone: { session: null } })
    const backend = await connectDesktopWelcome(url, host.send)
    const echo = async (value: unknown): Promise<void> => {
      host.send.mockImplementationOnce(async (_input: string, init?: RequestInit) => {
        const { rpcId } = JSON.parse(init!.body as string) as { rpcId: string }
        return Response.json({ type: 'server-response', rpcId, result: { ok: true, value } })
      })
    }
    await echo({ session: { phone: 138 } })
    await expect(backend.phone.state()).rejects.toThrow('invalid phone-login')
    await echo({ ok: false, reason: 'mystery' })
    await expect(backend.phone.requestCode('13800138000', 'K', 'AB')).rejects.toThrow('invalid phone-login')
  })

  it('voiceMouseProbe parses the live voice projection and defaults unknown enum spellings', async () => {
    const host = transport(undefined, { mouse: 'offline', voice: {
      phase: 'listening', mode: 'translation', interim: '你好', finalText: '', sourceText: '', position: 'bottom-center', seq: 7,
    }, aiWake: { seq: 2, at: 1 }, linkWake: { seq: 3, at: 4, url: 'https://example.com/' } })
    const backend = await connectDesktopWelcome(url, host.send)
    expect(await backend.voiceMouseProbe()).toEqual({
      bubble: {
        phase: 'listening', mode: 'translation', interim: '你好', finalText: '', sourceText: '', position: 'bottom-center', seq: 7,
        permissionDenied: false,
      },
      aiWake: { seq: 2, at: 1 },
      linkWake: { seq: 3, at: 4, url: 'https://example.com/' },
    })
    const loose = transport(undefined, { mouse: 'offline', voice: { phase: 'finished', mode: 'weird', position: 'weird' } })
    expect(await (await connectDesktopWelcome(url, loose.send)).voiceMouseProbe()).toEqual({
      bubble: {
        phase: 'finished', mode: 'typing', interim: '', finalText: '', sourceText: '', position: 'bottom-right', seq: 0,
        permissionDenied: false,
      },
    })
  })

  it('voiceMouseProbe reads undefined for absent namespaces and unusable answers', async () => {
    const absent = transport(undefined, { mouse: 'absent' })
    expect(await (await connectDesktopWelcome(url, absent.send)).voiceMouseProbe()).toBeUndefined()
    const inert = transport(undefined, { mouse: 'error' })
    expect(await (await connectDesktopWelcome(url, inert.send)).voiceMouseProbe()).toBeUndefined()
    const idle = transport(undefined, { mouse: 'offline', voice: { phase: 'idle' }, aiWake: { seq: 5, at: 9 },
      linkWake: { seq: 1, at: 2, url: 'https://example.com/link' } })
    expect(await (await connectDesktopWelcome(url, idle.send)).voiceMouseProbe()).toEqual({ aiWake: { seq: 5, at: 9 },
      linkWake: { seq: 1, at: 2, url: 'https://example.com/link' } })
  })

  it('voiceMouseProbe parses word progress and host notices, dropping malformed frames', async () => {
    const host = transport(undefined, {
      mouse: 'offline',
      wordProgress: { seq: 4, at: 5, phase: 'done', path: 'C:/tmp/t.docx', filename: 't.docx', saveDir: 'C:/dest' },
      notice: { seq: 1, at: 2, kind: 'signin-required' },
    })
    expect(await (await connectDesktopWelcome(url, host.send)).voiceMouseProbe()).toEqual({
      wordProgress: { seq: 4, at: 5, phase: 'done', path: 'C:/tmp/t.docx', filename: 't.docx', saveDir: 'C:/dest' },
      notice: { seq: 1, at: 2, kind: 'signin-required' },
    })
    // An unknown phase or kind drops the whole frame — the poll's dedupe
    // counters never see a half-parsed projection.
    const brokenPhase = transport(undefined, { mouse: 'offline', wordProgress: { seq: 4, at: 5, phase: 'uploading' },
      notice: { seq: 1, at: 2, kind: 'help' } })
    expect(await (await connectDesktopWelcome(url, brokenPhase.send)).voiceMouseProbe()).toEqual({})
  })
})
