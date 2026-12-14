import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import {
  ActivePhoneLoginService, PhoneLoginService, apply, shengyunLangOf,
  type Config, type PhoneLoginInternals,
} from '../src/index.ts'
import { maskPhone } from '../src/types.ts'
import { CredentialProvider, credentialKey } from '@deepseek-ai/dsh-credentials'
import type {
  CredentialInfo, CredentialKey, CredentialRecord, CredentialRef, ResolvedCredential,
} from '@deepseek-ai/dsh-credentials'

/** In-memory credential store. */
class MemoryCredentials extends CredentialProvider {
  readonly records = new Map<CredentialKey, CredentialRecord>()

  async resolve(_ref: CredentialRef): Promise<ResolvedCredential | undefined> { return undefined }
  async describe(_ref: CredentialRef): Promise<CredentialInfo> { return { configured: false, writable: true } }
  async set(_ref: CredentialRef, _value: string): Promise<void> {}
  async unset(_ref: CredentialRef): Promise<void> {}
  async readRecord(key: CredentialKey): Promise<CredentialRecord | undefined> { return this.records.get(key) }
  async describeRecord(key: CredentialKey): Promise<{ configured: boolean; writable: boolean }> {
    return { configured: this.records.has(key), writable: true }
  }
  async listRecords(): Promise<readonly { key: CredentialKey; kind: CredentialRecord['kind'] }[]> {
    return [...this.records.entries()].map(([key, record]) => ({ key, kind: record.kind }))
  }
  async modifyRecord(
    key: CredentialKey,
    mutate: (current: CredentialRecord | undefined) => Promise<CredentialRecord | undefined>,
  ): Promise<CredentialRecord | undefined> {
    const next = await mutate(this.records.get(key))
    if (next !== undefined) this.records.set(key, next)
    return next
  }
  async deleteRecord(key: CredentialKey): Promise<void> { this.records.delete(key) }
}


function harness(stored?: CredentialRecord) {
  const credentials = new MemoryCredentials(new Context())
  const clock = { value: 1_000_000 }
  const calls: Record<string, unknown[]> = {
    captcha: [], sms: [], login: [], refresh: [], logout: [],
    userinfo: [], snmodels: [], opensign: [], upload: [],
  }
  const scripts: Record<string, unknown[]> = {
    captcha: [[new Uint8Array([0x89, 0x50]), { 'content-type': 'image/png', key: 'K' }]],
    sms: [{ code: 1, data: null, msg: '成功', time: 1 }],
    login: [{ code: 1, data: { token: 'mouse_TEST', expire: 604_800 }, msg: '成功', time: 1 }],
    refresh: [{ code: 1, data: { token: 'mouse_TEST', expire: 1_792_460_261 }, error_code: 0, error_msg: '', msg: 'success', time: 1 }],
    logout: [{ code: 1, data: [], msg: '成功', time: 1 }],
    userinfo: [{ code: 1, msg: '成功', time: 1, data: {
      user: { phone: '13800138000' },
      membership: { membership_required: false, is_member: true, expire_time: '2026-07-28 16:21:54', trial_total: 5, trial_used: 0, trial_remaining: 5 },
    } }],
    opensign: [{ code: 0, msg: 'token获取成功', time: 1, data: { token: 'asr-tok-1', expire_time: 1_793_014_032 } }],
    upload: [{ code: 1, msg: 'success', time: 1, data: {
      count: 1,
      list: [{ url: 'https://cos.test/chat-attachment/a.png', key: 'chat-attachment/a.png', filename: 'a.png', size: 3, contentType: 'image/png' }],
    } }],
    snmodels: [{ code: 1, msg: 'success', time: 1, data: {
      sn: 'SN1',
      url: 'https://harness.test/api',
      companies: [{ company_id: 1015, company_title: '声云' }],
      company_id: 1015,
      company_title: '声云',
      models: [
        { id: 3, name: '豆包', model: 'doubao-seed', baseUrl: 'https://ark/x', apiKey: 'Bearer ark', status: 1, weigh: 1 },
        { id: 4, name: '', model: 'glm-5.2', status: 1, weigh: 9, reasoning: 1, reasoningEfforts: ['off', 'low', 'medium', 'high'] },
        { id: 5, name: '停用', model: 'disabled-model', status: 0, weigh: 99 },
        { id: 6, name: '豆包镜像', model: 'doubao-seed', status: 1, weigh: 0 },
      ],
      invalid_sns: [],
    } }],
  }
  const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    const kind = url.includes('getCaptcha') ? 'captcha'
      : url.includes('sms/send') ? 'sms'
        : url.includes('phoneLogin') ? 'login'
          : url.includes('refreshToken') ? 'refresh'
            : url.includes('userinfo') ? 'userinfo'
              : url.includes('open.sign') ? 'opensign'
                : url.includes('company.sn/models') ? 'snmodels'
                  : url.includes('common.file/upload') ? 'upload'
                    : url.includes('logout') ? 'logout' : 'unknown'
    if (kind === 'unknown') throw new Error(`unexpected endpoint ${url}`)
    calls[kind]!.push({ url, init })
    const queued = scripts[kind]!
    const entry = (queued.length > 1 ? queued.shift() : queued[0])!
    if (entry instanceof Error) throw entry
    if (Array.isArray(entry) && entry.length === 2) {
      const [data, headers] = entry as [Uint8Array, Record<string, string>]
      return new Response(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer, { status: 200, headers })
    }
    return new Response(JSON.stringify(entry), { status: 200, headers: { 'content-type': 'application/json' } })
  })
  const rules: PhoneLoginInternals = {
    baseURL: 'https://harness.test',
    companyId: '1015',
    cooldownMs: 60_000,
    now: () => clock.value,
    credentials,
    fetch: fetch as unknown as typeof globalThis.fetch,
    log: () => {},
  }
  let opened: Promise<unknown> | undefined
  if (stored !== undefined && stored.kind !== 'grant') credentials.records.set(credentialSessionKey(), stored)
  const h = {
    service: new ActivePhoneLoginService(new Context(), rules),
    credentials, clock, calls, scripts, fetch,
    queue(kind: keyof typeof scripts, ...next: unknown[]): void { scripts[kind]!.unshift(...next) },
    get opened(): Promise<unknown> { if (opened === undefined) throw new Error('harness opened without a seeded grant') ; return opened },
  }
  // Sessions are memory-only: a grant payload replays as the login envelope
  // that would have produced it, so pre-seeded tests exercise live sessions;
  // anything but a well-formed grant still lands in the store for the
  // discarded-record paths.
  if (stored !== undefined) {
    const payload = (stored as { payload?: { token?: unknown; phone?: unknown; expiresAt?: unknown } }).payload
    if (stored.kind === 'grant' && typeof payload?.token === 'string' && payload.token !== ''
      && typeof payload.phone === 'string' && typeof payload.expiresAt === 'number') {
      const expireSeconds = Math.max(0, Math.round((payload.expiresAt - clock.value) / 1000))
      scripts.login!.unshift({ code: 1, data: { token: payload.token, expire: expireSeconds }, msg: '成功', time: 1 })
      opened = h.service.verify(payload.phone, '123456')
    }
  }
  return h
}

function credentialSessionKey(): CredentialKey {
  return credentialKey('phone-login', 'session')
}

const PHONE = '13800138000'
const TOKEN = 'mouse_TEST'

function grantRecord(payload: unknown): CredentialRecord {
  return { kind: 'grant', payload }
}

describe('ActivePhoneLoginService', () => {
  it('rejects the abstract service constructor', () => {
    expect(() => { Reflect.construct(PhoneLoginService, [new Context()]) }).toThrow('owns the ctx.phoneLogin implementation')
  })

  it.skip('fetches a captcha for the login form', async () => {
    const h = harness()
    await h.opened
    const captcha = await h.service.getCaptcha()
    expect(captcha.ok).toBe(true)
    if (captcha.ok) {
      expect(captcha.captcha.key).toBe('K')
      expect(captcha.captcha.image).toContain('data:image/png;base64,')
    }

  })

  it('reports network when the captcha has no key header', async () => {
    const h = harness()
    h.queue('captcha', [new Uint8Array([0x89]), { 'content-type': 'image/png' }])
    const result = await h.service.getCaptcha()
    expect(result).toEqual({ ok: false, reason: 'network' })
  })

  it('sends the SMS with the captcha key and honors the cooldown', async () => {
    const h = harness()
    expect(await h.service.requestCode(PHONE, 'K', 'AB')).toEqual({ ok: true, resendInSeconds: 60 })
    h.clock.value += 30_000
    expect(await h.service.requestCode(PHONE, 'K', 'AB')).toEqual({ ok: false, reason: 'cooldown', retryAfterSeconds: 30 })
    h.clock.value += 31_000
    expect((await h.service.requestCode(PHONE, 'K', 'AB')).ok).toBe(true)
    h.clock.value += 61_000
    h.queue('sms', { code: 0, msg: '图形验证码错误', time: 1, data: null })
    expect(await h.service.requestCode(PHONE, 'K2', 'XX')).toEqual({
      ok: false, reason: 'invalid-captcha', retryAfterSeconds: 0, message: '图形验证码错误',
    })
    expect(await h.service.requestCode('123', 'K', 'A')).toEqual({ ok: false, reason: 'invalid-phone', retryAfterSeconds: 0 })
    expect(await h.service.requestCode(PHONE, '', 'A')).toEqual({ ok: false, reason: 'invalid-captcha', retryAfterSeconds: 0 })
  })

  it('opens a token session and keeps the store empty', async () => {
    const h = harness()
    await h.service.requestCode(PHONE, 'K', 'AB')
    const result = await h.service.verify(PHONE, '123456')
    expect(result).toEqual({ ok: true, session: { phone: '138****8000', expiresAt: 1_000_000 + 604_800_000 } })
    expect(h.credentials.records.get(credentialSessionKey())).toBeUndefined()
    // The cooldown clears on login.
    expect((await h.service.requestCode(PHONE, 'K', 'AB')).ok).toBe(true)
  })

  it('maps a wrong SMS code to code-mismatch with the server copy', async () => {
    const h = harness()
    h.queue('login', { code: 0, msg: '短信验证码错误', time: 1, data: null })
    expect(await h.service.verify(PHONE, '000000')).toEqual({
      ok: false, reason: 'code-mismatch', message: '短信验证码错误',
    })
  })

  it('reads userinfo through the live token', async () => {
    const h = harness(grantRecord({ token: TOKEN, phone: PHONE, expiresAt: 1_000_000 + 604_800_000 }))
    await h.opened
    expect(await h.service.getUserinfo()).toEqual({
      ok: true,
      phone: '138****8000',
      membership: { membershipRequired: false, isMember: true, expireTime: '2026-07-28 16:21:54', trialRemaining: 5 },
    })
    const empty = harness()
    expect(await empty.service.getUserinfo()).toEqual({ ok: false, reason: 'no-session' })
  })

  it('attempts a grace renewal after userinfo rejects the token', async () => {
    const h = harness(grantRecord({ token: TOKEN, phone: PHONE, expiresAt: 1_000_000 + 604_800_000 }))
    await h.opened
    h.queue('userinfo', { code: 4001, msg: 'token 失效', time: 1, data: null })
    h.queue('refresh', { code: 1, data: { token: 'mouse_R3', expire: 1_792_500_000 }, error_code: 0, error_msg: '', msg: 'success', time: 1 })
    expect(await h.service.getUserinfo()).toEqual({ ok: false, reason: 'expired' })
    await vi.waitFor(() => {
      expect(h.service.getState()).toEqual({ session: { phone: '138****8000', expiresAt: 1_792_500_000_000 }, ended: null })
    })
  })

  it('ends the session when the post-4001 renewal is terminal', async () => {
    const h = harness(grantRecord({ token: TOKEN, phone: PHONE, expiresAt: 1_000_000 + 604_800_000 }))
    await h.opened
    h.queue('userinfo', { code: 4001, msg: 'token 失效', time: 1, data: null })
    h.queue('refresh', { code: 1, data: null, error_code: 1008, error_msg: '超宽限期', msg: 'success', time: 1 })
    expect(await h.service.getUserinfo()).toEqual({ ok: false, reason: 'expired' })
    await vi.waitFor(() => {
      expect(h.service.getState()).toEqual({ session: null, ended: 'expired' })
    })
    expect(h.credentials.records.has(credentialSessionKey())).toBe(false)
  })

  it('ends as expired when a polled renewal is rejected by error_code', async () => {
    const h = harness(grantRecord({ token: TOKEN, phone: PHONE, expiresAt: 1_000_000 + 604_800_000 }))
    h.queue('refresh', { code: 1, data: null, error_code: 1004, error_msg: '账号已禁用', msg: 'success', time: 1 })
    await h.opened
    h.clock.value = 1_000_000 + 604_800_001
    h.service.getState()
    await vi.waitFor(() => { expect(h.service.getState()).toEqual({ session: null, ended: 'expired' }) })
  })

  it('keeps the token when the renewal fails with the transient error_code 1000', async () => {
    const h = harness(grantRecord({ token: TOKEN, phone: PHONE, expiresAt: 1_000_000 + 604_800_000 }))
    h.queue('refresh', { code: 1, data: null, error_code: 1000, error_msg: '服务器错误', msg: 'success', time: 1 })
    await h.opened
    h.clock.value = 1_000_000 + 604_800_001
    expect(h.service.getState()).toEqual({ session: null, ended: null })
    await vi.waitFor(() => { expect((h.calls.refresh ?? []).length).toBeGreaterThanOrEqual(1) })
    expect(h.service.getState()).toEqual({ session: null, ended: null })
    await expect(h.service.accessToken()).resolves.toBe(TOKEN)
  })

  it('keeps the token when the renewal only fails on the network', async () => {
    const h = harness(grantRecord({ token: TOKEN, phone: PHONE, expiresAt: 1_000_000 + 604_800_000 }))
    h.queue('refresh', new TypeError('offline'))
    await h.opened
    expect(h.service.getState().session).toEqual({ phone: '138****8000', expiresAt: 1_000_000 + 604_800_000 })
  })

  it('recovers a locally expired session while the refresh grace window holds', async () => {
    const h = harness(grantRecord({ token: TOKEN, phone: PHONE, expiresAt: 1_000_000 + 604_800_000 }))
    await h.opened
    h.clock.value = 1_000_000 + 604_800_001
    h.service.getState()
    await vi.waitFor(() => { expect(h.service.getState()).toEqual({ session: { phone: '138****8000', expiresAt: 1_792_460_261_000 }, ended: null }) })
  })

  it('ends a locally expired session when the renewal lands beyond the grace window', async () => {
    const h = harness(grantRecord({ token: TOKEN, phone: PHONE, expiresAt: 1_000_000 + 604_800_000 }))
    h.queue('refresh', { code: 1, data: null, error_code: 1008, error_msg: '超宽限期', msg: 'success', time: 1 })
    await h.opened
    h.clock.value = 1_000_000 + 604_800_001
    h.service.getState()
    await vi.waitFor(() => { expect(h.service.getState()).toEqual({ session: null, ended: 'expired' }) })
  })

  it('recovers an expired session through repeated getState polls', async () => {
    const h = harness(grantRecord({ token: TOKEN, phone: PHONE, expiresAt: 1_000_000 + 604_800_000 }))
    h.queue('refresh', new TypeError('offline'))
    await h.opened
    h.clock.value = 1_000_000 + 604_800_001
    h.queue('refresh', { code: 1, data: { token: 'mouse_R2', expire: 1_792_500_000 }, error_code: 0, error_msg: '', msg: 'success', time: 1 })
    h.service.getState()
    await vi.waitFor(() => {
      expect(h.service.getState()).toEqual({ session: { phone: '138****8000', expiresAt: 1_792_500_000_000 }, ended: null })
    })
  })

  it('silently renews while the remaining lifetime drops below half', async () => {
    const expiresAt = 1_792_460_261_000
    const h = harness(grantRecord({ token: TOKEN, phone: PHONE, expiresAt }))
    await h.opened
    h.calls.refresh!.splice(0)
    h.queue('refresh', { code: 1, data: { token: 'mouse_R2', expire: 1_792_500_000 }, error_code: 0, error_msg: '', msg: 'success', time: 1 })
    h.clock.value = expiresAt - 10 * 86_400_000
    h.service.getState()
    await vi.waitFor(() => { expect((h.calls.refresh ?? []).length).toBeGreaterThanOrEqual(1) })
    await vi.waitFor(async () => { expect(await h.service.accessToken()).toBe('mouse_R2') })
  })

  it('reads the SN model catalog through the live token', async () => {
    const h = harness(grantRecord({ token: TOKEN, phone: PHONE, expiresAt: 1_000_000 + 604_800_000 }))
    await h.opened
    expect(await h.service.getSnModels(['SN1'])).toEqual({
      ok: true,
      // weigh-descending, disabled rows dropped, empty names fall back to the id,
      // duplicate wire names keep the highest-weight entry, per-row direct-dial
      // fields ride along, and the outer gateway root surfaces as gatewayUrl.
      models: [
        { id: 'glm-5.2', name: 'glm-5.2', reasoning: 1, reasoningEfforts: ['off', 'low', 'medium', 'high'] },
        { id: 'doubao-seed', name: '豆包', baseUrl: 'https://ark/x', apiKey: 'Bearer ark' },
      ],
      invalidSns: [],
      gatewayUrl: 'https://harness.test/api',
    })
    expect(h.calls.snmodels).toHaveLength(1)
    const init = (h.calls.snmodels![0] as { init?: RequestInit }).init
    expect(init?.headers).toMatchObject({ token: TOKEN, 'content-type': 'application/json' })
    expect(init?.body).toBe(JSON.stringify({ sn: 'SN1' }))
    const empty = harness()
    await empty.service.whenReady()
    expect(await empty.service.getSnModels(['SN1'])).toEqual({ ok: false, reason: 'no-session' })
  })

  it('reports invalid SNs from invalid_sns and every-invalid from error_code 1003', async () => {
    const stored = grantRecord({ token: TOKEN, phone: PHONE, expiresAt: 1_000_000 + 604_800_000 })
    const partial = harness(stored)
    await partial.opened
    partial.queue('snmodels', { code: 1, msg: 'success', time: 1, data: { sn: 'SNX', models: [], invalid_sns: ['SNX'] } })
    // Partial invalid: ok:true carries the invalid list; the caller decides.
    expect(await partial.service.getSnModels(['SNX'])).toEqual({ ok: true, models: [], invalidSns: ['SNX'] })
    const all = harness(stored)
    await all.opened
    all.queue('snmodels', { code: 1, data: null, error_code: 1003, error_msg: 'SN 全部无效', msg: 'success', time: 1 })
    expect(await all.service.getSnModels(['SNX'])).toEqual({ ok: false, reason: 'sn-invalid' })
  })

  it('renews and retries once when the SN catalog rejects the token', async () => {
    const h = harness(grantRecord({ token: TOKEN, phone: PHONE, expiresAt: 1_000_000 + 604_800_000 }))
    await h.opened
    // queue() unshifts, so the retry outcome enqueues first and the 4001 last.
    h.queue('snmodels', { code: 1, msg: 'success', time: 1, data: { sn: 'SN1', models: [{ model: 'glm-5.2', name: 'GLM', status: 1, weigh: 1 }] } })
    h.queue('refresh', { code: 1, data: { token: 'mouse_R3', expire: 1_792_500_000 }, error_code: 0, error_msg: '', msg: 'success', time: 1 })
    h.queue('snmodels', { code: 4001, msg: 'token 失效', time: 1, data: null })
    expect(await h.service.getSnModels(['SN1'])).toEqual({ ok: true, invalidSns: [], models: [{ id: 'glm-5.2', name: 'GLM' }] })
    expect(h.calls.snmodels).toHaveLength(2)
    const retry = (h.calls.snmodels![1] as { init?: RequestInit }).init
    expect(retry?.headers).toMatchObject({ token: 'mouse_R3' })
  })

  it('reports expired when the SN catalog retry cannot recover the token', async () => {
    const h = harness(grantRecord({ token: TOKEN, phone: PHONE, expiresAt: 1_000_000 + 604_800_000 }))
    await h.opened
    h.queue('snmodels', { code: 4001, msg: 'token 失效', time: 1, data: null })
    h.queue('refresh', { code: 1, data: null, error_code: 1008, error_msg: '超宽限期', msg: 'success', time: 1 })
    expect(await h.service.getSnModels(['SN1'])).toEqual({ ok: false, reason: 'expired' })
    expect(h.service.getState()).toEqual({ session: null, ended: 'expired' })
  })

  it('grants the ASR voice token with its absolute deadline', async () => {
    const h = harness(grantRecord({ token: TOKEN, phone: PHONE, expiresAt: 1_000_000 + 604_800_000 }))
    await h.opened
    expect(await h.service.getAsrToken()).toEqual({ token: 'asr-tok-1', expiresAt: 1_793_014_032_000 })
    const init = (h.calls.opensign![0] as { init?: RequestInit }).init
    expect(init?.headers).toMatchObject({ token: TOKEN, 'content-type': 'application/json' })
    expect(init?.body).toBe('{}')
    const empty = harness()
    await empty.service.whenReady()
    expect(await empty.service.getAsrToken()).toBeUndefined()
    expect(empty.calls.opensign).toHaveLength(0)
  })

  it('renews and retries once when the voice-token grant rejects the login token', async () => {
    const h = harness(grantRecord({ token: TOKEN, phone: PHONE, expiresAt: 1_000_000 + 604_800_000 }))
    await h.opened
    // queue() unshifts, so the retry outcome enqueues first and the 4001 last.
    h.queue('opensign', { code: 0, msg: 'token获取成功', time: 1, data: { token: 'asr-tok-2', expire_time: 1_793_014_032 } })
    h.queue('refresh', { code: 1, data: { token: 'mouse_R3', expire: 1_792_500_000 }, error_code: 0, error_msg: '', msg: 'success', time: 1 })
    h.queue('opensign', { code: 4001, msg: 'token 失效', time: 1, data: null })
    expect(await h.service.getAsrToken()).toEqual({ token: 'asr-tok-2', expiresAt: 1_793_014_032_000 })
    const retry = (h.calls.opensign![1] as { init?: RequestInit }).init
    expect(retry?.headers).toMatchObject({ token: 'mouse_R3' })
  })

  it('reads the voice-token grant as absent on a rejected envelope', async () => {
    const h = harness(grantRecord({ token: TOKEN, phone: PHONE, expiresAt: 1_000_000 + 604_800_000 }))
    await h.opened
    h.queue('opensign', { code: 2, msg: '签名服务不可用', time: 1, data: null })
    expect(await h.service.getAsrToken()).toBeUndefined()
  })

  it('exposes the bearer token and the harness origin to host consumers', async () => {
    const h = harness(grantRecord({ token: TOKEN, phone: PHONE, expiresAt: 1_000_000 + 604_800_000 }))
    await h.opened
    expect(await h.service.accessToken()).toBe(TOKEN)
    expect(h.service.harnessOrigin()).toBe('https://harness.test')
    await h.service.signOut()
    expect(await h.service.accessToken()).toBeUndefined()
  })

  it('primes userinfo after a successful login', async () => {
    const h = harness()
    await h.service.requestCode(PHONE, 'K', 'AB')
    await h.service.verify(PHONE, '123456')
    await vi.waitFor(() => { expect(h.calls.userinfo).toHaveLength(1) })
  })

  it('signs out with the server logout and clears the record', async () => {
    const h = harness(grantRecord({ token: TOKEN, phone: PHONE, expiresAt: 1_000_000 + 604_800_000 }))
    await h.opened
    await h.service.signOut()
    expect(h.calls.logout).toHaveLength(1)
    expect(h.credentials.records.has(credentialSessionKey())).toBe(false)
    expect(h.service.getState()).toEqual({ session: null, ended: 'signed-out' })
    const empty = harness()
    await empty.service.signOut()
    expect(empty.service.getState()).toEqual({ session: null, ended: null })
  })

  it('notifies subscribers on load and sign-out', async () => {
    const h = harness(grantRecord({ token: TOKEN, phone: PHONE, expiresAt: 1_000_000 + 604_800_000 }))
    const events: string[] = []
    h.service.subscribe(() => { events.push(h.service.getState().session === null ? 'out' : 'in') })
    await h.opened
    expect(events).toEqual(['in'])
    await h.service.signOut()
    expect(events).toEqual(['in', 'out'])
  })

  it('discards malformed records at load', async () => {
    for (const malformed of [
      { kind: 'api-key', key: 'x' },
      grantRecord('not-an-object'),
      grantRecord({ phone: '12345', expiresAt: 2_000_000, token: 'T' }),
      grantRecord({ phone: PHONE, expiresAt: 'soon', token: 'T' }),
      grantRecord({ phone: PHONE, expiresAt: 2_000_000 }),
    ] as CredentialRecord[]) {
      const { service, credentials } = harness(malformed)
      await service.whenReady()
      expect(service.getState().session).toBeNull()
      expect(credentials.records.has(credentialSessionKey())).toBe(false)
    }
  })

  it('masks every digit but the first three and last four', () => {
    expect(maskPhone(PHONE)).toBe('138****8000')
  })


  describe('apply', () => {
    const valid: Config = {
      baseURL: 'https://harness.test',
      companyId: '1015',
      resendCooldownSeconds: 60,
    }

    it('registers ctx.phoneLogin', async () => {
      const ctx = new Context()
      new MemoryCredentials(ctx)
      apply(ctx, valid)
      expect(ctx.phoneLogin).toBeDefined()
    })
  })
})

describe('shengyunLangOf', () => {
  it('maps the locale preference to the Shengyun language and defaults to Chinese', () => {
    const langWith = (settings?: { describe(): unknown[] }): string => {
      const ctx = new Context()
      if (settings !== undefined) ctx.provide('settings', settings)
      return shengyunLangOf(ctx)
    }
    expect(langWith()).toBe('zh')
    expect(langWith({ describe: () => [] })).toBe('zh')
    expect(langWith({ describe: () => [{ ns: 'locale', value: { preference: 'en' } }] })).toBe('en')
    expect(langWith({ describe: () => [{ ns: 'locale', value: { preference: 'en-US' } }] })).toBe('en')
    expect(langWith({ describe: () => [{ ns: 'locale', value: { preference: 'zh' } }] })).toBe('zh')
    expect(langWith({ describe: () => [{ ns: 'locale', value: {} }] })).toBe('zh')
    expect(langWith({ describe: () => [{ ns: 'other', value: { preference: 'en' } }] })).toBe('zh')
  })
})

describe('ActivePhoneLoginService language seam', () => {
  it('carries the rules lang seam onto the wire', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ code: 1, msg: '成功', data: { token: TOKEN, expire: 2_000_000_000 }, time: 1 }), { status: 200, headers: { 'content-type': 'application/json' } }))
    const service = new ActivePhoneLoginService(new Context(), {
      baseURL: 'https://harness.test', companyId: '1015', lang: () => 'en', cooldownMs: 60_000,
      now: () => 0, credentials: new MemoryCredentials(new Context()), fetch: fetch as unknown as typeof globalThis.fetch, log: () => {},
    })
    expect(await service.verify(PHONE, '123456')).toMatchObject({ ok: true })
    const init = (fetch.mock.calls[0] as unknown as { [1]: RequestInit })[1]
    expect(new Request('https://harness.test/x', init).headers.get('lang')).toBe('en')
  })
})

describe('shengyunLangOf plugin-context access', () => {
  it('reads as Chinese from a plugin fiber without the settings service', async () => {
    const ctx = new Context()
    const seen: string[] = []
    ctx.plugin({ apply: (child) => { seen.push(shengyunLangOf(child)) } })
    await new Promise((resolve) => { setImmediate(resolve) })
    expect(seen).toEqual(['zh'])
    await ctx.fiber.dispose()
  })
})
