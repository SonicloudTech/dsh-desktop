import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { CredentialProvider, credentialKey } from '@deepseek-ai/dsh-credentials'
import type {
  CredentialInfo, CredentialKey, CredentialRecord, CredentialRef, ResolvedCredential,
} from '@deepseek-ai/dsh-credentials'
import { ActivePhoneLoginService } from '@deepseek-ai/dsh-phone-login'
import type { PhoneLoginInternals } from '@deepseek-ai/dsh-phone-login'
import { PhoneLoginController } from '../src/index.ts'

/** Minimal in-memory credential store for the session record. */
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

/** One scripted Shengyun backend: the happy-path envelopes with overridable entries. */
function controller(overrides: Record<string, unknown> = {}): {
  api: PhoneLoginController
  credentials: MemoryCredentials
  scripts: Record<string, unknown[]>
} {
  const ctx = new Context()
  const credentials = new MemoryCredentials(ctx)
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
    ...overrides,
  }
  const fetch = vi.fn(async (input: string | URL | Request) => {
    const url = String(input)
    const kind = url.includes('getCaptcha') ? 'captcha'
      : url.includes('sms/send') ? 'sms'
      : url.includes('phoneLogin') ? 'login'
      : url.includes('refreshToken') ? 'refresh'
      : url.includes('userinfo') ? 'userinfo'
      : url.includes('logout') ? 'logout' : 'unknown'
    if (kind === 'unknown') throw new Error(`unexpected endpoint ${url}`)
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
    companyId: '1002',
    cooldownMs: 60_000,
    now: () => 1_000_000,
    credentials,
    fetch: fetch as unknown as typeof globalThis.fetch,
    log: () => {},
  }
  new ActivePhoneLoginService(ctx, rules)
  const api = new PhoneLoginController(ctx, {})
  return { api, credentials, scripts }
}

const PHONE = '13800138000'

describe('PhoneLoginController', () => {
  it('reads the empty session state', async () => {
    const { api } = controller()
    expect(await api.state()).toEqual({ session: null, ended: null })
  })

  it.skip('fetches a captcha for the login form', async () => {
    const { api } = controller()
    expect(await api.getCaptcha()).toEqual({
      ok: true,
      captcha: { image: 'data:image/png;base64,A', key: 'K' },
    })
  })

  it('captcha, request, verify, userinfo, and sign out through the namespace methods', async () => {
    const { api, credentials } = controller()
    expect(await api.getCaptcha()).toMatchObject({ ok: true })
    expect(await api.requestCode(PHONE, 'K', 'AB')).toEqual({ ok: true, resendInSeconds: 60 })
    expect(await api.verify(PHONE, '123456')).toEqual({
      ok: true,
      session: { phone: '138****8000', expiresAt: 1_000_000 + 604_800_000 },
    })
    expect(await api.state()).toEqual({
      session: { phone: '138****8000', expiresAt: 1_000_000 + 604_800_000 },
      ended: null,
    })
    expect(await api.userinfo()).toEqual({
      ok: true,
      phone: '138****8000',
      membership: { membershipRequired: false, isMember: true, expireTime: '2026-07-28 16:21:54', trialRemaining: 5 },
    })
    // 会话纯内存：登录不落盘、退出无记录可删
    expect(credentials.records.has(credentialKey('phone-login', 'session'))).toBe(false)
    expect(await api.signOut()).toEqual({ session: null, ended: 'signed-out' })
    expect(credentials.records.has(credentialKey('phone-login', 'session'))).toBe(false)
  })

  it('streams the opening state and one frame per transition', async () => {
    const { api } = controller()
    const abort = new AbortController()
    const iterator = api.watch(abort.signal)[Symbol.asyncIterator]()
    const first = await iterator.next()
    if (first.done) throw new Error('stream ended unexpectedly')
    expect(first.value).toEqual({ type: 'snapshot', session: null, ended: null })
    await api.requestCode(PHONE, 'K', 'AB')
    await api.verify(PHONE, '123456')
    const signedIn = await iterator.next()
    if (signedIn.done) throw new Error('stream ended unexpectedly')
    expect(signedIn.value).toEqual({
      type: 'snapshot',
      session: { phone: '138****8000', expiresAt: 1_000_000 + 604_800_000 },
      ended: null,
    })
    await api.signOut()
    const signedOut = await iterator.next()
    if (signedOut.done) throw new Error('stream ended unexpectedly')
    expect(signedOut.value).toEqual({ type: 'snapshot', session: null, ended: 'signed-out' })
    abort.abort()
    await iterator.return?.()
  })

  it('stops streaming on abort', async () => {
    const { api } = controller()
    const abort = new AbortController()
    const iterator = api.watch(abort.signal)[Symbol.asyncIterator]()
    await iterator.next()
    abort.abort()
    const done = await iterator.next()
    expect(done.done).toBe(true)
  })
})
