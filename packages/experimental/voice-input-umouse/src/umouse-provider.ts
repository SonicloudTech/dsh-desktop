/**
 * The SN-provisioned `umouse` LLM route over the harness OpenAI chat gateway:
 * the model catalog arrives from per-SN provisioning (or local deployment
 * overrides) and swaps in place while the route stays registered. Every
 * request authenticates with the caller's bearer-token resolver — the
 * phone-login session unless a deployment override key wins.
 */

import type { Context } from '@deepseek-ai/cordis'
import type { AdapterRegistrationHandle } from '@deepseek-ai/dsh-llm'
import { OpenAiChatAdapter } from './openai-adapter.ts'
import { UMOUSE_PROVIDER } from './cloud-config.ts'
import type { ModelInfo } from './cloud-config.ts'

/** Live route facts the adapter reads once per model call. */
export interface UmouseRouteState {
  /** Harness gateway origin, no trailing slash. */
  readonly origin: string
  /** SN-entitled model catalog advertised for the route. */
  readonly models: ModelInfo[]
  /** Bearer-token resolver for the gateway's `Authorization` header. */
  readonly bearerToken: () => Promise<string | undefined>
}

/** Runtime control over the registered route. */
export interface UmouseRouteHandle {
  /**
   * Swap the gateway and catalog as one validated pair; a rejected update
   * leaves the serving route untouched. Re-emits adapter topology so catalog
   * consumers refresh.
   * @param origin - next gateway origin.
   * @param models - next model catalog.
   */
  update(origin: string, models: ModelInfo[]): void
}

/**
 * Validate one gateway origin; a rejected value never reaches the route.
 * @param origin - candidate gateway origin.
 * @returns the validated origin.
 */
function validatedOrigin(origin: string): string {
  new URL(origin)
  return origin
}

/**
 * Drop later entries whose call name already appeared; the route registry
 * rejects a provider catalog with duplicate ids, and both the fetched and the
 * deployment-override lists can carry one (the backend dedupes by its numeric
 * row id, hand-written overrides by nothing).
 * @param models - candidate catalog in serving order.
 * @returns the first occurrence per call name, order preserved.
 */
function dedupeByCallName(models: readonly ModelInfo[]): ModelInfo[] {
  const seen = new Set<string>()
  const unique: ModelInfo[] = []
  for (const model of models) {
    if (seen.has(model.id)) continue
    seen.add(model.id)
    unique.push(model)
  }
  return unique
}

/**
 * Validate one route swap: a non-empty catalog plus a valid origin. The
 * constructor shape keeps a rejected update from touching the serving route.
 * @param origin - candidate gateway origin.
 * @param models - candidate model catalog.
 */
function validatedPair(origin: string, models: ModelInfo[]): { origin: string; models: ModelInfo[] } {
  if (models.length === 0) throw new Error('voice-input-umouse: route catalog cannot be empty')
  return { origin: validatedOrigin(origin), models: dedupeByCallName(models) }
}

/**
 * Register the {@link UMOUSE_PROVIDER} route with the LLM runtime. The route
 * registers dormant with an empty catalog and serves immediately with
 * `initial`; provisioning swaps facts through the returned handle without
 * re-registering.
 * @param ctx - plugin context carrying the registration's lifetime.
 * @param initial - serving facts until the first provisioning lands.
 * @param bearerToken - token resolver bound into the route for its lifetime.
 * @returns the in-place update handle.
 */
export function registerUmouseProvider(
  ctx: Context,
  initial: { origin: string; models: ModelInfo[] },
  bearerToken: () => Promise<string | undefined>,
): UmouseRouteHandle {
  let current: UmouseRouteState = {
    origin: validatedOrigin(initial.origin),
    models: dedupeByCallName(initial.models),
    bearerToken,
  }
  const adapter = new OpenAiChatAdapter({
    facts: () => ({ ...current }),
  })
  const registration: AdapterRegistrationHandle = ctx.llm.registerAdapter([UMOUSE_PROVIDER], adapter)
  return {
    update(origin: string, models: ModelInfo[]): void {
      const next = validatedPair(origin, models)
      current = { ...next, bearerToken: current.bearerToken }
      registration.replace([UMOUSE_PROVIDER])
    },
  }
}
