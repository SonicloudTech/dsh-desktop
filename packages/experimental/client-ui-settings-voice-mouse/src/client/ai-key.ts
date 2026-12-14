/**
 * AI-key voice-intent delivery: one finished AI-key voice session's recognized
 * text becomes chat input — the latest session's composer adopts the text
 * (never submitted), the session opens, and the desktop window comes up.
 * @module @deepseek-ai/dsh-experimental-client-ui-settings-voice-mouse/ai-key
 */

import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'

declare global {
  interface Window {
    /** Electron preload bridge (dsh-app documents only); absent in plain web. */
    dshDesktop?: { readonly raiseMain?: () => Promise<void> }
  }
}

/** Intents older than this read as reconnect noise, not a user action. */
export const AI_INTENT_FRESH_MS = 30_000

/** Workspace-list fields the target pick needs. */
interface WorkspaceListLike {
  readonly phase: string
  readonly items: readonly { readonly workspaceId: WorkspaceId; readonly sessionIds: readonly string[] }[]
}

/** Session-list fields the target pick needs; `ids` is recency order. */
interface SessionListLike {
  readonly ids: readonly string[]
}

/**
 * Pick the workspace the AI-key text lands in: the one holding the most
 * recent session, else the first with sessions, else the first workspace.
 * @param workspaces - workspace list snapshot.
 * @param sessions - session list snapshot.
 * @returns the target workspace id, or undefined with no workspaces at all.
 */
export function resolveAiWorkspace(workspaces: WorkspaceListLike, sessions: SessionListLike): WorkspaceId | undefined {
  if (workspaces.items.length === 0) return undefined
  const newest = sessions.ids[0]
  if (newest !== undefined) {
    const owner = workspaces.items.find(item => item.sessionIds.includes(newest))
    if (owner !== undefined) return owner.workspaceId
  }
  const fallback = workspaces.items.find(item => item.sessionIds.length > 0) ?? workspaces.items[0]
  return fallback?.workspaceId
}

/**
 * Deliver one AI-key text: open the target workspace (its active session —
 * the latest — or a fresh blank), seed the composer with the text, and raise
 * the desktop window. With no workspace rows left the text is discarded and
 * the sidebar New Session action runs instead, leaving the New Session screen.
 * Submission stays with the human; nothing here sends.
 * @param ctx - client runtime carrying the workspace, session, and conversation services.
 * @param text - recognized text of one finished AI-key voice session.
 */
export async function deliverAiText(ctx: Context, text: string): Promise<void> {
  const workspaces = ctx.workspaces.list.getSnapshot()
  if (workspaces.phase !== 'ready') {
    ctx.logger.warn('ai-key delivery skipped: workspaces not ready', { phase: workspaces.phase })
    return
  }
  const target = resolveAiWorkspace(
    { phase: workspaces.phase, items: workspaces.items.map(item => ({ workspaceId: item.workspaceId, sessionIds: item.sessionIds })) },
    ctx.sessions.list.getSnapshot(),
  )
  if (target === undefined) {
    // Same call the sidebar New Session button makes: with no workspace rows
    // left it clears the current session onto the New Session screen (composer
    // + workspace chooser) instead of landing text nowhere.
    ctx.logger.info('ai-key delivery: no workspace, fell back to new-session action')
    ctx.uiWorkspace.startSession()
    window.dshDesktop?.raiseMain?.().catch(() => undefined)
    return
  }
  let opened: SessionId | undefined
  await ctx.uiWorkspace.openWorkspace(target, (sessionId) => {
    opened = sessionId
    const binding = ctx.sessions.binding(sessionId)
    if (binding === undefined) return
    const conversation = ctx.get('conversation')
    if (conversation === undefined) return
    // Initialization fills only an empty composer; a draft already sitting
    // there is preserved and the text appends behind it instead.
    if (conversation.input.requestDraftInitialization(binding, { prompt: text }) === 'applied') return
    const input = conversation.input.for(binding.ctx)
    const draft = input.state.getSnapshot().draft
    input.setDraft(`${draft === '' ? '' : `${draft}\n`}${text}`)
  })
  window.dshDesktop?.raiseMain?.().catch(() => undefined)
  // The composer mounts with the navigation and owns the keyboard only once
  // the raised window's focus lands, so its focus is retried on a short decay:
  // one attempt surely lands after the editor mounts. A blinking caret without
  // this is decoration while Enter goes nowhere.
  const sessionId = opened
  if (sessionId === undefined) return
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const binding = ctx.sessions.binding(sessionId)
    const conversation = ctx.get('conversation')
    if (binding !== undefined && conversation !== undefined) conversation.input.for(binding.ctx).focus()
    await new Promise((resolve) => { setTimeout(resolve, 120) })
  }
}

/**
 * Watch the voice-mouse state for new AI-key intents and deliver each once,
 * strictly in sequence.
 * @param ctx - client runtime carrying `ctx.voiceMouseClient`.
 * @returns disposer.
 */
export function registerAiKeyDelivery(ctx: Context): () => void {
  let lastSeq = -1
  let chain = Promise.resolve()
  const unsubscribe = ctx.voiceMouseClient.state.subscribe(() => {
    const intent = ctx.voiceMouseClient.state.getSnapshot().aiIntent
    if (intent === undefined || intent.seq === lastSeq) return
    lastSeq = intent.seq
    if (Date.now() - intent.at > AI_INTENT_FRESH_MS) return
    const { text } = intent
    // Serialized: a second quick voice waits for the first delivery's
    // navigation so the two cannot interleave.
    chain = chain.then(() => deliverAiText(ctx, text)).catch((error) => {
      ctx.logger.warn('ai-key delivery failed', { error: String(error) })
    })
  })
  return unsubscribe
}
