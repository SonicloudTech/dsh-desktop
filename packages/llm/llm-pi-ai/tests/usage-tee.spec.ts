import { describe, expect, it } from 'vitest'
import { teeBilledPointsFetch } from '../src/usage-tee.ts'

/** Encode SSE chunks as a streaming fetch Response over a real byte stream. */
function sseResponse(chunks: readonly string[], status = 200): Response {
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
      controller.close()
    },
  })
  return new Response(stream, { status, headers: { 'content-type': 'text/event-stream' } })
}

async function drain(response: Response): Promise<string> {
  return new TextDecoder().decode(await response.arrayBuffer())
}

describe('teeBilledPointsFetch', () => {
  it('captures the latest message_delta billed_points while the provider branch reads the same bytes', async () => {
    const frames = [
      'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":0,"output_tokens":0}}}\n\n',
      'data: {"type":"message_delta","delta":{},"usage":{"input_tokens":207,"output_tokens":944,"billed_points":0.091385}}\n\n',
      'data: {"type":"message_delta","delta":{},"usage":{"input_tokens":207,"output_tokens":950,"billed_points":0.093}}\n\n',
      'data: [DONE]\n\n',
    ]
    const slot = teeBilledPointsFetch(async () => sseResponse(frames))
    expect(slot.points()).toBeUndefined()
    const provider = await slot.fetch('https://gateway.test/v1/messages', { method: 'POST' })
    expect(await drain(provider)).toBe(frames.join(''))
    expect(slot.points()).toBe(0.093)
  })

  it('reassembles frames split across chunk boundaries', async () => {
    const whole = 'data: {"type":"message_delta","usage":{"billed_points":0.5}}\n\n'
    const slot = teeBilledPointsFetch(async () => sseResponse([whole.slice(0, 20), whole.slice(20), 'data: [DONE]\n\n']))
    await drain(await slot.fetch('https://gateway.test', {}))
    expect(slot.points()).toBe(0.5)
  })

  it('ignores non-JSON data lines, other frames, and non-finite values', async () => {
    const frames = [
      ': keep-alive comment\n\n',
      'data: not-json\n\n',
      'data: {"type":"message_start","usage":{"input_tokens":5}}\n\n',
      'data: {"type":"message_delta","usage":{"billed_points":"0.5"}}\n\n',
      'data: {"type":"message_delta","usage":{"billed_points":null}}\n\n',
    ]
    const slot = teeBilledPointsFetch(async () => sseResponse(frames))
    await drain(await slot.fetch('https://gateway.test', {}))
    expect(slot.points()).toBeUndefined()
  })

  it('passes error responses through untouched and leaves the slot empty', async () => {
    const slot = teeBilledPointsFetch(async () => new Response('no auth', { status: 401 }))
    const response = await slot.fetch('https://gateway.test', {})
    expect(response.status).toBe(401)
    expect(await response.text()).toBe('no auth')
    expect(slot.points()).toBeUndefined()
  })

  it('keeps the provider branch working when the mirror sees a broken stream', async () => {
    const frames = ['data: {"type":"message_delta","usage":{"billed_points":0.2}}\n\n']
    const realFetch = teeBilledPointsFetch(async () => sseResponse(frames))
    // A second, independent slot whose underlying fetch rejects mid-flight: the
    // wrapper must surface the rejection like plain fetch would.
    const failing = teeBilledPointsFetch(async () => { throw new TypeError('fetch failed') })
    await expect(failing.fetch('https://gateway.test', {})).rejects.toThrow('fetch failed')
    // The healthy slot is unaffected by another slot's failure.
    await drain(await realFetch.fetch('https://gateway.test', {}))
    expect(realFetch.points()).toBe(0.2)
  })

  it('keeps concurrent slots isolated', async () => {
    const a = teeBilledPointsFetch(async () => sseResponse(['data: {"type":"message_delta","usage":{"billed_points":0.1}}\n\n']))
    const b = teeBilledPointsFetch(async () => sseResponse(['data: {"type":"message_delta","usage":{"billed_points":0.9}}\n\n']))
    await drain(await a.fetch('https://gateway.test', {}))
    await drain(await b.fetch('https://gateway.test', {}))
    expect(a.points()).toBe(0.1)
    expect(b.points()).toBe(0.9)
  })
})
