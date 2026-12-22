import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_TRANSLATE_URL, SiniCloudTranslateClient } from '../src/sinicloud/translate.ts'

const activeSelection = () => ({ enabled: true, signedIn: true })

function tokenClientFixture(token = 'tok') {
  const invalidate = vi.fn()
  const client = {
    fetchToken: vi.fn(async () => ({ token, expiresAtMs: Number.MAX_SAFE_INTEGER })),
    invalidate,
  }
  return { client, invalidate }
}

function jsonResponse(body: object, status = 200): Response {
  return Response.json(body, { status })
}

describe('SiniCloudTranslateClient', () => {
  it.each(['enabled', 'signedIn'] as const)('requires %s before requesting a token', async (field) => {
    const { client } = tokenClientFixture()
    const fetchFn = vi.fn<typeof fetch>()
    const translate = new SiniCloudTranslateClient({
      tokenClient: client, userId: 'u', fetchFn, selectionState: () => ({ ...activeSelection(), [field]: false }),
    })
    await expect(translate.translate({ text: 'hello', from: 'auto', to: 'zh' })).rejects.toThrow('划词翻译')
    expect(client.fetchToken).not.toHaveBeenCalled()
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it.each(['enabled', 'signedIn'] as const)('rechecks %s after waiting for the token', async (field) => {
    const state = activeSelection()
    const { client } = tokenClientFixture()
    const fetchFn = vi.fn<typeof fetch>()
    const translate = new SiniCloudTranslateClient({ tokenClient: client, userId: 'u', fetchFn, selectionState: () => state })
    const result = translate.translate({ text: 'hello', from: 'auto', to: 'zh' })
    state[field] = false
    await expect(result).rejects.toThrow('划词翻译')
    expect(client.fetchToken).toHaveBeenCalledOnce()
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('skips the auth retry after logout', async () => {
    const state = activeSelection()
    const { client } = tokenClientFixture()
    const fetchFn = vi.fn<typeof fetch>(async () => {
      state.signedIn = false
      return jsonResponse({ code: 1004 })
    })
    const translate = new SiniCloudTranslateClient({ tokenClient: client, userId: 'u', fetchFn, selectionState: () => state })
    await expect(translate.translate({ text: 'hello', from: 'auto', to: 'zh' })).rejects.toThrow('未登录')
    expect(client.invalidate).not.toHaveBeenCalled()
    expect(client.fetchToken).toHaveBeenCalledOnce()
    expect(fetchFn).toHaveBeenCalledOnce()
  })

  it('returns resultText for a code-0 response', async () => {
    const { client } = tokenClientFixture()
    const fetchFn = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(jsonResponse({ code: 0, msg: 'ok', data: { resultText: 'hello' } }))
    const translate = new SiniCloudTranslateClient({ selectionState: activeSelection, tokenClient: client, userId: 'sn1', fetchFn })
    await expect(translate.translate({ text: '你好', from: 'zh', to: 'en' })).resolves.toBe('hello')
    const first = fetchFn.mock.calls[0]
    expect(first).toBeDefined()
    const input = first?.[0]
    const init = first?.[1]
    expect(input).toBe(DEFAULT_TRANSLATE_URL)
    expect(init?.headers).toMatchObject({ 'X-SC-Authorization': 'tok', 'X-SC-User-Id': 'sn1' })
    expect(JSON.parse(String(init?.body))).toEqual({ text: '你好', from: 'zh', to: 'en' })
  })

  it('uses the endpoint override when provided', async () => {
    const { client } = tokenClientFixture()
    const fetchFn = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(jsonResponse({ code: 0, data: { resultText: 'x' } }))
    const translate = new SiniCloudTranslateClient({ selectionState: activeSelection, tokenClient: client, userId: 'u', url: 'https://unit.test/t', fetchFn })
    await translate.translate({ text: 'a', from: 'auto', to: 'zh' })
    expect(fetchFn.mock.calls[0]?.[0]).toBe('https://unit.test/t')
  })

  it('rejects with the provider message on a business code', async () => {
    const { client } = tokenClientFixture()
    const fetchFn = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(jsonResponse({ code: 3004, msg: '原语言和目标语言相同', data: [] }))
    const translate = new SiniCloudTranslateClient({ selectionState: activeSelection, tokenClient: client, userId: 'u', fetchFn })
    await expect(translate.translate({ text: 'a', from: 'zh', to: 'zh' })).rejects.toThrow('原语言和目标语言相同')
  })

  it('falls back to a code-bearing message when msg is empty', async () => {
    const { client } = tokenClientFixture()
    const fetchFn = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(jsonResponse({ code: 1001, msg: '', data: [] }))
    const translate = new SiniCloudTranslateClient({ selectionState: activeSelection, tokenClient: client, userId: 'u', fetchFn })
    await expect(translate.translate({ text: 'a', from: 'xx', to: 'en' })).rejects.toThrow('翻译服务错误 1001')
  })

  it('invalidates the token and retries once on code 1004', async () => {
    const { client, invalidate } = tokenClientFixture('stale')
    const fetchFn = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(jsonResponse({ code: 1004, msg: '认证错误', data: [] }))
      .mockResolvedValueOnce(jsonResponse({ code: 0, data: { resultText: 'ok' } }))
    const translate = new SiniCloudTranslateClient({ selectionState: activeSelection, tokenClient: client, userId: 'u', fetchFn })
    await expect(translate.translate({ text: 'a', from: 'auto', to: 'en' })).resolves.toBe('ok')
    expect(invalidate).toHaveBeenCalledTimes(1)
    expect(fetchFn).toHaveBeenCalledTimes(2)
  })

  it('rejects when a second 1004 arrives', async () => {
    const { client, invalidate } = tokenClientFixture()
    const fetchFn = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>()
      .mockImplementation(async () => jsonResponse({ code: 1004, msg: '认证错误', data: [] }))
    const translate = new SiniCloudTranslateClient({ selectionState: activeSelection, tokenClient: client, userId: 'u', fetchFn })
    await expect(translate.translate({ text: 'a', from: 'zh', to: 'en' })).rejects.toThrow('认证错误')
    expect(invalidate).toHaveBeenCalledTimes(1)
    expect(fetchFn).toHaveBeenCalledTimes(2)
  })

  it('rejects a code-0 response whose data lacks resultText', async () => {
    const { client } = tokenClientFixture()
    const cases = [{ code: 0, data: [] }, { code: 0, data: { resultText: '' } }, { code: 0, data: null }]
    for (const body of cases) {
      const fetchFn = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>()
        .mockResolvedValueOnce(jsonResponse(body))
      const translate = new SiniCloudTranslateClient({ selectionState: activeSelection, tokenClient: client, userId: 'u', fetchFn })
      await expect(translate.translate({ text: 'a', from: 'zh', to: 'en' })).rejects.toThrow('resultText')
    }
  })

  it('propagates network failures', async () => {
    const { client } = tokenClientFixture()
    const fetchFn = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>()
      .mockRejectedValueOnce(new Error('network down'))
    const translate = new SiniCloudTranslateClient({ selectionState: activeSelection, tokenClient: client, userId: 'u', fetchFn })
    await expect(translate.translate({ text: 'a', from: 'zh', to: 'en' })).rejects.toThrow('network down')
    expect(fetchFn).toHaveBeenCalledTimes(1)
  })

  it('aborts and rejects when the timeout budget elapses', async () => {
    const { client } = tokenClientFixture()
    const fetchFn = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>()
      .mockImplementationOnce((_input, init) => new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
      }))
    const translate = new SiniCloudTranslateClient({ selectionState: activeSelection, tokenClient: client, userId: 'u', fetchFn })
    await expect(translate.translate({ text: 'a', from: 'zh', to: 'en', timeoutMs: 20 })).rejects.toThrow('aborted')
  })

  it('scales the default abort budget with the text length', async () => {
    vi.useFakeTimers()
    try {
      const { client } = tokenClientFixture()
      const fetchFn = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>()
        .mockImplementationOnce((_input, init) => new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
        }))
      const translate = new SiniCloudTranslateClient({ selectionState: activeSelection, tokenClient: client, userId: 'u', fetchFn })
      let rejected: string | undefined
      const caught = translate.translate({ text: 'x'.repeat(100), from: 'zh', to: 'en' })
        .catch((error) => { rejected = (error as Error).message })
      // A flat 5s budget would abort here; the 100-char text adds 1s.
      await vi.advanceTimersByTimeAsync(5000)
      expect(rejected).toBeUndefined()
      await vi.advanceTimersByTimeAsync(1000)
      await caught
      expect(rejected).toBe('aborted')
    } finally {
      vi.useRealTimers()
    }
  })

  it('rejects a response whose code is missing', async () => {
    const { client } = tokenClientFixture()
    const fetchFn = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(jsonResponse({ msg: '网关异常', data: { resultText: 'x' } }))
    const translate = new SiniCloudTranslateClient({ selectionState: activeSelection, tokenClient: client, userId: 'u', fetchFn })
    await expect(translate.translate({ text: 'a', from: 'zh', to: 'en' })).rejects.toThrow('网关异常')
  })
})
