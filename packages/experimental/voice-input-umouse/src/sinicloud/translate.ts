/**
 * SiniCloud text-translate client: POST `/v1/translate/text` with the same
 * `X-SC-Authorization` grant the streaming recognizer uses. Business errors
 * arrive as HTTP 200 with a nonzero `code`; `1004` (authentication) drops the
 * cached token and retries once through a fresh grant — every other code,
 * network failure, and timeout rejects with the provider's message.
 * @module voice-input-umouse/sinicloud/translate
 */

import type { SiniCloudTokenClient } from './token.ts'

/** Default translate endpoint; deployment override goes through the constructor. */
export const DEFAULT_TRANSLATE_URL = 'https://openapi.sinicloud.com/v1/translate/text'

/** One translate request. */
export interface TextTranslateOptions {
  /** Source text; already length-capped by the caller. */
  text: string
  /** Source language code, `auto` lets the provider detect. */
  from: string
  /** Target language code. */
  to: string
  /** Abort budget; defaults to 5s plus 10ms per text character — the provider
   * needs ~5s for a 1000-character text, so the flat 5s aborted on exactly
   * the longest text the cap allows. */
  timeoutMs?: number
}

/** Seams the client reads; production supplies the global fetch. */
export interface TextTranslateDeps {
  /** Token grant source shared with the recognizer. */
  tokenClient: SiniCloudTokenClient
  /** Stable per-customer user id (device SN by default). */
  userId: string
  /** Endpoint override; defaults to {@link DEFAULT_TRANSLATE_URL}. */
  url?: string
  /** Fetch seam; production passes the global. */
  fetchFn: typeof fetch
}

/**
 * Translate one text through the provider. One `1004` triggers exactly one
 * token refresh + retry; a second `1004` rejects.
 */
export class SiniCloudTranslateClient {
  private readonly deps: TextTranslateDeps

  /**
   * @param deps - token client, user id, and optional seams.
   */
  constructor(deps: TextTranslateDeps) {
    this.deps = deps
  }

  /**
   * Run one translation.
   * @param options - text, direction, and timeout budget.
   * @returns the translated text.
   * @throws the provider's `msg` on a nonzero code, or the network/timeout error.
   */
  async translate(options: TextTranslateOptions): Promise<string> {
    try {
      return await this.attempt(options)
    } catch (error) {
      if (error instanceof TranslateAuthError) {
        this.deps.tokenClient.invalidate()
        return this.attempt(options)
      }
      throw error
    }
  }

  private async attempt(options: TextTranslateOptions): Promise<string> {
    const token = await this.deps.tokenClient.fetchToken()
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? (5000 + options.text.length * 10))
    try {
      const response = await this.deps.fetchFn(this.deps.url ?? DEFAULT_TRANSLATE_URL, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'X-SC-Authorization': token.token,
          'X-SC-User-Id': this.deps.userId,
        },
        body: JSON.stringify({ text: options.text, from: options.from, to: options.to }),
        signal: controller.signal,
      })
      const payload = await response.json() as { code?: unknown; msg?: unknown; data?: unknown }
      const code = typeof payload.code === 'number' ? payload.code : undefined
      if (code !== 0) {
        const message = typeof payload.msg === 'string' && payload.msg !== '' ? payload.msg : `翻译服务错误 ${String(payload.code)}`
        if (code === 1004) throw new TranslateAuthError(message)
        throw new Error(message)
      }
      const data = payload.data
      if (typeof data !== 'object' || data === null || Array.isArray(data) || typeof (data as { resultText?: unknown }).resultText !== 'string' || (data as { resultText: string }).resultText === '') {
        throw new Error('翻译服务响应缺少 resultText')
      }
      return (data as { resultText: string }).resultText
    } finally {
      clearTimeout(timer)
    }
  }
}

/** Internal marker for `1004` — triggers the token refresh + single retry. */
class TranslateAuthError extends Error {}
