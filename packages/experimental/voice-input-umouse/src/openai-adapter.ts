/**
 * OpenAI chat-completions adapter for the SN-provisioned `umouse` route:
 * streams `POST {origin}/api/chat/completions` SSE frames into the harness
 * chunk vocabulary. The bearer token resolves per request from the
 * phone-login session; images ride as text-model placeholders and tool
 * traffic maps ToolSchema/ToolCallBlock onto OpenAI tools/tool_calls.
 *
 * The frame grammar follows the 2026-10-26 captured stream, which the
 * platform doc gets wrong at the tail: `[DONE]` appears twice with the
 * `harness_usage` billing frame between them, so the loop reads to EOF and
 * never stops at the first `[DONE]`; `delta.role` rides every frame.
 * @module voice-input-umouse/openai-adapter
 */

import {
  EMPTY_RESPONSE_CODE, INVALID_CREDENTIAL_CODE, LlmAdapter, LlmError, QUOTA_EXCEEDED_CODE,
  ToolCallId, attributionHeaders, projectFilesToText, projectImagesForTextModel, projectToolUpdates,
} from '@deepseek-ai/dsh-llm'
import type {
  ContentBlock, FinishReason, GenerateOptions, LlmModelInfo, StreamChunk, TokenUsage,
} from '@deepseek-ai/dsh-llm'
import type { ModelInfo } from './cloud-config.ts'

/** Live route facts the adapter reads once per model call. */
export interface OpenAiChatRouteFacts {
  /** Gateway origin, no trailing slash; chat lands on `/api/chat/completions`. */
  readonly origin: string
  /** SN-provisioned catalog advertised through `listModels`. */
  readonly models: readonly ModelInfo[]
  /** Bearer token for the next request; read per call so renewals stay invisible. */
  readonly bearerToken: () => Promise<string | undefined>
}

/** Adapter collaborators; tests inject a fake `fetch`. */
export interface OpenAiChatAdapterDeps {
  /** Route facts read once per model call. */
  readonly facts: () => OpenAiChatRouteFacts
  /** JSON POST; defaults to global `fetch`. */
  readonly fetch?: typeof globalThis.fetch
}

/** One OpenAI wire assistant tool call. */
interface WireToolCall {
  readonly id: string
  readonly type: 'function'
  readonly function: { readonly name: string; readonly arguments: string }
}

/** One OpenAI wire message as this adapter serializes it. */
interface WireMessage {
  readonly role: 'system' | 'user' | 'assistant' | 'tool'
  readonly content: string | null
  readonly tool_calls?: readonly WireToolCall[]
  readonly tool_call_id?: string
}

/** The serialized chat-completions request body. */
export interface WireRequestBody {
  readonly model: string
  readonly messages: readonly WireMessage[]
  readonly stream: true
  readonly tools?: readonly { type: 'function'; function: { name: string; description: string; parameters: Record<string, unknown> } }[]
  readonly tool_choice?: 'auto'
  readonly temperature?: number
  readonly max_tokens?: number
  readonly stop?: readonly string[]
}

/**
 * Concatenate a message's text blocks; image and file projections have already
 * replaced their occurrences with placeholder text before this runs.
 * @param blocks - typed model content blocks.
 * @returns the joined visible text.
 */
function textOf(blocks: readonly ContentBlock[]): string {
  const parts: string[] = []
  for (const block of blocks) {
    if (block.type === 'text') parts.push(block.text)
  }
  return parts.join('\n')
}

/**
 * Serialize one request onto the OpenAI chat wire: system text first, then the
 * projected history — images as text-model placeholders, files as pathless
 * handle text, developer updates stripped by the tool projection, assistant
 * reasoning never returned.
 * @param options - the fully-assembled request.
 * @returns the request body to POST.
 */
export function toWireRequestBody(options: GenerateOptions): WireRequestBody {
  const projected = projectToolUpdates(options.messages, options.tools, undefined, options.toolHistory)
  const withImagePlaceholders = projectImagesForTextModel(projected.messages)
  const messages = projectFilesToText(withImagePlaceholders, () => undefined)
  const wire: WireMessage[] = []
  if (options.system !== undefined && options.system !== '') {
    wire.push({ role: 'system', content: options.system })
  }
  for (const message of messages) {
    switch (message.role) {
      case 'system':
        wire.push({ role: 'system', content: textOf(message.content) })
        break
      case 'developer':
        // The tool projection already removed developer updates for this route.
        break
      case 'user': {
        const text = textOf(message.content)
        if (text !== '') wire.push({ role: 'user', content: text })
        break
      }
      case 'assistant': {
        const toolCalls: WireToolCall[] = []
        for (const block of message.content) {
          if (block.type === 'tool-call') {
            toolCalls.push({ id: block.id, type: 'function', function: { name: block.name, arguments: block.arguments } })
          }
        }
        const text = textOf(message.content)
        if (text !== '' || toolCalls.length > 0) {
          wire.push({
            role: 'assistant',
            content: text === '' ? null : text,
            ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
          })
        }
        break
      }
      case 'tool':
        wire.push({ role: 'tool', tool_call_id: message.toolCallId, content: textOf(message.content) })
        break
    }
  }
  const tools = projected.tools
  const body: WireRequestBody = {
    model: options.model,
    messages: wire,
    stream: true,
    ...(tools !== undefined && tools.length > 0
      ? {
        tools: tools.map(tool => ({
          type: 'function' as const,
          function: { name: tool.name, description: tool.description, parameters: tool.parameters },
        })),
        tool_choice: 'auto' as const,
      }
      : {}),
    ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
    ...(options.maxTokens !== undefined ? { max_tokens: options.maxTokens } : {}),
    ...(options.stop !== undefined ? { stop: options.stop } : {}),
  }
  return body
}

/** Read one validated finite number field. */
function readNumber(source: Record<string, unknown>, key: string): number | undefined {
  const value = source[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/**
 * Map the final chunk's OpenAI `usage` onto the harness vocabulary. The
 * provider folds cache hits into `prompt_tokens`, so the cached count is
 * subtracted back out of the uncached input figure.
 * @param value - the raw `usage` object.
 * @returns the token usage, or undefined when the counts are absent.
 */
function usageFromOpenAi(value: unknown): TokenUsage | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const usage = value as Record<string, unknown>
  const prompt = readNumber(usage, 'prompt_tokens')
  const completion = readNumber(usage, 'completion_tokens')
  if (prompt === undefined || completion === undefined) return undefined
  const total = readNumber(usage, 'total_tokens')
  const promptDetails = usage.prompt_tokens_details
  const cached = promptDetails !== null && typeof promptDetails === 'object' && !Array.isArray(promptDetails)
    ? readNumber(promptDetails as Record<string, unknown>, 'cached_tokens') ?? 0
    : 0
  const completionDetails = usage.completion_tokens_details
  const reasoning = completionDetails !== null && typeof completionDetails === 'object' && !Array.isArray(completionDetails)
    ? readNumber(completionDetails as Record<string, unknown>, 'reasoning_tokens')
    : undefined
  return {
    inputTokens: Math.max(0, prompt - cached),
    outputTokens: completion,
    ...(total !== undefined ? { totalTokens: total } : {}),
    ...(cached > 0 ? { cacheReadTokens: cached } : {}),
    ...(reasoning !== undefined ? { reasoningTokens: reasoning } : {}),
  }
}

/**
 * Map the trailing `harness_usage` billing frame; it carries no cache split,
 * so every prompt token reads as uncached input.
 * @param frame - the billing frame object.
 * @returns the token usage, or undefined when the counts are absent.
 */
function usageFromHarness(frame: Record<string, unknown>): TokenUsage | undefined {
  const prompt = readNumber(frame, 'prompt_tokens')
  const completion = readNumber(frame, 'completion_tokens')
  if (prompt === undefined || completion === undefined) return undefined
  const total = readNumber(frame, 'total_tokens')
  return {
    inputTokens: prompt,
    outputTokens: completion,
    ...(total !== undefined ? { totalTokens: total } : {}),
  }
}

/** Map the wire finish reason onto the harness finish vocabulary. */
function mapFinishReason(reason: string | undefined): FinishReason {
  if (reason === 'tool_calls') return { kind: 'tool-calls' }
  if (reason === 'length') return { kind: 'max-tokens' }
  return { kind: 'stop' }
}

/** One accumulating tool-call block keyed by its wire index. */
interface ToolAccumulator {
  readonly index: number
  id: string
  name: string
  readonly arguments: string[]
}

/** Streaming block state machine over validated SSE frames. */
class FrameAssembler {
  readonly queue: StreamChunk[] = []
  finishReason: string | undefined
  sawDone = false
  anyContent = false
  private usageFromChunk: TokenUsage | undefined
  private pendingError: LlmError | undefined
  harnessUsage: TokenUsage | undefined
  private openIndex = -1
  private openType: 'text' | 'reasoning' | undefined
  private openText: string[] = []
  private readonly tools = new Map<number, ToolAccumulator>()
  private nextIndex = 0

  /** Drain queued chunks; the generator yields them. */
  drain(): StreamChunk[] {
    return this.queue.splice(0)
  }

  /** Accumulate one visible-text delta, opening a text block when needed. */
  onText(text: string): void {
    if (this.openType !== 'text') this.openBlock('text')
    this.openText.push(text)
    this.queue.push({ type: 'text-delta', index: this.openIndex, text })
  }

  /** Accumulate one reasoning delta, opening a reasoning block when needed. */
  onReasoning(text: string): void {
    if (this.openType !== 'reasoning') this.openBlock('reasoning')
    this.openText.push(text)
    this.queue.push({ type: 'reasoning-delta', index: this.openIndex, text })
  }

  /** Fold one streamed tool-call fragment into its accumulating block. */
  onToolFragment(wireIndex: number, id: string | undefined, name: string | undefined, argumentsDelta: string): void {
    let tool = this.tools.get(wireIndex)
    if (tool === undefined) {
      this.closeOpen()
      tool = { index: this.nextIndex++, id: id ?? '', name: name ?? '', arguments: [] }
      this.tools.set(wireIndex, tool)
      this.queue.push({ type: 'block-start', index: tool.index, blockType: 'tool-call' })
      this.queue.push({
        type: 'tool-call-delta',
        index: tool.index,
        id: ToolCallId(tool.id),
        ...(tool.name !== '' ? { name: tool.name } : {}),
        argumentsDelta,
      })
      this.anyContent = true
    } else {
      if (id !== undefined && tool.id === '') tool.id = id
      if (name !== undefined && name !== '') {
        if (tool.name === '') {
          tool.name = name
          this.queue.push({ type: 'tool-call-delta', index: tool.index, id: ToolCallId(tool.id), name, argumentsDelta: '' })
        }
      }
      if (argumentsDelta !== '') {
        this.queue.push({ type: 'tool-call-delta', index: tool.index, id: ToolCallId(tool.id), argumentsDelta })
      }
    }
    if (argumentsDelta !== '') tool.arguments.push(argumentsDelta)
  }

  /** Record the final chunk's OpenAI usage; it wins over the billing frame. */
  set usage(usage: TokenUsage | undefined) {
    this.usageFromChunk = usage
  }

  /** The usage to report, preferring the OpenAI counts over the billing frame. */
  get usage(): TokenUsage | undefined {
    return this.usageFromChunk ?? this.harnessUsage
  }

  /** Close every open block, emit usage, validate the tail, and finish. */
  finish(): StreamChunk[] {
    this.closeOpen()
    for (const tool of this.tools.values()) {
      this.queue.push({
        type: 'block-end',
        index: tool.index,
        block: { type: 'tool-call', id: ToolCallId(tool.id), name: tool.name, arguments: tool.arguments.join('') },
      })
    }
    if (this.usage !== undefined) this.queue.push({ type: 'usage', usage: this.usage })
    if (this.finishReason === undefined && !this.sawDone) {
      // Queued content still yields first — a failing stream never swallows
      // what was already said — and the generator throws the pending error
      // after draining.
      this.pendingError = new LlmError('voice-input-umouse: harness chat stream ended without a finish marker', 'PROVIDER')
      return this.queue.splice(0)
    }
    if (!this.anyContent && this.finishReason === 'stop') {
      this.pendingError = new LlmError('voice-input-umouse: harness chat completed with no content', EMPTY_RESPONSE_CODE)
      return this.queue.splice(0)
    }
    this.queue.push({ type: 'finish', reason: mapFinishReason(this.finishReason) })
    return this.queue.splice(0)
  }

  /** The tail-validation error, if `finish()` queued one; consuming clears it. */
  takePendingError(): LlmError | undefined {
    const error = this.pendingError
    this.pendingError = undefined
    return error
  }

  private openBlock(type: 'text' | 'reasoning'): void {
    this.closeOpen()
    this.openType = type
    this.openIndex = this.nextIndex++
    this.openText = []
    this.queue.push({ type: 'block-start', index: this.openIndex, blockType: type })
    this.anyContent = true
  }

  private closeOpen(): void {
    if (this.openType !== undefined) {
      this.queue.push({ type: 'block-end', index: this.openIndex, block: { type: this.openType, text: this.openText.join('') } })
    }
    this.openType = undefined
    this.openIndex = -1
    this.openText = []
  }
}

/**
 * Fold one validated SSE data frame into the assembler; malformed frames are
 * ignored so one bad frame cannot kill a healthy stream.
 * @param parsed - the parsed JSON payload of one `data:` line.
 * @param asm - the stream's block assembler.
 */
function applyFrame(parsed: unknown, asm: FrameAssembler): void {
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return
  const frame = parsed as Record<string, unknown>
  if (frame.type === 'harness_usage') {
    const usage = usageFromHarness(frame)
    if (usage !== undefined) asm.harnessUsage = usage
    return
  }
  const usage = usageFromOpenAi(frame.usage)
  if (usage !== undefined) asm.usage = usage
  const choices = frame.choices
  if (!Array.isArray(choices)) return
  for (const choice of choices) {
    if (choice === null || typeof choice !== 'object' || Array.isArray(choice)) continue
    const entry = choice as Record<string, unknown>
    if (typeof entry.finish_reason === 'string') asm.finishReason = entry.finish_reason
    const delta = entry.delta
    if (delta === null || typeof delta !== 'object' || Array.isArray(delta)) continue
    const d = delta as Record<string, unknown>
    if (typeof d.reasoning_content === 'string' && d.reasoning_content !== '') asm.onReasoning(d.reasoning_content)
    if (typeof d.content === 'string' && d.content !== '') asm.onText(d.content)
    if (Array.isArray(d.tool_calls)) {
      for (const item of d.tool_calls) {
        if (item === null || typeof item !== 'object' || Array.isArray(item)) continue
        const call = item as Record<string, unknown>
        const wireIndex = readNumber(call, 'index')
        if (wireIndex === undefined) continue
        const id = typeof call.id === 'string' ? call.id : undefined
        let name: string | undefined
        let args = ''
        const fn = call.function
        if (fn !== null && typeof fn === 'object' && !Array.isArray(fn)) {
          const f = fn as Record<string, unknown>
          if (typeof f.name === 'string' && f.name !== '') name = f.name
          if (typeof f.arguments === 'string') args = f.arguments
        }
        asm.onToolFragment(wireIndex, id, name, args)
      }
    }
  }
}

/**
 * Read one non-SSE failure body and map its envelope onto the error taxonomy:
 * `code 4001` and `error_code 1002/1001/1000` carry distinct user-facing
 * causes; the message field name is not documented, so every spelling is read.
 * @param response - the non-streaming error response.
 * @returns the classified error to throw.
 */
async function errorFromResponse(response: Response): Promise<LlmError> {
  const status = response.status
  let message = ''
  let errorCode: number | undefined
  let envelopeCode: number | undefined
  try {
    const body = JSON.parse(await response.text()) as Record<string, unknown>
    for (const key of ['error_msg', 'msg', 'message']) {
      if (typeof body[key] === 'string' && body[key] !== '') {
        message = body[key]
        break
      }
    }
    if (typeof body.error_code === 'number') errorCode = body.error_code
    if (typeof body.code === 'number') envelopeCode = body.code
  } catch {
    // A non-JSON error body leaves the status line to speak for itself.
  }
  if (message === '') message = `HTTP ${String(status)}`
  if (envelopeCode === 4001) {
    return new LlmError(`voice-input-umouse: 登录令牌已失效，请重新登录（${message}）`, INVALID_CREDENTIAL_CODE, { status })
  }
  if (errorCode === 1002) {
    return new LlmError(`voice-input-umouse: 渠道余额不足（${message}）`, QUOTA_EXCEEDED_CODE, { status })
  }
  if (errorCode === 1001) {
    return new LlmError(`voice-input-umouse: 模型不存在（${message}）`, 'MODEL_NOT_FOUND', { status })
  }
  return new LlmError(`voice-input-umouse: harness 对话失败（${message}）`, 'PROVIDER', { status })
}

/** The harness chat route's adapter over the OpenAI wire protocol. */
export class OpenAiChatAdapter extends LlmAdapter {
  private readonly fetchImpl: typeof globalThis.fetch

  /**
   * @param deps - route facts and, for tests, a fetch seam.
   */
  constructor(private readonly deps: OpenAiChatAdapterDeps) {
    super()
    this.fetchImpl = deps.fetch ?? globalThis.fetch.bind(globalThis)
  }

  override providerInfo(provider: string) {
    return { id: provider, name: 'Voice Mouse' }
  }

  override listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    return Promise.resolve(this.deps.facts().models.map(model => ({
      provider,
      id: model.id,
      name: model.name !== undefined && model.name !== '' ? model.name : model.id,
    })))
  }

  override resolveModel(provider: string, model: string): Promise<{ provider: string; id: string; name: string }> {
    return Promise.resolve({ provider, id: model, name: model })
  }

  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const facts = this.deps.facts()
    const token = await facts.bearerToken()
    if (token === undefined || token === '') {
      throw new LlmError('voice-input-umouse: 未登录，无法调用渠道模型（请先完成手机号登录）', INVALID_CREDENTIAL_CODE)
    }
    const response = await this.postChat(facts, token, options)
    const body = response.body
    if (body === null) {
      throw new LlmError('voice-input-umouse: harness chat returned no response body', EMPTY_RESPONSE_CODE)
    }
    const reader = body.getReader()
    const decoder = new TextDecoder()
    const asm = new FrameAssembler()
    let buffer = ''
    try {
      while (true) {
        let read: ReadableStreamReadResult<Uint8Array>
        try {
          read = await reader.read()
        } catch (error) {
          if (options.signal?.aborted) {
            throw new LlmError('voice-input-umouse: harness chat stream aborted', 'ABORTED', { cause: error as Error })
          }
          throw new LlmError('voice-input-umouse: harness chat stream failed', 'TRANSPORT', { cause: error as Error })
        }
        if (read.done) break
        buffer += decoder.decode(read.value, { stream: true })
        // The billing frame follows the first [DONE], so the loop only ends at EOF.
        let newline = buffer.indexOf('\n')
        while (newline !== -1) {
          const rawLine = buffer.slice(0, newline)
          buffer = buffer.slice(newline + 1)
          newline = buffer.indexOf('\n')
          const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
          if (!line.startsWith('data:')) continue
          const payload = line.slice('data:'.length).trim()
          if (payload === '') continue
          if (payload === '[DONE]') {
            asm.sawDone = true
            continue
          }
          let parsed: unknown
          try {
            parsed = JSON.parse(payload)
          } catch {
            continue
          }
          applyFrame(parsed, asm)
          if (asm.queue.length > 0) yield* asm.drain()
        }
      }
    } finally {
      void reader.cancel().catch(() => undefined)
    }
    yield* asm.finish()
    const pending = asm.takePendingError()
    if (pending !== undefined) throw pending
  }

  /**
   * POST one chat request; every failure mode lands on the LlmError taxonomy.
   * @param facts - the route facts naming origin.
   * @param token - the live session token for the `token` header.
   * @param options - the fully-assembled request.
   * @returns the validated SSE response.
   */
  private async postChat(
    facts: OpenAiChatRouteFacts,
    token: string,
    options: GenerateOptions,
  ): Promise<Response> {
    let response: Response
    try {
      response = await this.fetchImpl(`${facts.origin}/api/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          // The harness gateway reads the `token` header like every other
          // endpoint; the Bearer spelling is not implemented server-side.
          token,
          ...attributionHeaders(),
        },
        body: JSON.stringify(toWireRequestBody(options)),
        ...(options.signal !== undefined ? { signal: options.signal } : {}),
      })
    } catch (error) {
      if (options.signal?.aborted) {
        throw new LlmError('voice-input-umouse: harness chat request aborted', 'ABORTED', { cause: error as Error })
      }
      throw new LlmError('voice-input-umouse: harness chat transport failed', 'TRANSPORT', { cause: error as Error })
    }
    const contentType = response.headers.get('content-type') ?? ''
    if (!response.ok || !contentType.includes('text/event-stream')) {
      throw await errorFromResponse(response)
    }
    if (response.body === null) {
      throw new LlmError('voice-input-umouse: harness chat returned no response body', EMPTY_RESPONSE_CODE)
    }
    return response
  }
}
