/**
 * SN catalog → llm-pi-ai gateway projection: maps the Shengyun
 * `company.sn/models` catalog onto one `llm-pi-ai` provider route speaking
 * Anthropic Messages against the response's outer gateway root, with the
 * login session token as the credential. The projection owns exactly one
 * providers dict key and one credential reference; every other provider card
 * stays untouched. A successful projection additionally heals a dangling
 * default-model selection to the catalog's first row; a selection that still
 * resolves is never overwritten.
 * @module @deepseek-ai/dsh-experimental-voice-input-umouse/sn-gateway-projection
 */
import type { PhoneLoginSnModelsResult } from '@deepseek-ai/dsh-phone-login'

/** The llm-pi-ai profile entry id the projection writes into. */
export const LLM_PI_AI_ENTRY = 'llm-pi-ai'

/** Providers dict key (the provider route) the projection owns exclusively. */
export const SN_GATEWAY_PROVIDER = 'sn-gateway'

/** Credential reference the projected route resolves its gateway key through. */
export const SN_GATEWAY_CREDENTIAL = 'SN_GATEWAY_TOKEN'

/** Catalog ids the gateway rejects for chat（专用模型，不支持对话接口）. */
export const DEFAULT_SN_GATEWAY_EXCLUDE: readonly string[] = ['qwen3-tts-flash-realtime']

/** One catalog row as the projection consumes it. */
export interface SnGatewayCatalogRow {
  /** Wire model id. */
  readonly id: string
  /** Display label. */
  readonly name: string
  /** `reasoning` column: 1 = thinking-level parameters take effect on this model; anything else = ignored. */
  readonly reasoning?: number
  /** `reasoningEfforts` column: wire level ids the row offers (`off`/`low`/`medium`/`high`). */
  readonly reasoningEfforts?: readonly string[]
  /** `contextLength` column: the model's context window in tokens; 0 or absent = unconfigured. */
  readonly contextLength?: number
}

/** Reasoning level the gateway wire can receive and the budget it stands for, in thinking tokens. */
const SN_GATEWAY_THINKING_BUDGETS: Readonly<Record<'minimal' | 'low' | 'medium' | 'high', number>> = {
  minimal: 1024, low: 1024, medium: 8192, high: 32768,
}

/**
 * Levels whose thinking the wire can raise or lower. `off` stays undeclared
 * even when the catalog lists it: every upstream observed so far refuses to
 * disable thinking outright (zhipu 1210 "该模型始终思考"), so the picker
 * offers no control that can only fail.
 */
const CONTROLLABLE_EFFORTS = ['low', 'medium', 'high'] as const

/** One projected model row's reasoning declaration: the offered levels keyed by their wire spelling. */
export type SnGatewayEfforts = Readonly<Record<(typeof CONTROLLABLE_EFFORTS)[number], string>>

/**
 * Translate one catalog row's capability columns into the model row's
 * `reasoningEfforts` declaration.
 * @param row - catalog row as served.
 * @returns the offered levels keyed by wire spelling, or `false` pinning a
 * model whose level parameters the gateway ignores.
 */
function declaredEfforts(row: SnGatewayCatalogRow): SnGatewayEfforts | false {
  if (row.reasoning !== 1) return false
  const offered = CONTROLLABLE_EFFORTS.filter(level => row.reasoningEfforts?.includes(level) === true)
  if (offered.length === 0) return false
  return Object.fromEntries(offered.map(level => [level, level])) as SnGatewayEfforts
}

/** One projected model row, as llm-pi-ai's model schema validates it. */
export interface SnGatewayRow {
  /** Wire model id. */
  readonly id: string
  /** Display label. */
  readonly name: string
  /**
   * Offered thinking levels keyed by wire spelling, or `false` pinning a model
   * whose level parameters the gateway ignores. Every row carries one, so no
   * model inherits the installed catalog's reasoning by an id collision.
   */
  readonly reasoningEfforts: SnGatewayEfforts | false
  /** Context window in tokens from the catalog's `contextLength` column; absent inherits the route default. */
  readonly contextWindow?: number
}

/** The default-model selection as the projection reads and rewrites it. */
export interface SnDefaultSelection {
  /** Provider route the selection points at. */
  readonly provider: string
  /** Provider-owned model id the selection points at. */
  readonly model: string
  /** Adapter-owned reasoning effort, carried through a rewrite unchanged. */
  readonly reasoningEffort?: string
}

/** The provider profile the projection writes; llm-pi-ai's schema validates it on read. */
export interface SnGatewayProfile {
  /** Credential reference carrying the login token. */
  readonly apiKeyEnv: string
  /** Card name in configuration surfaces and the model picker. */
  readonly displayName: string
  /** Wire protocol the Shengyun gateway speaks. */
  readonly api: 'anthropic-messages'
  /** Gateway root; the protocol appends `/v1/messages` under it. */
  readonly baseURL: string
  /** Per-request output ceiling the card requests; the upstream may clamp lower. */
  readonly defaultMaxTokens: number
  /** Thinking-token budget per level; pi-ai sends each as `thinking.budget_tokens`. */
  readonly thinkingBudgets: typeof SN_GATEWAY_THINKING_BUDGETS
  /** Chat-capable catalog rows, weigh-descending as served. */
  readonly models: readonly SnGatewayRow[]
}

/**
 * Stable identity of one projected profile. Rewriting an unchanged profile
 * rebuilds the pi-ai route and kills in-flight turns riding it, so the
 * caller skips the write whenever this fingerprint of the next profile
 * equals the last written one.
 * @param profile - the profile about to be written.
 * @returns a serialization that is equal exactly for equal profile content.
 */
export function gatewayProfileFingerprint(profile: SnGatewayProfile): string {
  return JSON.stringify(profile)
}

/** Host services the projection runs against; tests supply fakes. */
export interface SnGatewaySinks {
  /** Reads the live login token; undefined while signed out. */
  accessToken(): Promise<string | undefined>
  /** Reads every requested SN's merged catalog in one batch; `ok` carries the rows, the invalid-SN list, and the outer gateway root. */
  getSnModels(sns: readonly string[]): Promise<PhoneLoginSnModelsResult>
  /** Upserts the projected profile into llm-pi-ai's providers dict, preserving other keys. */
  putProfile(profile: SnGatewayProfile): Promise<void>
  /** Removes the projected providers key, preserving other keys. */
  dropProfile(): Promise<void>
  /** Reads the default-model selection; undefined where the owning service is absent. */
  readDefaultSelection(): Promise<SnDefaultSelection | undefined>
  /** Lists the provider route ids the LLM registry currently serves. */
  listProviderRoutes(): Promise<readonly string[]>
  /** Lists one route's model ids in adapter-preferred order, for fallback selection. */
  listRouteModels(provider: string): Promise<readonly string[]>
  /** Replaces the default-model selection, persisting it through the owning service. */
  setDefaultModel(provider: string, model: string, reasoningEffort?: string): Promise<void>
  /** Stores the gateway credential; false when the service is absent. */
  setCredential(token: string): Promise<boolean>
  /** Removes the gateway credential; false when the service is absent. */
  unsetCredential(): Promise<boolean>
}

/** One projection run's outcome, for logs and tests. */
export type SnGatewayStatus =
  | { readonly state: 'ok'; readonly detail: string }
  | { readonly state: 'deferred'; readonly detail: string }
  | { readonly state: 'dropped'; readonly detail: string }
  | { readonly state: 'failed'; readonly detail: string }

/**
 * Map catalog rows onto the gateway provider profile.
 * @param rows - catalog rows, weigh-descending as the server served them.
 * @param gatewayUrl - the response's outer gateway root; empty rejects the projection.
 * @param exclude - catalog ids to drop (chat-rejected dedicated models).
 * @param maxTokens - per-request output ceiling the card requests.
 * @returns the profile, or undefined while no chat-capable row survives.
 */
export function projectSnGateway(
  rows: readonly SnGatewayCatalogRow[],
  gatewayUrl: string | undefined,
  exclude: readonly string[],
  maxTokens: number,
): SnGatewayProfile | undefined {
  if (gatewayUrl === undefined || gatewayUrl === '') return undefined
  const excluded = new Set(exclude)
  const seen = new Set<string>()
  const models: SnGatewayRow[] = []
  for (const row of rows) {
    if (excluded.has(row.id) || seen.has(row.id)) continue
    seen.add(row.id)
    models.push({
      id: row.id,
      name: row.name,
      reasoningEfforts: declaredEfforts(row),
      // 0 means "unconfigured" per the backend contract; only positive values
      // override the route's defaultContextWindow.
      ...(typeof row.contextLength === 'number' && row.contextLength > 0 ? { contextWindow: row.contextLength } : {}),
    })
  }
  if (models.length === 0) return undefined
  return {
    apiKeyEnv: SN_GATEWAY_CREDENTIAL,
    displayName: '声云模型',
    api: 'anthropic-messages',
    baseURL: gatewayUrl,
    defaultMaxTokens: maxTokens,
    thinkingBudgets: SN_GATEWAY_THINKING_BUDGETS,
    models,
  }
}

/**
 * Pick the default-model replacement after a projection, or undefined to
 * leave the current selection alone. The rule keeps every working choice: an
 * sn-gateway selection whose model is still in the catalog stays, and any
 * selection on another registered route (a user-built provider card) stays;
 * everything else — a dangling base seed, or an sn-gateway model the new
 * catalog no longer carries — heals to the catalog's first row.
 * @param current - the default selection as read, undefined where the owning service is absent.
 * @param projected - chat-capable rows of the fresh projection, weigh-descending as served.
 * @param registered - provider route ids the LLM registry currently serves.
 * @returns the row to make the default, or undefined to keep the current selection.
 */
export function decideDefaultOverride(
  current: SnDefaultSelection | undefined,
  projected: readonly SnGatewayRow[],
  registered: ReadonlySet<string>,
): SnGatewayRow | undefined {
  const first = projected[0]
  if (first === undefined) return undefined
  if (current !== undefined) {
    if (current.provider === SN_GATEWAY_PROVIDER && projected.some(row => row.id === current.model)) return undefined
    if (current.provider !== SN_GATEWAY_PROVIDER && registered.has(current.provider)) return undefined
  }
  return first
}

/**
 * Remove the projection: the providers key first, so the route deregisters
 * before its credential disappears, then move a default-model selection that
 * pointed at the removed card onto the first other registered route.
 * @param sinks - host services to withdraw through.
 * @returns the removal outcome.
 */
export async function removeSnGatewayRoute(sinks: SnGatewaySinks): Promise<SnGatewayStatus> {
  await sinks.dropProfile()
  await sinks.unsetCredential()
  const note = await moveDefaultOffGateway(sinks)
  return { state: 'dropped', detail: `已移除声云网关卡${note}` }
}

/**
 * Project the merged catalog of every online SN onto the gateway route. The
 * credential writes before the profile, so the route never registers against
 * a missing key. After the profile lands, a dangling default-model selection
 * heals to the catalog's first row; a working selection stays (see
 * {@link decideDefaultOverride}). Transient failures (signed out,
 * unreachable, awaiting renewal) leave any existing projection untouched; the
 * definitive dead ends — every SN unregistered (1003), or a catalog no
 * chat-capable row survives — remove the card instead.
 * @param sns - serial numbers of every online device, batched into one request.
 * @param exclude - catalog ids to drop from the projection.
 * @param sinks - host services to project through.
 * @returns the run's outcome.
 */
export async function projectSnGatewayRoute(
  sns: readonly string[],
  exclude: readonly string[],
  maxTokens: number,
  sinks: SnGatewaySinks,
): Promise<SnGatewayStatus> {
  const token = await sinks.accessToken()
  if (token === undefined) return { state: 'deferred', detail: '未登录，等待登录后投影' }
  const result = await sinks.getSnModels(sns)
  if (!result.ok) {
    if (result.reason === 'no-session') {
      await sinks.dropProfile()
      await sinks.unsetCredential()
      return { state: 'dropped', detail: '登录已退出，移除声云网关卡' }
    }
    // 1003 while signed in: the gateway bills the login token and never sees
    // device presence, and the offline lock page already gates usage without
    // a mouse, so the card has no in-session removal reason. A 1003 usually
    // rides a BLE flap (the fetch left while the device was half-online and
    // the answer landed after it dropped); the reconnect refresh re-runs the
    // projection against live state.
    if (result.reason === 'sn-invalid') {
      return { state: 'deferred', detail: 'SN 均未登记（离线瞬态或渠道未变更），保留投影' }
    }
    if (result.reason === 'expired') return { state: 'deferred', detail: '登录令牌已失效，等待续期后重试' }
    return { state: 'deferred', detail: '网络不可达，保留现有投影' }
  }
  const profile = projectSnGateway(result.models, result.gatewayUrl, exclude, maxTokens)
  if (profile === undefined) {
    // The channel is deployment-fixed and the catalog is stable, so an empty
    // result is a transient, not a real catalog change: retain the card for
    // the same in-session reason as a 1003.
    return { state: 'deferred', detail: '目录为空或未携带网关地址（离线瞬态），保留投影' }
  }
  const stored = await sinks.setCredential(token)
  if (!stored) return { state: 'failed', detail: '凭据服务不可用，未写入声云网关卡' }
  await sinks.putProfile(profile)
  const invalidNote = result.invalidSns.length === 0
    ? ''
    : `；${String(result.invalidSns.length)} 个 SN 未登记已剔除`
  const note = await healDefaultModel(sinks, profile.models)
  return { state: 'ok', detail: `声云网关卡已投影（${String(profile.models.length)} 个模型）${invalidNote}${note}` }
}

/**
 * Repair a dangling default-model selection after a successful projection.
 * A heal failure never fails the projection — the card is the primary
 * artifact, and the next session-bearing trigger re-runs this heal.
 * @param sinks - host services to read and rewrite the default selection through.
 * @param models - the freshly projected catalog rows.
 * @returns a status suffix: empty when the current selection stays.
 */
async function healDefaultModel(sinks: SnGatewaySinks, models: readonly SnGatewayRow[]): Promise<string> {
  try {
    const current = await sinks.readDefaultSelection()
    const registered = new Set(await sinks.listProviderRoutes())
    const override = decideDefaultOverride(current, models, registered)
    if (override === undefined) return ''
    await sinks.setDefaultModel(SN_GATEWAY_PROVIDER, override.id, current?.reasoningEffort)
    return `；默认模型 ${override.id}`
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error)
    return `；默认模型写入未生效（${cause}），下次触发重试`
  }
}

/**
 * Move a default-model selection stranded by a card removal onto the first
 * other registered route with a model, so the next message never routes at a
 * dropped card. A selection already on another route, or no surviving route
 * with models at all, stays untouched — the next projection's heal decides
 * the rest.
 * @param sinks - host services to read and rewrite the default selection through.
 * @returns a status suffix: empty when the current selection stays.
 */
async function moveDefaultOffGateway(sinks: SnGatewaySinks): Promise<string> {
  try {
    const current = await sinks.readDefaultSelection()
    if (current === undefined || current.provider !== SN_GATEWAY_PROVIDER) return ''
    const registered = await sinks.listProviderRoutes()
    for (const route of registered) {
      if (route === SN_GATEWAY_PROVIDER) continue
      const models = await sinks.listRouteModels(route)
      const model = models[0]
      if (model === undefined) continue
      await sinks.setDefaultModel(route, model, current.reasoningEffort)
      return `；默认模型已切至 ${route}/${model}`
    }
    return '；默认模型待目录恢复'
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error)
    return `；默认模型迁出未生效（${cause}），下次触发重试`
  }
}
