/**
 * SiniCloud voice-token client: the login session's `open.sign/generate`
 * grant is the only credential path. Tokens cache until five minutes before
 * expiry; expiry and 4010 invalidation both re-fetch through the grant.
 * Voice features require a login session — there is no offline fallback.
 * @module voice-input-umouse/sinicloud/token
 */

/** One granted access token with its expiry. */
export interface SiniCloudToken {
  /** The `X-SC-Authorization` bearer value. */
  token: string
  /** Absolute epoch milliseconds when the token expires. */
  expiresAtMs: number
}

/** One remote voice-token grant from `open.sign/generate`. */
export interface SiniCloudAsrTokenGrant {
  /** The `X-SC-Authorization` bearer value. */
  readonly token: string
  /** Absolute epoch milliseconds when the grant expires. */
  readonly expiresAtMs: number
}

/** Clock and remote-grant seams for tests and service wiring. */
export interface TokenClientInternals {
  /** Millisecond clock; defaults to `Date.now`. */
  now?: () => number
  /** Open-platform voice-token seam backed by `phoneLogin.getAsrToken()`. */
  asrTokenProvider: () => Promise<SiniCloudAsrTokenGrant | undefined>
}

/** Refresh this long before expiry so a session never starts on a dying token. */
const EXPIRY_MARGIN_MS = 5 * 60 * 1000

/** Token client with expiry-aware caching and in-flight deduplication. */
export class SiniCloudTokenClient {
  private cached: SiniCloudToken | undefined
  private inflight: Promise<SiniCloudToken> | undefined
  private readonly now: () => number
  private readonly asrTokenProvider: TokenClientInternals['asrTokenProvider']

  /**
   * @param internals - clock and the open-sign grant seam.
   */
  constructor(internals: TokenClientInternals) {
    this.now = internals.now ?? Date.now
    this.asrTokenProvider = internals.asrTokenProvider
  }

  /**
   * A token valid for at least the expiry margin. Concurrent callers share one
   * request; a failure clears the in-flight entry so the next call retries.
   * @returns the granted token.
   */
  fetchToken(): Promise<SiniCloudToken> {
    if (this.cached !== undefined && this.cached.expiresAtMs - this.now() > EXPIRY_MARGIN_MS) {
      return Promise.resolve(this.cached)
    }
    this.inflight ??= this.requestToken()
      .then((token) => {
        this.cached = token
        return token
      })
      .finally(() => { this.inflight = undefined })
    return this.inflight
  }

  /** Drop any cached token; the next {@link fetchToken} re-requests. */
  invalidate(): void {
    this.cached = undefined
  }

  private async requestToken(): Promise<SiniCloudToken> {
    const granted = await this.asrTokenProvider().catch(() => undefined)
    if (granted !== undefined && granted.token !== '') {
      return { token: granted.token, expiresAtMs: granted.expiresAtMs }
    }
    throw new Error('未登录，语音功能不可用')
  }
}
