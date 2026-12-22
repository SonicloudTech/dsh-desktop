import { describe, expect, it, vi } from 'vitest'
import { ShengyunClient, resolveExpireMs } from '../src/http.ts'

/** One scripted fetch; most tests supply a JSON envelope body here. */
function client(body: unknown, status = 200, now = () => 1_000_000) {
  const fetch = vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }))
  return { api: new ShengyunClient({ baseURL: 'https://harness.test', companyId: '1015', now, fetch }), fetch }
}

/** A mock captcha PNG body with the key in the response header, per the real endpoint. */
function captchaResponse(key: string): () => Response {
  return () => new Response(new Uint8Array([0x89, 0x50, 0x4E, 0x47]), { status: 200, headers: { 'content-type': 'image/png', key } })
}

const envelope = (data: unknown, code = 1, extra: Record<string, unknown> = {}): unknown => ({ code, msg: '成功', data, time: 1, ...extra })

/** A `mouse_` token whose base64url payload carries an absolute `exp`, as the real endpoint serves. */
function mouseToken(exp: number): string {
  return `mouse_${Buffer.from(JSON.stringify({ id: 'u1', sn: 'SN1', merchant_id: 1, exp })).toString('base64url')}.sig`
}

describe('resolveExpireMs', () => {
  it('reads large values as absolute epoch seconds and small ones as durations', () => {
    expect(resolveExpireMs(1_792_460_261, 0)).toBe(1_792_460_261_000)
    expect(resolveExpireMs(604_800, 1_000_000)).toBe(1_000_000 + 604_800_000)
  })
})

describe('ShengyunClient', () => {
  it('parses a captcha from the raw PNG body with the key header', async () => {
    const fetch = vi.fn(captchaResponse('K-HEADER'))
    const api = new ShengyunClient({ baseURL: 'https://harness.test', companyId: '1015', now: () => 0, fetch: fetch as unknown as typeof globalThis.fetch })
    const result = await api.getCaptcha()
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.value.key).toBe('K-HEADER')
      expect(result.value.image).toContain('data:image/png;base64,')
    }
    // 独立通道同样携带渠道头
    const call = fetch.mock.calls[0] as unknown as { [1]: RequestInit }
    expect(new Request('https://harness.test/x', call[1]).headers.get('company-id')).toBe('1015')
    const missingKey = vi.fn(() => new Response(new Uint8Array([0x89]), { status: 200, headers: { 'content-type': 'image/png' } }))
    const broken = new ShengyunClient({ baseURL: 'https://harness.test', companyId: '1015', now: () => 0, fetch: missingKey as unknown as typeof globalThis.fetch })
    expect(await broken.getCaptcha()).toMatchObject({ ok: false, failure: { kind: 'rejected' } })
  })

  it('sends the SMS request as FormData with the captcha key and answer', async () => {
    const { api, fetch } = client(envelope(null))
    expect(await api.sendSms('13800138000', 'K1', 'AB12')).toEqual({ ok: true, value: null })
    const call = fetch.mock.calls[0] as unknown as { length: number; [0]: string; [1]: RequestInit }
    const url = call[0]
    const init = call[1]
    expect(url).toBe('https://harness.test/api/user.sms/send')
    expect(init?.method).toBe('POST')
    const form = init?.body as FormData
    expect(form).toBeInstanceOf(FormData)
    expect(form.get('phone')).toBe('13800138000')
    expect(form.get('event')).toBe('captcha')
    expect(form.get('key')).toBe('K1')
    expect(form.get('code')).toBe('AB12')
    // The transport derives the multipart Content-Type from the FormData body,
    // so a server-side multipart parser can read the fields.
    expect(new Request(url, init).headers.get('content-type')).toMatch(/^multipart\/form-data; boundary=/)
  })

  it('sends the phoneLogin request as FormData', async () => {
    const { api, fetch } = client(envelope({ token: 'mouse_T', expire: 604_800 }))
    await api.phoneLogin('13800138000', '123456')
    const call = fetch.mock.calls[0] as unknown as { [0]: string; [1]: RequestInit }
    const form = call[1]?.body as FormData
    expect(form).toBeInstanceOf(FormData)
    expect(form.get('phone')).toBe('13800138000')
    expect(form.get('captcha')).toBe('123456')
    // 渠道化：登录必带 company-id，否则后端 1001 拒绝
    expect(new Request(call[0], call[1]).headers.get('company-id')).toBe('1015')
  })

  it('labels every JSON string body application/json; the backend rejects otherwise-untyped POSTs', async () => {
    const { api, fetch } = client(envelope({ models: [] }))
    expect(await api.companySnModels('mouse_T', ['SN1'])).toEqual({ ok: true, value: { models: [], invalidSns: [] } })
    const call = fetch.mock.calls[0] as unknown as { [0]: string; [1]: RequestInit }; const url = call[0]; const init = call[1]
    expect(init?.body).toBe('{"sn":"SN1"}')
    expect(new Request(url, init).headers.get('content-type')).toBe('application/json')
    // 渠道头在信封通道全量携带，不只在登录
    expect(new Request(url, init).headers.get('company-id')).toBe('1015')
  })

  it('carries reasoning capability columns only on rows that offer a usable level', async () => {
    const { api } = client(envelope({
      models: [
        { model: 'glm-5.3-flashx', name: '智谱', status: 1, weigh: 2, reasoning: 1, reasoningEfforts: ['off', 'low', 'medium', 'high'] },
        { model: 'deepseek-v4.1', name: 'DS', status: 1, weigh: 1, reasoning: 0, reasoningEfforts: [] },
        { model: 'legacy-row', name: '旧目录行', status: 1, weigh: 0 },
      ],
    }))
    expect(await api.companySnModels('mouse_T', ['SN1'])).toEqual({
      ok: true,
      value: {
        models: [
          { id: 'glm-5.3-flashx', name: '智谱', weigh: 2, reasoning: 1, reasoningEfforts: ['off', 'low', 'medium', 'high'] },
          { id: 'deepseek-v4.1', name: 'DS', weigh: 1 },
          { id: 'legacy-row', name: '旧目录行', weigh: 0 },
        ],
        invalidSns: [],
      },
    })
  })

  it('reads the services config snapshot and drops unusable entries', async () => {
    const { api, fetch } = client(envelope({ services: {
      ocr: { url: 'https://harness.test/api/ocr/image2text', token: 'mouse_T' },
      translate: { url: 'https://harness.test/api/ocr/translate', token: 'mouse_T', from: 'auto', to: 'auto' },
      word: { url: 'https://harness.test/api/convert/uploadfile', status_url: 'https://harness.test/api/convert/status', token: 'mouse_T' },
    } }))
    expect(await api.servicesConfig('mouse_T')).toEqual({
      ok: true,
      value: {
        ocr: { url: 'https://harness.test/api/ocr/image2text', token: 'mouse_T' },
        translate: { url: 'https://harness.test/api/ocr/translate', token: 'mouse_T', from: 'auto', to: 'auto' },
        word: { url: 'https://harness.test/api/convert/uploadfile', status_url: 'https://harness.test/api/convert/status', token: 'mouse_T' },
      },
    })
    const call = fetch.mock.calls[0] as unknown as { [0]: string; [1]: RequestInit }
    expect(call[0]).toBe('https://harness.test/api/services/config')
    expect(new Request(call[0], call[1]).headers.get('token')).toBe('mouse_T')
  })

  it('drops services config entries with unusable url or token fields', async () => {
    const { api } = client(envelope({ services: {
      ocr: { url: 'ftp://nope.example/ocr', token: 'mouse_T' },
      translate: { url: 'https://harness.test/api/ocr/translate', token: '' },
      word: { url: 'https://harness.test/api/convert/uploadfile', status_url: 'relative/path', token: 'mouse_T' },
    } }))
    expect(await api.servicesConfig('mouse_T')).toMatchObject({ ok: false, failure: { kind: 'rejected' } })
  })

  it('keeps a partial services config snapshot when only some entries survive', async () => {
    const { api } = client(envelope({ services: {
      ocr: { url: 'https://harness.test/api/ocr/image2text', token: 'mouse_T' },
      translate: null,
      word: { url: 'https://harness.test/api/convert/uploadfile', token: 'mouse_T' },
    } }))
    // word drops: no status_url; translate drops: not an object. One survivor
    // still delivers a usable snapshot.
    expect(await api.servicesConfig('mouse_T')).toEqual({
      ok: true,
      value: { ocr: { url: 'https://harness.test/api/ocr/image2text', token: 'mouse_T' } },
    })
  })

  it('rejects a services config response without a services object', async () => {
    const { api } = client(envelope({}))
    expect(await api.servicesConfig('mouse_T')).toMatchObject({ ok: false, failure: { kind: 'rejected' } })
  })

  it('opens a session with the duration-form expire from phoneLogin', async () => {
    const { api } = client(envelope({ token: 'mouse_ABC', expire: 604_800 }))
    expect(await api.phoneLogin('13800138000', '123456')).toEqual({
      ok: true,
      value: { token: 'mouse_ABC', expiresAt: 1_000_000 + 604_800_000 },
    })
  })

  it('also accepts the expire nested in the user object', async () => {
    const { api } = client(envelope({ token: 'T', user: { expire: 2592000 } }))
    expect(await api.phoneLogin('13800138000', '123456')).toMatchObject({ ok: true, value: { expiresAt: 1_000_000 + 2592000_000 } })
  })

  it('reads the deadline from the token payload when the response carries no expire', async () => {
    const token = mouseToken(1_795_310_953)
    const { api } = client(envelope({ token, user: { phone: '13365748027', userType: 0 } }))
    expect(await api.phoneLogin('13365748027', '123456')).toEqual({
      ok: true,
      value: { token, expiresAt: 1_795_310_953_000 },
    })
  })

  it('falls back to the 30-day lifetime when neither expire nor a decodable token arrives', async () => {
    const { api } = client(envelope({ token: 'mouse_###.sig' }))
    expect(await api.phoneLogin('13800138000', '123456')).toMatchObject({ ok: true, value: { expiresAt: 1_000_000 + 2_592_000_000 } })
  })

  it('names the data keys when the login response carries no token', async () => {
    const { api } = client(envelope({ user: { phone: '13800138000' } }))
    const result = await api.phoneLogin('13800138000', '123456')
    expect(result).toMatchObject({ ok: false, failure: { kind: 'rejected' } })
    if (!result.ok && result.failure.kind === 'rejected') expect(result.failure.message).toContain('data keys: user')
  })

  it('derives a renewed deadline from the new token when the response omits expire', async () => {
    const next = mouseToken(1_795_310_953)
    const { api } = client(envelope({ token: next }, 1, { error_code: 0, error_msg: '' }))
    expect(await api.refreshToken('mouse_OLD')).toEqual({ ok: true, value: { token: next, expiresAt: 1_795_310_953_000 } })
  })

  it('replaces an empty error_msg with the bare error_code', async () => {
    const { api } = client(envelope(null, 1, { error_code: 1004, error_msg: '' }))
    expect(await api.refreshToken('mouse_T')).toEqual({
      ok: false,
      failure: { kind: 'rejected', message: 'error_code 1004', errorCode: 1004 },
    })
  })

  it('reads userinfo with its membership facade and masks the phone', async () => {
    const { api } = client(envelope({
      user: { phone: '13800138000' },
      membership: { membership_required: true, is_member: false, expire_time: null, trial_remaining: 5, trial_used: 0 },
    }))
    expect(await api.userinfo('mouse_T')).toEqual({
      ok: true,
      value: {
        phone: '138****8000',
        membership: { membershipRequired: true, isMember: false, expireTime: null, trialRemaining: 5 },
      },
    })
  })

  it('accepts camelCase membership spellings from userinfo', async () => {
    const { api } = client(envelope({
      user: { phone: '13800138000' },
      membership: { membershipRequired: true, isMember: true, expireTime: '2026-12-31 16:21:54', trialRemaining: 3 },
    }))
    expect(await api.userinfo('mouse_T')).toEqual({
      ok: true,
      value: {
        phone: '138****8000',
        membership: { membershipRequired: true, isMember: true, expireTime: '2026-12-31 16:21:54', trialRemaining: 3 },
      },
    })
  })

  it('treats code=4001 as token expiry and code=0 as a rejection with msg', async () => {
    const expired = client(envelope(null, 4001))
    expect(await expired.api.userinfo('T')).toEqual({ ok: false, failure: { kind: 'token-expired' } })
    const rejected = client(envelope(null, 0), 200)
    expect(await rejected.api.sendSms('13800138000', 'K', 'A')).toEqual({ ok: false, failure: { kind: 'rejected', message: '成功' } })
  })

  it('honors error_code on refreshToken: zero succeeds, non-zero fails even with code=1', async () => {
    const ok = client(envelope({ token: 'mouse_NEXT', expire: 1_792_460_261 }, 1, { error_code: 0, error_msg: '' }))
    expect(await ok.api.refreshToken('mouse_OLD')).toEqual({
      ok: true,
      value: { token: 'mouse_NEXT', expiresAt: 1_792_460_261_000 },
    })
    const disabled = client(envelope(null, 1, { error_code: 1004, error_msg: '账号已禁用' }))
    expect(await disabled.api.refreshToken('mouse_OLD')).toEqual({
      ok: false,
      failure: { kind: 'rejected', message: '账号已禁用', errorCode: 1004 },
    })
  })

  it('classifies transport failures as network errors', async () => {
    const fetch = vi.fn(async () => { throw new TypeError('fetch failed') })
    const api = new ShengyunClient({ baseURL: 'https://harness.test', companyId: '1015', now: () => 0, fetch: fetch as unknown as typeof globalThis.fetch })
    expect(await api.getCaptcha()).toEqual({ ok: false, failure: { kind: 'network' } })
    const http500 = client(envelope(null), 500)
    expect(await http500.api.logout('T')).toEqual({ ok: false, failure: { kind: 'network' } })
  })

  it('carries the token header on authorized endpoints', async () => {
    for (const run of [
      (api: ShengyunClient) => api.userinfo('mouse_T'),
      (api: ShengyunClient) => api.refreshToken('mouse_T'),
      (api: ShengyunClient) => api.logout('mouse_T'),
    ]) {
      const { api, fetch } = client(envelope({ token: 'mouse_N', expire: 1_792_460_261 }, 1, { error_code: 0 }))
      await run(api)
      const call = fetch.mock.calls[0] as unknown as { [1]: RequestInit }
      const init = call[1] as RequestInit & { headers: Record<string, string> }
      expect(init.headers.token).toBe('mouse_T')
    }
  })

  it('reads the balance from its points-only projection', async () => {
    const { api } = client(envelope({ points: 422, totalRecharge: 422, totalConsumed: 0 }))
    await expect(api.balance('mouse_T')).resolves.toEqual({
      ok: true,
      value: { points: 422, totalRecharge: 422, totalConsumed: 0 },
    })
  })

  it('ignores the pre-2026-12 token-denominated balance field when the server still sends it', async () => {
    const { api } = client(envelope({ balance: 42_200_000, points: 422, pointsTokens: 42_200_000, totalRecharge: 422, totalConsumed: 0 }))
    await expect(api.balance('mouse_T')).resolves.toEqual({
      ok: true,
      value: { points: 422, totalRecharge: 422, totalConsumed: 0 },
    })
  })

  it('parses every served changeType with numeric ids, mapping zero to null', async () => {
    const row = (over: Record<string, unknown>): Record<string, unknown> => ({
      id: 1, userId: 'u1', companyId: 1, changeType: 'consume', changeAmount: -9_349, points: 0,
      balanceAfter: 42_133_741, orderId: 0, packageId: 0, modelId: 106, remark: '对话 glm-5.3-flashx',
      createTime: '2026-11-02T15:19:14.71+08:00', ...over,
    })
    const { api } = client(envelope({
      list: [
        row({ changeType: 'migrate', changeAmount: 42_133_741, points: 422, balanceAfter: 422, packageId: 3, modelId: 0, remark: '存量token余额迁移' }),
        row({ changeType: 'recharge', changeAmount: 500_000, orderId: 77, modelId: 0, remark: '充值' }),
        row({ changeType: 'admin_adjust', changeAmount: 10, remark: '调整' }),
        row({}),
      ],
      total: 556,
    }))
    const result = await api.records('mouse_T', 1, 4)
    expect(result).toEqual({
      ok: true,
      value: {
        total: 556,
        list: [
          { changeType: 'migrate', changeAmount: 42_133_741, points: 422, balanceAfter: 422, modelId: null, packageId: 3, orderId: null, remark: '存量token余额迁移', createTime: '2026-11-02T15:19:14.71+08:00' },
          { changeType: 'recharge', changeAmount: 500_000, points: 0, balanceAfter: 42_133_741, modelId: null, packageId: null, orderId: 77, remark: '充值', createTime: '2026-11-02T15:19:14.71+08:00' },
          { changeType: 'admin_adjust', changeAmount: 10, points: 0, balanceAfter: 42_133_741, modelId: 106, packageId: null, orderId: null, remark: '调整', createTime: '2026-11-02T15:19:14.71+08:00' },
          { changeType: 'consume', changeAmount: -9_349, points: 0, balanceAfter: 42_133_741, modelId: 106, packageId: null, orderId: null, remark: '对话 glm-5.3-flashx', createTime: '2026-11-02T15:19:14.71+08:00' },
        ],
      },
    })
  })

  it('rejects a ledger row whose changeType the client does not know', async () => {
    const { api } = client(envelope({
      list: [{ id: 1, changeType: 'compounding', changeAmount: 1, balanceAfter: 1, createTime: 't' }],
      total: 1,
    }))
    await expect(api.records('mouse_T', 1, 1)).resolves.toMatchObject({
      ok: false,
      failure: { kind: 'rejected', message: expect.stringContaining('compounding') },
    })
  })
})


describe('ShengyunClient language header', () => {
  const jsonFetch = (fetch = vi.fn(async () => new Response(JSON.stringify(envelope(null)), { status: 200, headers: { 'content-type': 'application/json' } }))) => fetch
  const initOf = (call: unknown): RequestInit => (call as unknown as { [1]: RequestInit })[1]

  it('carries lang on the envelope, captcha, and ASR-token endpoints', async () => {
    const fetch = jsonFetch()
    const api = new ShengyunClient({ baseURL: 'https://harness.test', companyId: '1015', lang: () => 'en', now: () => 0, fetch: fetch as unknown as typeof globalThis.fetch })
    await api.sendSms('13800138000', 'K1', 'AB12')
    await api.openSignGenerate('mouse_x.y')
    expect(fetch).toHaveBeenCalledTimes(2)
    for (const call of fetch.mock.calls) {
      expect(new Request('https://harness.test/x', initOf(call)).headers.get('lang')).toBe('en')
    }
  })

  it('omits the header entirely when the seam is absent', async () => {
    const { api, fetch } = client(envelope(null))
    await api.sendSms('13800138000', 'K1', 'AB12')
    expect(new Request('https://harness.test/x', initOf(fetch.mock.calls[0])).headers.get('lang')).toBeNull()
  })

  it('reads the seam per request so a language switch takes effect immediately', async () => {
    let current: 'zh' | 'en' = 'zh'
    const fetch = jsonFetch()
    const api = new ShengyunClient({ baseURL: 'https://harness.test', companyId: '1015', lang: () => current, now: () => 0, fetch: fetch as unknown as typeof globalThis.fetch })
    await api.sendSms('13800138000', 'K1', 'AB12')
    current = 'en'
    await api.sendSms('13800138000', 'K1', 'AB12')
    expect(new Request('https://harness.test/x', initOf(fetch.mock.calls[0])).headers.get('lang')).toBe('zh')
    expect(new Request('https://harness.test/x', initOf(fetch.mock.calls[1])).headers.get('lang')).toBe('en')
  })

  it('carries lang on the standalone captcha request', async () => {
    const fetch = vi.fn(captchaResponse('K-LANG'))
    const api = new ShengyunClient({ baseURL: 'https://harness.test', companyId: '1015', lang: () => 'en', now: () => 0, fetch: fetch as unknown as typeof globalThis.fetch })
    expect(await api.getCaptcha()).toMatchObject({ ok: true })
    expect(new Request('https://harness.test/x', initOf(fetch.mock.calls[0])).headers.get('lang')).toBe('en')
  })
})

describe('ShengyunClient language seam failures', () => {
  it('never takes a request down: a throwing seam reads as no header', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify(envelope(null)), { status: 200, headers: { 'content-type': 'application/json' } }))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const api = new ShengyunClient({
      baseURL: 'https://harness.test', companyId: '1015',
      lang: () => { throw new Error('cannot get property "settings" without inject') },
      now: () => 0, fetch: fetch as unknown as typeof globalThis.fetch,
    })
    expect(await api.sendSms('13800138000', 'K1', 'AB12')).toEqual({ ok: true, value: null })
    const init = (fetch.mock.calls[0] as unknown as { [1]: RequestInit })[1]
    expect(new Request('https://harness.test/x', init).headers.get('lang')).toBeNull()
    expect(warn).toHaveBeenCalledOnce()
    expect(await api.sendSms('13800138000', 'K1', 'AB12')).toEqual({ ok: true, value: null })
    expect(warn).toHaveBeenCalledOnce()
    warn.mockRestore()
  })
})
