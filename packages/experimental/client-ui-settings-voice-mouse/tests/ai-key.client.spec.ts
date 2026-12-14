// @vitest-environment jsdom
/**
 * AI-key delivery: resolveAiWorkspace picks the landing workspace, and
 * deliverAiText routes the healthy workspace path or the workspace-less
 * fallback to the sidebar New Session action.
 */
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { deliverAiText, resolveAiWorkspace } from '../src/client/ai-key.ts'

const ws = (workspaceId: string, sessionIds: readonly string[]) => ({ workspaceId: workspaceId as never, sessionIds })

describe('resolveAiWorkspace', () => {
  it('picks the workspace holding the most recent session', () => {
    const pick = resolveAiWorkspace(
      { phase: 'ready', items: [ws('WS-A', ['old']), ws('WS-B', ['newest'])] },
      { ids: ['newest', 'old'] },
    )
    expect(pick).toBe('WS-B')
  })

  it('falls back to the first workspace with sessions, then the first workspace', () => {
    expect(resolveAiWorkspace(
      { phase: 'ready', items: [ws('WS-EMPTY', []), ws('WS-HAS', ['a'])] },
      { ids: [] },
    )).toBe('WS-HAS')
    expect(resolveAiWorkspace(
      { phase: 'ready', items: [ws('WS-EMPTY', [])] },
      { ids: [] },
    )).toBe('WS-EMPTY')
  })

  it('returns undefined with no workspaces at all', () => {
    expect(resolveAiWorkspace({ phase: 'ready', items: [] }, { ids: ['x'] })).toBeUndefined()
  })
})

const contexts: Context[] = []

afterEach(async () => {
  delete window.dshDesktop
  vi.useRealTimers()
  vi.restoreAllMocks()
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
})

/**
 * One deliverAiText run over a real Context carrying faked workspace,
 * session, conversation, and ui-workspace services.
 * @param workspaces - the workspace-list snapshot deliverAiText reads.
 * @param sessions - recency-ordered session ids of the session list.
 * @returns the context plus the spies the routing assertions read.
 */
function makeDelivery(workspaces: {
  readonly phase: string
  readonly items: readonly { readonly workspaceId: string; readonly sessionIds: readonly string[] }[]
}, sessions: readonly string[] = []): {
  ctx: Context
  openWorkspace: ReturnType<typeof vi.fn>
  startSession: ReturnType<typeof vi.fn>
  raiseMain: ReturnType<typeof vi.fn>
  requestDraftInitialization: ReturnType<typeof vi.fn>
} {
  const ctx = new Context()
  contexts.push(ctx)
  ctx.provide('workspaces', { list: { getSnapshot: () => workspaces } })
  const binding = { ctx: {} }
  ctx.provide('sessions', {
    list: { getSnapshot: () => ({ ids: sessions }) },
    binding: vi.fn((_sessionId: string) => binding),
  })
  const requestDraftInitialization = vi.fn((_binding: object, _options: object) => 'applied' as const)
  const focus = vi.fn()
  ctx.provide('conversation', {
    input: {
      requestDraftInitialization,
      for: vi.fn(() => ({ focus })),
    },
  })
  const openWorkspace = vi.fn(async (_target: string, _seed?: (sessionId: string) => void) => {})
  const startSession = vi.fn()
  ctx.provide('uiWorkspace', { openWorkspace, startSession })
  const raiseMain = vi.fn(async () => undefined)
  window.dshDesktop = { raiseMain }
  return { ctx, openWorkspace, startSession, raiseMain, requestDraftInitialization }
}

describe('deliverAiText', () => {
  it('routes to the target workspace, seeds the composer, and raises the window', async () => {
    const d = makeDelivery({ phase: 'ready', items: [ws('WS-A', ['s1'])] }, ['s1'])
    d.openWorkspace.mockImplementationOnce(async (_target, seed) => { seed?.('s1') })
    vi.useFakeTimers()
    const delivery = deliverAiText(d.ctx, '你好')
    await vi.advanceTimersByTimeAsync(120 * 8 + 100)
    await delivery
    expect(d.openWorkspace).toHaveBeenCalledOnce()
    expect(d.startSession).not.toHaveBeenCalled()
    expect(d.requestDraftInitialization).toHaveBeenCalledWith({ ctx: {} }, { prompt: '你好' })
    expect(d.raiseMain).toHaveBeenCalledOnce()
  })

  it('falls back to the sidebar New Session action when no workspace rows remain', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => undefined)
    const d = makeDelivery({ phase: 'ready', items: [] }, ['s1'])
    await deliverAiText(d.ctx, '你好')
    expect(d.startSession).toHaveBeenCalledWith()
    expect(d.openWorkspace).not.toHaveBeenCalled()
    expect(d.requestDraftInitialization).not.toHaveBeenCalled()
    expect(d.raiseMain).toHaveBeenCalledOnce()
  })

  it('still skips delivery while the workspace list is loading', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const d = makeDelivery({ phase: 'pending', items: [ws('WS-A', ['s1'])] }, ['s1'])
    await deliverAiText(d.ctx, '你好')
    expect(d.openWorkspace).not.toHaveBeenCalled()
    expect(d.startSession).not.toHaveBeenCalled()
    expect(d.raiseMain).not.toHaveBeenCalled()
  })
})
