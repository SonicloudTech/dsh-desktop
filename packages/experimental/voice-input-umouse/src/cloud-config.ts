/**
 * SN-driven provisioning: the chat-model catalog arrives from the harness
 * backend through the phone-login session and lands through injectable sinks
 * — the route swap and the default-model selection. Recognition credentials
 * recognition tokens come solely from the login session through
 * sinicloud/token.ts (open.sign/generate). Until the session opens the model
 * half reports "not signed in" and leaves the current route untouched.
 */

import { SHENGYUN_PRODUCTION_ORIGIN } from '@deepseek-ai/dsh-phone-login'

/** One model entry of the SN-entitled catalog. */
export interface ModelInfo {
  id: string
  name?: string
  contextWindow?: number
}

/** The chat-model half of the provisioned configuration. */
export interface ModelConfig {
  models: ModelInfo[]
  baseURL: string
}

/** Provider route name the umouse bundle registers in the LLM registry. */
export const UMOUSE_PROVIDER = 'umouse'

/** Provisioning attempt ceiling per SN per run; one initial try plus retries. */
export const PROVISION_MAX_ATTEMPTS = 3

/** Delay before a retried provisioning attempt, milliseconds. */
export const PROVISION_RETRY_DELAY_MS = 30_000

/**
 * Whether one failed provisioning detail is transient enough to retry on a
 * timer: terminal causes — no session (the login transition re-runs them) and
 * an unregistered SN (only a backend fix helps) — wait for their real trigger
 * instead of burning retries.
 * @param detail - the reported failure detail.
 * @returns true when a timer retry can still succeed.
 */
export function shouldRetryProvision(detail: string): boolean {
  return !detail.startsWith('未登录') && !detail.includes('SN 未登记')
}

/** Dormant origin for the route until a session or an override names one. */
export const FALLBACK_ORIGIN = SHENGYUN_PRODUCTION_ORIGIN

/** Local overrides for the fetched catalog (cordis.yml). */
export interface FixedConfigOverrides {
  /** Replaces the fetched model catalog. */
  models?: ModelInfo[] | undefined
  /** Replaces the fetched gateway origin. */
  baseURL?: string | undefined
}

/** Landing points for provisioned values; wired to real services by the plugin. */
export interface ProvisionSinks {
  /** Swap the registered umouse route's gateway and catalog. */
  applyModelRoute(baseURL: string, models: ModelInfo[]): void
  /** Make `{provider, model}` the default selection when the rule allows. */
  setDefaultModel(provider: string, model: string): Promise<void>
}

/** Provisioning progress for one half (chat model / ASR). */
export interface ProvisionStatus {
  half: 'model'
  state: 'ok' | 'failed'
  detail: string
}

/** Consumer of provisioning progress (drives the UI status row). */
export type ProvisionReporter = (status: ProvisionStatus) => void

/**
 * Only a non-empty string override replaces the fetched value; Schemastery
 * materializes absent strings as `''`.
 * @param override - local deployment override, when configured.
 * @param fetched - service-fetched value.
 * @returns the winning value.
 */
export function pickStringOverride(override: string | undefined, fetched: string): string {
  return override !== undefined && override !== '' ? override : fetched
}

/**
 * Only a non-empty array override replaces the fetched list; Schemastery
 * materializes absent arrays as `[]`.
 * @param override - local deployment override, when configured.
 * @param fetched - service-fetched list.
 * @returns the winning list.
 */
export function pickListOverride<T>(override: T[] | undefined, fetched: T[]): T[] {
  return override !== undefined && override.length > 0 ? override : fetched
}

/**
 * Fetch the SN-entitled chat-model catalog from the harness backend. The
 * default leaves the model half dormant (`undefined` = no session or no
 * service composed); the plugin injects the phone-login-backed fetch.
 * @param sn - device serial number (ignored by the dormant default).
 * @returns the catalog and gateway origin, or undefined while unavailable.
 */
export function fetchModelConfig(sn: string): Promise<ModelConfig | undefined> {
  void sn
  return Promise.resolve(undefined)
}

/** The backend-seam fetch, injectable for tests and future swapping. */
export interface ProvisionFetches {
  /** See {@link fetchModelConfig}. */
  fetchModelConfig(sn: string): Promise<ModelConfig | undefined>
}

/** The backend-seam fetches, used unless the caller injects their own. */
export const fixedFetches: ProvisionFetches = { fetchModelConfig }

/**
 * Provision the chat-model half for one SN. A missing session keeps the
 * current route (retry follows the login transition); failures surface as
 * retryable UI state, not exceptions.
 * @param sn - device serial number that just came online.
 * @param overrides - local configuration replacing fetched values.
 * @param sinks - landing points for the route swap and the default-model selection.
 * @param report - progress consumer.
 * @param fetches - backend seam; defaults to the dormant fetch.
 */
export async function provisionForSn(
  sn: string,
  overrides: FixedConfigOverrides,
  sinks: ProvisionSinks,
  report: ProvisionReporter,
  fetches: ProvisionFetches = fixedFetches,
): Promise<void> {
  try {
    const fetched = await fetches.fetchModelConfig(sn)
    if (fetched === undefined) {
      report({ half: 'model', state: 'failed', detail: '未登录或服务不可用：保持当前模型路由' })
      return
    }
    const config: ModelConfig = {
      models: pickListOverride(overrides.models, fetched.models),
      baseURL: pickStringOverride(overrides.baseURL, fetched.baseURL),
    }
    const first = config.models[0]
    if (first === undefined) throw new Error('模型列表为空')
    sinks.applyModelRoute(config.baseURL, config.models)
    await sinks.setDefaultModel(UMOUSE_PROVIDER, first.id)
    report({ half: 'model', state: 'ok', detail: `已自动配置 · ${config.models.length} 个模型 · 默认 ${first.id}` })
  } catch (error) {
    report({ half: 'model', state: 'failed', detail: `获取失败：${error instanceof Error ? error.message : String(error)}` })
  }
}
