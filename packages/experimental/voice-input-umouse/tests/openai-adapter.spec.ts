import { describe, expect, it, vi } from 'vitest'
import {
  createAssistantMessage, createSystemMessage, createToolResultMessage, createUserMessage,
  LlmError, ToolCallId,
} from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import {
  OpenAiChatAdapter, toWireRequestBody,
} from '../src/openai-adapter'

/** Build one SSE response whose frames arrive in the given read-chunk count. */
function sseResponse(frames: readonly string[], options: { chunkSize?: number } = {}): Response {
  const payload = `${frames.map(frame => `data: ${frame}`).join('\n\n')}\n\n`
  const encoder = new TextEncoder()
  const parts = options.chunkSize !== undefined
    ? payload.match(new RegExp(`.{1,${String(options.chunkSize)}}`, 'gsu')) ?? [payload]
    : [payload]
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const part of parts) controller.enqueue(encoder.encode(part))
      controller.close()
    },
  })
  return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } })
}

function adapterWith(fetchImpl: typeof globalThis.fetch, bearerToken: () => Promise<string | undefined> = async () => 'mouse_TEST'): OpenAiChatAdapter {
  return new OpenAiChatAdapter({
    facts: () => ({ origin: 'https://harness.test', models: [{ id: 'glm-5.2', name: 'GLM' }], bearerToken }),
    fetch: fetchImpl,
  })
}

async function collect(adapter: OpenAiChatAdapter, options: GenerateOptions): Promise<{ chunks: StreamChunk[]; error: unknown }> {
  const chunks: StreamChunk[] = []
  try {
    for await (const chunk of adapter.stream(options)) chunks.push(chunk)
    return { chunks, error: undefined }
  } catch (error) {
    return { chunks, error }
  }
}

function textOptions(): GenerateOptions {
  return {
    provider: 'umouse',
    model: 'glm-5.2',
    messages: [createUserMessage({ content: [{ type: 'text', text: '你好' }], source: { kind: 'user' } })],
  }
}

/** The 2026-10-26 captured stream, condensed: reasoning first, then content,
 * the finish chunk carrying OpenAI usage, `[DONE]`, the harness_usage billing
 * frame, and a second `[DONE]`. */
const CAPTURED_TAIL = [
  '{"id":"1","object":"chat.completion.chunk","model":"glm-5.2-si","choices":[{"index":0,"delta":{"role":"assistant","reasoning_content":"分析"}}]}',
  '{"id":"1","object":"chat.completion.chunk","model":"glm-5.2-si","choices":[{"index":0,"delta":{"role":"assistant","reasoning_content":"。"}}]}',
  '{"id":"1","object":"chat.completion.chunk","model":"glm-5.2-si","choices":[{"index":0,"delta":{"role":"assistant","content":"你好"}}]}',
  '{"id":"1","object":"chat.completion.chunk","model":"glm-5.2-si","choices":[{"index":0,"delta":{"role":"assistant","content":"！"}}]}',
  '{"id":"1","object":"chat.completion.chunk","model":"glm-5.2-si","choices":[{"index":0,"delta":{"role":"assistant","content":""}}]}',
  '{"id":"1","object":"chat.completion.chunk","model":"glm-5.2-si","choices":[{"index":0,"finish_reason":"stop","delta":{"role":"assistant","content":""}}],"usage":{"prompt_tokens":38,"completion_tokens":242,"total_tokens":280,"prompt_tokens_details":{"cached_tokens":0},"completion_tokens_details":{"reasoning_tokens":233}}}',
  '[DONE]',
  '{"balance":6949760,"completion_tokens":242,"model":"glm-5.2","prompt_tokens":38,"total_tokens":280,"type":"harness_usage"}',
  '[DONE]',
]

describe('toWireRequestBody', () => {
  it('maps system text, history, tool traffic, and call options onto the wire', () => {
    const body = toWireRequestBody({
      provider: 'umouse',
      model: 'glm-5.2',
      system: 'be brief',
      temperature: 0.5,
      maxTokens: 128,
      stop: ['END'],
      tools: [{ name: 'get_time', description: 'Current time', parameters: { type: 'object' } }],
      messages: [
        createSystemMessage('persona'),
        createUserMessage({ content: [{ type: 'text', text: '几点了' }], source: { kind: 'user' } }),
        createAssistantMessage({
          content: [{ type: 'tool-call', id: ToolCallId('call_1'), name: 'get_time', arguments: '{"tz":"UTC"}' }],
          source: { provider: 'umouse', model: 'glm-5.2' },
        }),
        createToolResultMessage({ callId: ToolCallId('call_1'), content: [{ type: 'text', text: '12:00' }], isError: false }),
      ],
    })
    expect(body.model).toBe('glm-5.2')
    expect(body.stream).toBe(true)
    expect(body.messages).toEqual([
      { role: 'system', content: 'be brief' },
      { role: 'system', content: 'persona' },
      { role: 'user', content: '几点了' },
      { role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'get_time', arguments: '{"tz":"UTC"}' } }] },
      { role: 'tool', tool_call_id: 'call_1', content: '12:00' },
    ])
    expect(body.tools).toEqual([{ type: 'function', function: { name: 'get_time', description: 'Current time', parameters: { type: 'object' } } }])
    expect(body.tool_choice).toBe('auto')
    expect(body.temperature).toBe(0.5)
    expect(body.max_tokens).toBe(128)
    expect(body.stop).toEqual(['END'])
  })

  it('omits the tools fields when the request declares none', () => {
    const body = toWireRequestBody(textOptions())
    expect(body.tools).toBeUndefined()
    expect(body.tool_choice).toBeUndefined()
  })
})

describe('OpenAiChatAdapter.stream', () => {
  it('replays the captured tail: reasoning then content, usage, finish — reading past the first [DONE]', async () => {
    const fetchMock = vi.fn(async (_input: string | URL | Request, _init?: RequestInit) => sseResponse(CAPTURED_TAIL))
    const { chunks, error } = await collect(adapterWith(fetchMock), textOptions())
    expect(error).toBeUndefined()
    expect(chunks).toEqual([
      { type: 'block-start', index: 0, blockType: 'reasoning' },
      { type: 'reasoning-delta', index: 0, text: '分析' },
      { type: 'reasoning-delta', index: 0, text: '。' },
      { type: 'block-end', index: 0, block: { type: 'reasoning', text: '分析。' } },
      { type: 'block-start', index: 1, blockType: 'text' },
      { type: 'text-delta', index: 1, text: '你好' },
      { type: 'text-delta', index: 1, text: '！' },
      { type: 'block-end', index: 1, block: { type: 'text', text: '你好！' } },
      { type: 'usage', usage: { inputTokens: 38, outputTokens: 242, totalTokens: 280, reasoningTokens: 233 } },
      { type: 'finish', reason: { kind: 'stop' } },
    ])
    const init = (fetchMock.mock.calls[0]?.[1] ?? {})
    expect(init.headers).toMatchObject({
      token: 'mouse_TEST',
      'user-agent': expect.stringMatching(/deepseek-harness\//u),
    })
    expect(init.headers).not.toHaveProperty('authorization')
    expect(JSON.parse(String(init.body))).toMatchObject({ model: 'glm-5.2', stream: true })
  })

  it('parses identically when frames split across arbitrary read chunks', async () => {
    const fetchMock = vi.fn(async () => sseResponse(CAPTURED_TAIL, { chunkSize: 7 }))
    const { chunks, error } = await collect(adapterWith(fetchMock), textOptions())
    expect(error).toBeUndefined()
    expect(chunks.filter(chunk => chunk.type === 'text-delta')).toEqual([
      { type: 'text-delta', index: 1, text: '你好' },
      { type: 'text-delta', index: 1, text: '！' },
    ])
    expect(chunks.at(-1)).toEqual({ type: 'finish', reason: { kind: 'stop' } })
  })

  it('prefers the final chunk usage over the trailing billing frame', async () => {
    const frames = [
      '{"choices":[{"index":0,"delta":{"content":"ok"}}]}',
      '{"choices":[{"index":0,"finish_reason":"stop","delta":{}}],"usage":{"prompt_tokens":10,"completion_tokens":5,"total_tokens":15}}',
      '[DONE]',
      '{"balance":1,"completion_tokens":999,"prompt_tokens":999,"total_tokens":999,"type":"harness_usage"}',
      '[DONE]',
    ]
    const { chunks } = await collect(adapterWith(vi.fn(async () => sseResponse(frames))), textOptions())
    expect(chunks.find(chunk => chunk.type === 'usage')).toEqual({
      type: 'usage', usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
    })
  })

  it('falls back to the billing frame when the final chunk carries no usage', async () => {
    const frames = [
      '{"choices":[{"index":0,"delta":{"content":"ok"}}]}',
      '{"choices":[{"index":0,"finish_reason":"stop","delta":{}}]}',
      '[DONE]',
      '{"balance":7,"completion_tokens":6,"prompt_tokens":4,"total_tokens":10,"type":"harness_usage"}',
      '[DONE]',
    ]
    const { chunks } = await collect(adapterWith(vi.fn(async () => sseResponse(frames))), textOptions())
    expect(chunks.find(chunk => chunk.type === 'usage')).toEqual({
      type: 'usage', usage: { inputTokens: 4, outputTokens: 6, totalTokens: 10 },
    })
  })

  it('assembles streamed tool-call fragments into one tool-call block', async () => {
    const frames = [
      '{"choices":[{"index":0,"delta":{"role":"assistant","tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"get_time","arguments":""}}]}}]}',
      '{"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{\\"tz\\":"}}]}}]}',
      '{"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"UTC\\"}"}}]}}]}',
      '{"choices":[{"index":0,"finish_reason":"tool_calls","delta":{}}]}',
      '[DONE]',
    ]
    const { chunks, error } = await collect(adapterWith(vi.fn(async () => sseResponse(frames))), textOptions())
    expect(error).toBeUndefined()
    expect(chunks).toEqual([
      { type: 'block-start', index: 0, blockType: 'tool-call' },
      { type: 'tool-call-delta', index: 0, id: ToolCallId('call_1'), name: 'get_time', argumentsDelta: '' },
      { type: 'tool-call-delta', index: 0, id: ToolCallId('call_1'), argumentsDelta: '{"tz":' },
      { type: 'tool-call-delta', index: 0, id: ToolCallId('call_1'), argumentsDelta: '"UTC"}' },
      { type: 'block-end', index: 0, block: { type: 'tool-call', id: ToolCallId('call_1'), name: 'get_time', arguments: '{"tz":"UTC"}' } },
      { type: 'finish', reason: { kind: 'tool-calls' } },
    ])
  })

  it('maps balance-exhausted error_code 1002 onto the quota code', async () => {
    const fetchMock = vi.fn(async () => new Response(
      JSON.stringify({ code: 1, data: null, error_code: 1002, error_msg: '余额不足', msg: 'success', time: 1 }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ))
    const { error } = await collect(adapterWith(fetchMock), textOptions())
    expect(error).toBeInstanceOf(LlmError)
    expect((error as LlmError).failure.code).toBe('QUOTA')
    expect((error as LlmError).message).toContain('余额不足')
  })

  it('maps an unknown model (1001) and a dead token (4001) onto distinct codes', async () => {
    const missing = vi.fn(async () => new Response(
      JSON.stringify({ code: 1, data: null, error_code: 1001, error_msg: '模型不存在', msg: 'success', time: 1 }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ))
    const missingResult = await collect(adapterWith(missing), textOptions())
    expect((missingResult.error as LlmError).failure.code).toBe('MODEL_NOT_FOUND')
    expect((missingResult.error as LlmError).message).toContain('模型不存在')
    const dead = vi.fn(async () => new Response(
      JSON.stringify({ code: 4001, msg: 'token 失效', time: 1 }),
      { status: 401, headers: { 'content-type': 'application/json' } },
    ))
    const deadResult = await collect(adapterWith(dead), textOptions())
    expect((deadResult.error as LlmError).failure.code).toBe('INVALID_CREDENTIAL')
  })

  it('refuses to call the gateway without a session token', async () => {
    const fetchMock = vi.fn(async () => { throw new Error('must not fetch') })
    const { error } = await collect(adapterWith(fetchMock, async () => undefined), textOptions())
    expect(error).toBeInstanceOf(LlmError)
    expect((error as LlmError).failure.code).toBe('INVALID_CREDENTIAL')
    expect((error as LlmError).message).toContain('未登录')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('classifies transport failures and aborts', async () => {
    const offline = vi.fn(async () => { throw new TypeError('offline') })
    const offlineResult = await collect(adapterWith(offline), textOptions())
    expect((offlineResult.error as LlmError).failure.code).toBe('TRANSPORT')
    const aborted = vi.fn(async () => { throw new DOMException('aborted', 'AbortError') })
    const options = { ...textOptions(), signal: AbortSignal.abort() }
    const abortedResult = await collect(adapterWith(aborted), options)
    expect((abortedResult.error as LlmError).failure.code).toBe('ABORTED')
  })

  it('keeps received deltas and fails when the stream ends without a finish marker', async () => {
    const frames = ['{"choices":[{"index":0,"delta":{"content":"部分"}}]}']
    const { chunks, error } = await collect(adapterWith(vi.fn(async () => sseResponse(frames))), textOptions())
    expect(chunks).toHaveLength(3)
    expect(chunks[1]).toEqual({ type: 'text-delta', index: 0, text: '部分' })
    expect(error).toBeInstanceOf(LlmError)
    expect((error as LlmError).failure.code).toBe('PROVIDER')
  })

  it('reports empty output when the stream stops without any content', async () => {
    const frames = ['{"choices":[{"index":0,"finish_reason":"stop","delta":{}}]}', '[DONE]']
    const { chunks, error } = await collect(adapterWith(vi.fn(async () => sseResponse(frames))), textOptions())
    expect(chunks).toHaveLength(0)
    expect((error as LlmError).failure.code).toBe('EMPTY_RESPONSE')
  })
})
