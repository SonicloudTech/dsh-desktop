/**
 * billed_points side-channel for streaming provider requests. The Shengyun
 * gateway reports each call's credit charge as `usage.billed_points` inside
 * the terminal `message_delta` SSE frame; pi-ai's Anthropic adapter maps only
 * the four standard token counters and drops the rest. This module wraps the
 * request's fetch, mirrors the response body read-only through
 * `ReadableStream.tee()`, and captures the latest `billed_points` into the
 * caller-owned slot. The mirror never mutates or delays the provider stream
 * and swallows every parsing failure: without a captured value the turn
 * simply reports no credits (the projection's fail-closed default).
 *
 * @module dsh-llm-pi-ai/usage-tee
 */

/** Per-request billed_points capture handed to the stream translation. */
export interface BilledPointsSlot {
  /** Fetch wrapper to pass as the provider request's `fetch` option. */
  readonly fetch: typeof globalThis.fetch
  /**
   * Latest `message_delta` usage.billed_points seen on the mirrored body;
   * undefined until such a frame arrives.
   */
  points(): number | undefined
}

/**
 * Create the per-request slot. One slot per provider request: a slot shared
 * across concurrent requests would cross-assign billing between turns.
 * @param realFetch - underlying fetch, defaulting to the global one (test seam).
 * @returns the slot whose `fetch` feeds the mirror.
 */
export function teeBilledPointsFetch(realFetch: typeof globalThis.fetch = globalThis.fetch): BilledPointsSlot {
  let latest: number | undefined
  /** Parse complete SSE lines, retain the partial tail. */
  const consume = (text: string): string => {
    let start = 0
    for (;;) {
      const newline = text.indexOf('\n', start)
      if (newline === -1) return text.slice(start)
      const data = text.slice(start, newline)
      start = newline + 1
      const payload = data.startsWith('data:') ? data.slice(5).trimStart() : ''
      if (payload === '' || payload === '[DONE]') continue
      try {
        const frame = JSON.parse(payload) as { type?: unknown; usage?: { billed_points?: unknown } }
        if (frame.type === 'message_delta'
          && typeof frame.usage?.billed_points === 'number'
          && Number.isFinite(frame.usage.billed_points)) {
          latest = frame.usage.billed_points
        }
      } catch (_unparseableSseData) {
        // Non-JSON SSE data belongs to the provider; the mirror skips it.
      }
    }
  }
  const pump = async (body: ReadableStream<Uint8Array>): Promise<void> => {
    const reader = body.getReader()
    const decoder = new TextDecoder()
    let carry = ''
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        carry = consume(carry + decoder.decode(value, { stream: true }))
      }
    } catch (_mirrorDetached) {
      // The provider branch owns error reporting; the mirror only loses its vote.
    }
  }
  return {
    fetch: async (input, init) => {
      const response = await realFetch(input, init)
      if (!response.ok || response.body === null) return response
      const [provider, mirror] = response.body.tee()
      void pump(mirror)
      return new Response(provider, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      })
    },
    points: () => latest,
  }
}
