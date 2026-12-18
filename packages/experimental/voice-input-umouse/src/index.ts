/**
 * Voice-input orchestration for the Shengyun mouse: owns the device lock,
 * maintains the online-device table, provisions chat-model and ASR
 * configuration per SN, and tears the vendor libraries down in the
 * vendor-mandated order.
 * @module @deepseek-ai/dsh-experimental-voice-input-umouse
 */

import { join } from 'node:path'
import { homedir, tmpdir } from 'node:os'
import { writeFile } from 'node:fs/promises'
import type { Context, Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type { PhoneLoginService, PhoneLoginServicesSnapshot } from '@deepseek-ai/dsh-phone-login'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { ReasoningEffortId } from '@deepseek-ai/dsh-llm'
// Type-only: the `settings` service that persists the gateway projection into llm-pi-ai's profile entry.
import type {} from '@deepseek-ai/dsh-settings'
import { getOrCreateAnonymousUserId } from '@deepseek-ai/dsh-anonymous-user-id'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { loadScreentool, loadTyper, loadUmouse, screentoolHelperPath } from '@deepseek-ai/dsh-experimental-device-sdk'
import {
  FALLBACK_ORIGIN, pickListOverride, pickStringOverride, provisionForSn,
  shouldRetryProvision, PROVISION_MAX_ATTEMPTS, PROVISION_RETRY_DELAY_MS,
  type FixedConfigOverrides, type ProvisionFetches, type ProvisionSinks,
} from './cloud-config'
import { VoiceAgent, type DevicePrefs } from './agent.ts'
import { MouseDeviceTable, startGhostRescan } from './device'
import { acquireDeviceLock } from './lock'
import type { AsrSession, AsrSessionFactory } from './asr-session.ts'
import { ActiveVoiceMouseService } from './mouse-service'
import { SiniCloudTokenClient } from './sinicloud/token.ts'
import { SiniCloudTranslateClient } from './sinicloud/translate.ts'
import { SiniCloudAsrPool } from './sinicloud/asr-pool.ts'
import { DEFAULT_STREAM_URL, LANG_LANID, SiniCloudAsrSession, type AsrSessionEvent } from './sinicloud/stream-asr.ts'
import type { VoiceMouseState, VoiceMouseTextSelection } from './mouse-service'
import { createVoiceLiveTracker, type VoiceBubblePosition } from './voice-live.ts'
import { TyperHandle, bootSuspendsTyper, type TyperSwapResult } from './typer-handle.ts'
import { ScreenToolController } from './screentool.ts'
import { registerUmouseProvider } from './umouse-provider'
import {
  DEFAULT_SN_GATEWAY_EXCLUDE, gatewayProfileFingerprint, LLM_PI_AI_ENTRY, projectSnGatewayRoute, removeSnGatewayRoute,
  SN_GATEWAY_CREDENTIAL, SN_GATEWAY_PROVIDER,
  type SnGatewaySinks, type SnGatewayStatus,
} from './sn-gateway-projection'
import { shutdownVendor } from './shutdown'

export { acquireDeviceLock } from './lock'
export type { DeviceLockHandle, DeviceLockInternals } from './lock'
export { VoiceAgent } from './agent'
export type { AgentKey, DevicePrefs, MKeyAction, VoiceAgentCallbacks, VoiceAgentOptions, VoiceKey } from './agent'
export { MouseDeviceTable, isRealSn } from './device'
export type { DeviceEntry, DeviceTableCallbacks, DeviceTableOptions, DeviceWarning } from './device'
export {
  fetchModelConfig, pickListOverride, pickStringOverride, provisionForSn,
  FALLBACK_ORIGIN, UMOUSE_PROVIDER,
} from './cloud-config'
export type {
  FixedConfigOverrides, ModelConfig, ModelInfo, ProvisionFetches,
  ProvisionReporter, ProvisionSinks, ProvisionStatus,
} from './cloud-config'
export { registerUmouseProvider } from './umouse-provider'
export type { UmouseRouteHandle, UmouseRouteState } from './umouse-provider'
export {
  DEFAULT_SN_GATEWAY_EXCLUDE, LLM_PI_AI_ENTRY, projectSnGateway, removeSnGatewayRoute,
  SN_GATEWAY_CREDENTIAL, SN_GATEWAY_PROVIDER,
} from './sn-gateway-projection'
export type { SnGatewayCatalogRow, SnGatewayEfforts, SnGatewayProfile, SnGatewayRow, SnGatewaySinks, SnGatewayStatus } from './sn-gateway-projection'
export type { AsrSession, AsrSessionState, AsrStartParams, AsrSessionFactory } from './asr-session.ts'
export { SiniCloudTokenClient } from './sinicloud/token.ts'
export type { SiniCloudToken } from './sinicloud/token.ts'
export { DEFAULT_STREAM_URL, SiniCloudAsrSession } from './sinicloud/stream-asr.ts'
export { ActiveVoiceMouseService, VoiceMouseService } from './mouse-service'
export type { VoiceMouseDevice, VoiceMouseSnapshot, VoiceMouseState, VoiceMouseStatus } from './mouse-service'
export type { VoiceBubblePosition, VoiceMouseVoice, VoiceMouseVoicePhase } from './voice-live.ts'
export { shutdownVendor } from './shutdown'
export type { ShutdownInternals, ShutdownTargets } from './shutdown'

/** Cordis plugin identity. */
export const name = 'experimental-voice-input-umouse'

/** The LLM runtime serves translation-key calls; the default-model service supplies the route. */
export const inject = ['llm', 'agentDefaultModel']

/**
 * Diagnostics switch: `DSH_UMOUSE_VERBOSE=1` mirrors every plugin log line to
 * the process console. Shipped compositions carry no console logger, so this
 * is the only visible channel during real-device smoke runs.
 */
const verbose = process.env.DSH_UMOUSE_VERBOSE === '1'

/** Deployment-level configuration; user-editable fields are volatile and land through the settings service. */
export interface Config {
  /** DPI value → firmware gear byte; keys not listed cannot be set. */
  dpiMap: Record<number, number>
  /** Same-model device cap (1–8). */
  deviceLimit: number
  /** Local override replacing the placeholder chat-model catalog. */
  models?: Array<{
    /** Wire model id under the provisioned gateway. */
    id: string
    /** Selector label; defaults to the id. */
    name?: string
  }>
  /** How the Shengyun SN catalog reaches the model picker; deployment-level. */
  snModels: 'off' | 'route' | 'gateway'
  /** Catalog ids the gateway projection excludes; chat-rejected dedicated models. */
  snGatewayExclude: string[]
  /** Per-request output ceiling the projected gateway card requests; the upstream may clamp lower. */
  snGatewayMaxTokens: number
  /** Local override replacing the placeholder chat key. */
  apiKey?: string
  /** Local override replacing the placeholder gateway base URL. */
  baseURL?: string
  /** Recognition language for voice sessions; user-editable, read at session start. */
  language: Volatile<string | undefined>
  /** Accent for voice sessions; deployment-level (not user-editable). */
  accent?: string
  /** Translation source language (fromlan); user-editable, read per translation. */
  translationSource: Volatile<string | undefined>
  /** Translation target language (tolan); user-editable, read per translation. */
  translationTarget: Volatile<string | undefined>
  /** M-index → action; user-editable, read per M-key event. */
  keyBindings: Volatile<Record<number, string> | undefined>
  /** Link URL for the M-key `link` action; user-editable, devices override it. */
  mKeyLinkTarget: Volatile<string | undefined>
  /** Auto-save directory for converted Word documents; empty keeps the default. */
  wordSaveDir: Volatile<string | undefined>
  /** Voice-bubble parking spot ('bottom-right' | 'bottom-center'); user-editable, read per snapshot. */
  bubblePosition: Volatile<string | undefined>
  /** Text-selection (划词) master switch; user-editable, unset reads as on. */
  textSelectionEnabled: Volatile<boolean | undefined>
  /** Text-selection direction mode ('auto' | 'pinned'); user-editable. */
  textSelectionMode: Volatile<string | undefined>
  /** Pinned 划词 source language ('auto' allowed); user-editable. */
  textSelectionPinnedFrom: Volatile<string | undefined>
  /** Pinned 划词 target language; user-editable. */
  textSelectionTranslationTo: Volatile<string | undefined>
  /** Translate immediately on selection, skipping the toolbar; user-editable. */
  textSelectionAutoTranslate: Volatile<boolean | undefined>
  /** Per-SN preference overrides; missing fields fall through to the global fields above. */
  devicePrefs: Volatile<Record<string, DevicePrefs> | undefined>
}

/** Validate deployment-level options with the channel firmware's verified DPI gears; volatile fields are user-editable settings. */
export const Config = z.object({
  dpiMap: z.object({
    800: z.number().default(21),
    1200: z.number().default(32),
    1600: z.number().default(42),
    2400: z.number().default(63),
  }).description('DPI 档位到固件字节的映射（渠道固件已验证的四档；新增档位时同步补字节）'),
  deviceLimit: z.number().min(1).max(8).step(1).default(8).description('同型号同时接入设备数上限'),
  models: z.array(z.object({ id: z.string(), name: z.string() })).description('本地覆盖的模型列表'),
  snModels: z.union(['off', 'route', 'gateway']).default('off').description('声云目录加载方式（off 不加载；route 走 umouse 网关路由并接管默认模型；gateway 投影为 pi-ai 声云直连卡，登录令牌作密钥，需设备在目录内）'),
  snGatewayExclude: z.array(z.string()).default([...DEFAULT_SN_GATEWAY_EXCLUDE]).description('gateway 投影剔除的模型 id（网关拒绝对话的专用模型，默认剔除 qwen3-tts-flash-realtime）'),
  snGatewayMaxTokens: z.number().step(1).min(1).default(131072).description('gateway 投影卡的单次输出上限请求值（思考与正文共享；上游可能钳制到更低）'),
  apiKey: z.string().role('secret').description('本地覆盖的模型对话 key'),
  baseURL: z.string().description('本地覆盖的模型网关地址'),
  language: z.string().volatile().description('识别语言（文档语言代码 zh/en 等，用户可改）'),
  accent: z.string().description('口音（mandarin 等，部署级）'),
  keyBindings: z.dict(String).volatile().description('M 键动作映射（键为 M 序号，用户可改）'),
  mKeyLinkTarget: z.string().volatile().description('M 键链接动作的网址（http/https；设备未覆盖时的全局回落值）'),
  wordSaveDir: z.string().volatile().description('Word 转换自动保存目录（绝对路径；空=默认「下载/DSH截图文档」）'),
  bubblePosition: z.string().volatile().description('语音气泡位置（bottom-right 屏幕右下角 / bottom-center 底部居中，用户可改）'),
  translationSource: z.string().volatile().description('翻译源语言 fromlan（文档语言代码，默认 zh，用户可改）'),
  translationTarget: z.string().volatile().description('翻译目标语言 tolan（文档语言代码，默认 en，用户可改）'),
  textSelectionEnabled: z.boolean().volatile().description('划词翻译总开关（app 级；缺省开启，未登录或平台不支持时轮询不启动）'),
  textSelectionMode: z.string().volatile().description('划词方向模式（auto=按系统语言自动 / pinned=固定方向，用户可改）'),
  textSelectionPinnedFrom: z.string().volatile().description('划词固定源语言（文档语言代码，auto=按检测，用户可改）'),
  textSelectionTranslationTo: z.string().volatile().description('划词固定目标语言（文档语言代码，用户可改）'),
  textSelectionAutoTranslate: z.boolean().volatile().description('划选后自动翻译（跳过工具条，默认关，用户可改）'),
  devicePrefs: z.dict(z.object({
    language: z.string().default('zh'),
    translationSource: z.string().default('zh'),
    translationTarget: z.string().default('en'),
    punctuate: z.boolean().default(true),
    speechKeyMode: z.string().default('input'),
    aiKeyAction: z.string().default('chat'),
    keyBindings: z.dict(String).default({}),
    mKeyLinkTarget: z.string().default(''),
    dpi: z.number(),
  })).volatile().description('每设备偏好覆盖（键为 SN；未列字段回退全局默认）'),
})

/** Lock file location: the product home (`~/.syh` packaged), shared across profile runs. */
function lockPath(): string {
  return join(resolveDshHome(), 'umouse.lock')
}

/** Render a cordis printf format with its arguments for the console mirror. */
function render(format: string, args: unknown[]): string {
  let i = 0
  return format.replace(/%s/gu, () => String(args[i++]))
}

/**
 * Boot the device stack: lock, load libraries, track devices, provision per SN.
 * Off-win32 hosts stay inert with a log line. The device lock is retried every
 * {@link LOCK_RETRY_MS} instead of failing terminally: a live owner keeps
 * winning until it exits, while a crashed owner's corrupt lock becomes
 * takeable once its file ages past the lock's stale window; payload corruption
 * in the loaded libraries fails loud through the device-sdk loaders.
 * @param ctx - plugin context carrying the effect lifetime.
 */
export function apply(ctx: Context, config: Config): void {
  const vInfo = (fmt: string, ...args: unknown[]) => { ctx.logger.info(fmt, ...args); if (verbose) console.info(render(fmt, args)) }
  // The desktop host forwards only stdout; console.warn/error ride stderr into
  // an in-memory crash buffer, so the verbose channel prints everything on
  // stdout to stay diagnosable in packaged runs.
  const vWarn = (fmt: string, ...args: unknown[]) => { ctx.logger.warn(fmt, ...args); if (verbose) console.info(`[warn] ${render(fmt, args)}`) }
  const vError = (fmt: string, ...args: unknown[]) => { ctx.logger.error(fmt, ...args); if (verbose) console.info(`[error] ${render(fmt, args)}`) }
  // Lock decisions mirror to stdout unconditionally: an inert device stack
  // with no visible cause costs a full diagnostic session in packaged runs.
  const aInfo = (fmt: string, ...args: unknown[]) => { ctx.logger.info(fmt, ...args); console.info(render(fmt, args)) }
  if (process.platform !== 'win32' && process.platform !== 'darwin') {
    vInfo('voice-input-umouse: unsupported platform %s, staying inert', process.platform)
    return
  }
  // A desktop host spawns the profile's `dsh web` server as a grandchild under
  // DSH_UMOUSE_INERT; that server must not race the host for the device lock.
  // The host itself also carries the marker but is exempted by its entry
  // script — Electron's RUN_AS_NODE consumes `--expose-internals` before
  // process.argv, so the flag cannot be read in-process — and a plain
  // `dsh --profile web` run never sets the marker, so browser-dev keeps the
  // device.
  const hostEntry = process.argv[1] ?? ''
  if (process.env.DSH_UMOUSE_INERT === '1' && !hostEntry.includes('dsh-desktop-host')) {
    aInfo('voice-input-umouse: desktop-spawned web server; device stack inert (host owns the lock)')
    return
  }
  const beginStack = (): boolean => {
    const lock = acquireDeviceLock(lockPath())
    if (lock === null) return false
    ctx.effect(() => () => { lock.release() })
    aInfo('voice-input-umouse: device stack starting (pid %s)', String(process.pid))
    startDeviceStack(ctx, config, vInfo, vWarn, vError)
    return true
  }
  if (beginStack()) return
  aInfo('voice-input-umouse: device lock unavailable (held or unreadable); retrying every %s ms', String(LOCK_RETRY_MS))
  const retry = setInterval(() => { if (beginStack()) clearInterval(retry) }, LOCK_RETRY_MS)
  retry.unref?.()
  ctx.effect(() => () => { clearInterval(retry) }, 'voice-input-umouse: lock retry timer')
}

/** Delay between device-lock acquisition attempts while the lock is unavailable. */
const LOCK_RETRY_MS = 5_000

/** Verbose-channel sink signature shared by {@link apply} and {@link startDeviceStack}. */
type VLog = (fmt: string, ...args: unknown[]) => void

/**
 * Start the device stack under an already-acquired lock: load libraries, track
 * devices, provision per SN.
 * @param ctx - plugin context carrying the effect lifetime.
 */
function startDeviceStack(ctx: Context, config: Config, vInfo: VLog, vWarn: VLog, vError: VLog): void {
  const { UMouseSdk } = loadUmouse()
  const { Typer } = loadTyper()
  const sdk = new UMouseSdk()
  const bootedTyper = new Typer()
  // The vendor dylib pins the first `typer_probe` verdict for the whole process
  // lifetime on macOS — and init() probes internally when no caps exist, so a
  // stack booted while Accessibility was not granted must not initialize the
  // typer at all: an untrusted evaluation would cost a host restart after the
  // grant. The desktop shell reports its live boot-time trust read through
  // DSH_AX_TRUSTED ('0' only when the main process read untrusted at spawn);
  // an absent or '1' signal — plain hosts, dev runs, non-darwin — keeps the
  // boot-time init and today's behavior.
  const axDeniedAtBoot = bootSuspendsTyper(process.platform, process.env)
  if (axDeniedAtBoot) {
    vInfo('voice-input-umouse: ax trust missing at boot (DSH_AX_TRUSTED=0); typer suspended until the grant')
  } else {
    bootedTyper.init()
  }
  // The handle lets an Accessibility-grant recovery swap the vendor instance in
  // place — a committed swap is also what lifts the suspension, because its
  // gate probe is the process's first trust evaluation, made on the granted
  // side. The vendor shutdown path always targets whatever instance is current.
  const typer = new TyperHandle(bootedTyper, { suspended: axDeniedAtBoot })
  ctx.effect(function* () {
    yield async () => {
      await shutdownVendor({ umouse: sdk, typer: typer.instance })
    }
  }, 'voice-input-umouse.vendor-shutdown')

  // SiniCloud recognition credentials resolve service-first: the SN-driven
  // seam may swap them in when a device reports; a ready local override comes
  // next; the hardcoded deployment credentials are the fallback independent
  // of configuration-layer state. The login session's open-platform voice
  // token takes priority per fetch when present, leaving the local exchange
  // as the no-session fallback.
  const userId = String(getOrCreateAnonymousUserId())
  const tokenClient = new SiniCloudTokenClient({
    asrTokenProvider: async () => {
      const grant = await phoneLogin()?.getAsrToken()
      if (grant === undefined) return undefined
      return { token: grant.token, expiresAtMs: grant.expiresAt }
    },
  })
  const asrClients = {
    pool: new SiniCloudAsrPool(tokenClient, userId, DEFAULT_STREAM_URL),
    createSession: (): AsrSession => new SiniCloudAsrSession(tokenClient, userId, undefined, DEFAULT_STREAM_URL, undefined),
  }
  // The session's resilience events are the only visibility into self-healing
  // that the state machine deliberately keeps silent from the agent.
  const onSessionEvent = (event: AsrSessionEvent): void => {
    vInfo('voice-input-umouse: asr session %s', event)
  }
  asrClients.createSession = (): AsrSession =>
    new SiniCloudAsrSession(tokenClient, userId, undefined, DEFAULT_STREAM_URL, asrClients.pool, onSessionEvent)
  ctx.effect(() => () => { asrClients.pool.dispose() }, 'voice-input-umouse: asr standby pool')
  const createAsrSession: AsrSessionFactory = () => asrClients.createSession()

  // 划词翻译：同一 token 走文本翻译端点；快照逐次读偏好（改设置即时生效，
  // 不经 changed() —— 桌面 50ms 探针与客户端表单各自自持读取）。
  const translateClient = new SiniCloudTranslateClient({ tokenClient, userId, fetchFn: fetch })
  const textSelectionOf = (): VoiceMouseTextSelection => {
    const phone = phoneLogin()
    return {
      // Windows MVP 起步；mac-input-api 落地后 darwin 同步放开。
      supported: process.platform === 'win32' || process.platform === 'darwin',
      enabled: config.textSelectionEnabled.get() ?? true,
      autoTranslate: config.textSelectionAutoTranslate.get() ?? false,
      signedIn: phone !== undefined && phone.getState().session !== null,
      mode: config.textSelectionMode.get() === 'pinned' ? 'pinned' : 'auto',
      pinnedFrom: config.textSelectionPinnedFrom.get() ?? 'auto',
      translationTo: config.textSelectionTranslationTo.get() ?? '',
    }
  }

  const overrides: FixedConfigOverrides = {
    models: config.models,
    baseURL: config.baseURL,
  }
  // The phone-login service is absent in profiles without the login gate, so
  // every read resolves through a getter and degrades to "not signed in".
  const phoneLogin = (): PhoneLoginService | undefined => ctx.get('phoneLogin')
  // Chat requests authenticate with the login session's bearer token; a
  // deployment-configured key overrides it for gateway testing.
  const bearerToken = async (): Promise<string | undefined> => {
    if (config.apiKey !== undefined && config.apiKey !== '') return config.apiKey
    return await phoneLogin()?.accessToken()
  }
  // The umouse route serves chat-model calls through the harness gateway; its
  // facts swap in place when per-SN provisioning lands.
  const route = registerUmouseProvider(ctx, {
    origin: pickStringOverride(config.baseURL, phoneLogin()?.harnessOrigin() ?? FALLBACK_ORIGIN),
    models: pickListOverride(config.models, []),
  }, bearerToken)
  const sinks: ProvisionSinks = {
    applyModelRoute: (baseURL, models) => { route.update(baseURL, models) },
    setDefaultModel: (provider, model) => ctx.agentDefaultModel.saveSelection({ provider, model }),
  }
  const loginFetches: ProvisionFetches = {
    fetchModelConfig: async (sn) => {
      const service = phoneLogin()
      if (service === undefined) return undefined
      const result = await service.getSnModels([sn])
      if (result.ok) {
        return {
          models: result.models.map(model => ({ id: model.id, name: model.name })),
          baseURL: service.harnessOrigin(),
        }
      }
      if (result.reason === 'no-session') return undefined
      if (result.reason === 'sn-invalid') throw new Error(`SN 未登记（${sn}）`)
      if (result.reason === 'expired') throw new Error('登录令牌已失效，等待续期后重试')
      throw new Error('网络不可达')
    },
  }

  // The gateway projection writes through the same settings and credential
  // services a user-edited provider card goes through, so llm-pi-ai re-reads
  // the projection live; it owns exactly the one providers key and the one
  // credential reference named in sn-gateway-projection. The default-model
  // heal writes through agentDefaultModel, the service route-mode
  // provisioning already uses.
  // Fingerprint of the last written gateway profile: a reconnect re-projects
  // the retained catalog unchanged, and rewriting an identical profile
  // rebuilds the pi-ai route — the rebuild window kills every in-flight turn
  // riding it. An unchanged fingerprint skips the write; dropping the card
  // clears it so the next projection rebuilds.
  let writtenGatewayProfile: string | undefined
  const gatewaySinks: SnGatewaySinks = {
    accessToken: async () => await phoneLogin()?.accessToken(),
    getSnModels: async (sns) => {
      const service = phoneLogin()
      if (service === undefined) return { ok: false, reason: 'no-session' }
      const result = await service.getSnModels(sns)
      // Diagnostic: one-line raw row dump to confirm the wire's contextWindow field.
      if (result.ok) vInfo('voice-input-umouse: [diag] catalog rows: %s', JSON.stringify(result.models.map(r => ({ id: r.id, cw: (r as { contextLength?: number }).contextLength ?? -1, keys: Object.keys(r).filter(k => k.toLowerCase().includes('context')).join(',') }))))
      return result
    },
    putProfile: async (profile) => {
      const settings = ctx.get('settings')
      if (settings === undefined) throw new Error('settings 服务不可用，无法投影声云网关卡')
      const fingerprint = gatewayProfileFingerprint(profile)
      if (fingerprint === writtenGatewayProfile) {
        // The retained catalog re-projected unchanged (a reconnect); rewriting
        // would rebuild the route and kill in-flight turns, so the write is
        // skipped and the running tasks keep their route.
        vInfo('voice-input-umouse: [gateway] 目录未变化，跳过路由重写')
        return
      }
      await settings.update(LLM_PI_AI_ENTRY, { providers: { [SN_GATEWAY_PROVIDER]: profile } })
      writtenGatewayProfile = fingerprint
      // Diagnostic: verify the route registered after the volatile write.
      const routes = ctx.llm.listProviders().map(row => row.id)
      const found = routes.includes(SN_GATEWAY_PROVIDER)
      vInfo('voice-input-umouse: [diag] putProfile done; sn-gateway registered=%s routes=[%s]', String(found), routes.join(','))
      if (!found) {
        // Give the loader a tick to emit the volatile update and re-register.
        await new Promise((resolve) => { setTimeout(resolve, 500) })
        const retryRoutes = ctx.llm.listProviders().map(row => row.id)
        vInfo('voice-input-umouse: [diag] after 500ms retry; sn-gateway registered=%s routes=[%s]',
          String(retryRoutes.includes(SN_GATEWAY_PROVIDER)), retryRoutes.join(','))
      }
    },
    dropProfile: async () => {
      const settings = ctx.get('settings')
      if (settings === undefined) throw new Error('settings 服务不可用，无法移除声云网关卡')
      await settings.mutate(LLM_PI_AI_ENTRY, [{ op: 'unset', path: ['providers', SN_GATEWAY_PROVIDER] }])
      writtenGatewayProfile = undefined
    },
    readDefaultSelection: () => Promise.resolve(ctx.agentDefaultModel.currentSelection()),
    listProviderRoutes: () => Promise.resolve(ctx.llm.listProviders().map(row => row.id)),
    listRouteModels: async provider => (await ctx.llm.listModels(provider)).map(row => row.id),
    setDefaultModel: async (provider, model, reasoningEffort) => {
      await ctx.agentDefaultModel.saveSelection({
        provider,
        model,
        ...reasoningEffort === undefined ? {} : { reasoningEffort: ReasoningEffortId(reasoningEffort) },
      })
      // saveSelection no-ops silently where no config editor runs; surface a
      // mismatch instead of letting the heal report success it never wrote.
      const after = ctx.agentDefaultModel.currentSelection()
      if (after.provider !== provider || after.model !== model) {
        vWarn('voice-input-umouse: [gateway] 默认模型写入未生效（%s/%s）', provider, model)
      }
    },
    setCredential: async (token) => {
      const credentials = ctx.get('credentials')
      if (credentials === undefined) return false
      await credentials.set(credentialRef(SN_GATEWAY_CREDENTIAL), token)
      return true
    },
    unsetCredential: async () => {
      const credentials = ctx.get('credentials')
      if (credentials === undefined) return false
      await credentials.unset(credentialRef(SN_GATEWAY_CREDENTIAL))
      return true
    },
  }
  const reportGateway = (status: SnGatewayStatus): void => {
    if (status.state === 'ok' || status.state === 'dropped') vInfo('voice-input-umouse: [gateway] %s', status.detail)
    else vWarn('voice-input-umouse: [gateway] %s', status.detail)
  }
  // The whole-set gateway refresh: every arrival/removal/login transition lands
  // here, the leading edge waits out the debounce so a plug-in burst becomes
  // one request, an in-flight run queues a trailing rerun, and the run reads
  // the live SN snapshot at execution time — never at schedule time.
  let gatewayTimer: ReturnType<typeof setTimeout> | undefined
  let gatewayInFlight = false
  let gatewayQueued = false
  const runGatewayProjection = (): void => {
    gatewayInFlight = true
    const sns = onlineSns()
    // Sessions are memory-only, so a launch starts signed out: a card the
    // previous run persisted would keep its token usable before the first
    // login. Sign-out still removes the card; a login re-projects through
    // the session-bearing watch fire.
    const signedOut = phoneLogin()?.getState().session === null
    // All devices offline is a local radio fact, not a catalog fact: the
    // gateway bills the login token and never sees device presence, so a
    // running task must survive a sleeping mouse. Retain the last projection
    // without a fetch or a removal; the first reconnect, a sign-out, or
    // another session-bearing fire re-runs this against live state. A queued
    // rerun would only re-enter this branch, so it is dropped — every state
    // change that matters schedules its own refresh.
    if (!signedOut && sns.length === 0) {
      gatewayInFlight = false
      gatewayQueued = false
      vInfo('voice-input-umouse: [gateway] devices offline; retaining last catalog')
      return
    }
    const run = signedOut
      ? removeSnGatewayRoute(gatewaySinks)
      : projectSnGatewayRoute(sns, config.snGatewayExclude, config.snGatewayMaxTokens, gatewaySinks)
    void run.then(reportGateway)
      .catch((error: unknown) => { vError('voice-input-umouse: [gateway] projection crashed: %s', error) })
      .finally(() => {
        gatewayInFlight = false
        if (gatewayQueued) {
          gatewayQueued = false
          scheduleGatewayRefresh(0)
        }
      })
  }
  const scheduleGatewayRefresh = (delayMs: number): void => {
    if (gatewayInFlight) {
      gatewayQueued = true
      return
    }
    if (gatewayTimer !== undefined) clearTimeout(gatewayTimer)
    gatewayTimer = setTimeout(() => {
      gatewayTimer = undefined
      runGatewayProjection()
    }, delayMs)
  }
  ctx.effect(() => () => {
    if (gatewayTimer !== undefined) clearTimeout(gatewayTimer)
  }, 'voice-input-umouse: gateway refresh debounce')
  const dropGatewayProjection = (): void => {
    scheduleGatewayRefresh(0)
  }

  const voiceMouseState: VoiceMouseState = {
    devices: [],
    provisioning: [],
    dpiOptions: Object.keys(config.dpiMap).map(Number).sort((a, b) => a - b),
    voice: { phase: 'idle', seq: 0, mode: 'typing', interim: '', finalText: '', sourceText: '', position: 'bottom-right', permissionDenied: false },
    // Deliberately absent: no startup verdict exists to seed. Probing here
    // would poison this process's AX cache before the user has granted; the
    // projection stays `undefined` ("not yet evaluated") until the desktop
    // asks for the first verdict after its own trust read is already true.
  }
  const bubblePositionOf = (): VoiceBubblePosition =>
    config.bubblePosition.get() === 'bottom-center' ? 'bottom-center' : 'bottom-right'
  // The agent is constructed after the service below, while the typer swap's
  // idle gate closes over it here; a probe racing that constructor reads this
  // reference instead. Before the agent exists nothing can hold an utterance
  // (the handle already exists and forwards to whatever instance it holds), so
  // defaulting to idle keeps an early swap safe.
  const agentRef: { current: VoiceAgent | undefined } = { current: undefined }
  const voiceMouse = new ActiveVoiceMouseService(ctx, voiceMouseState, (sn, dpi) => {
    const level = config.dpiMap[dpi]
    if (level === undefined) {
      throw new Error(`固件不支持 DPI ${dpi}（可用档位：${Object.keys(config.dpiMap).map(Number).sort((a, b) => a - b).join('/')}）`)
    }
    const device = voiceMouseState.devices.find(row => row.sn === sn)
    if (device === undefined) throw new Error(`设备 ${sn} 不在线`)
    const rc = sdk.setDpi(level, device.id)
    if (rc !== 1) throw new Error(`DPI 下发失败（设备 ${sn} 写入通道失败）`)
  }, bubblePositionOf, () => {
    // The vendor probe is a pure capability query (verified: repeated probes
    // inject no keystrokes), so the desktop's permission-closure loop may call
    // it freely — except while suspended: a suspended stack must not evaluate
    // trust at all (see startDeviceStack), and injection is denied by
    // construction anyway. `changed()` rides inside reprobeInjection.
    if (typer.isSuspended) return false
    try {
      return typer.instance.probe().input_permitted ? true : false
    } catch {
      return undefined
    }
  }, (): TyperSwapResult => {
    // In-place injection recovery: swap the vendor instance under the same
    // host process — the BLE stack, sessions, and login stay untouched. The
    // gate refuses while an utterance is live and only commits a candidate
    // whose fresh probe permits injection. Idleness asks the agent's session
    // state, not the bubble projection: the projection parks at `finished`
    // after every session (its `idle` exists only before the first press),
    // so gating on it would refuse the swap forever after any utterance.
    return typer.swap(
      () => {
        const candidate = new Typer()
        candidate.probe()
        return candidate
      },
      () => agentRef.current?.isIdle() ?? true,
      candidate => candidate.probe().input_permitted === 1,
    )
  }, textSelectionOf, (text, from, to) => translateClient.translate({ text, from, to }))
  const voiceLive = createVoiceLiveTracker(() =>{  voiceMouse.changed() })
  voiceMouseState.voice = voiceLive.voice
  ctx.effect(() => () =>{  voiceLive.dispose() }, 'voice-input-umouse: voice-live tracker')
  /** Monotonic AI-intent sequence; consumers dedupe on it across snapshots. */
  let aiIntentSeq = 0
  /** Monotonic AI-press wake sequence; consumers dedupe on it across snapshots. */
  let aiWakeSeq = 0
  // Publish a zero wake baseline at startup: the desktop poll adopts it
  // before any press, so the first real press (seq 1) wakes immediately.
  // `at: 0` marks a non-press frame — freshness windows skip it.
  voiceMouseState.aiWake = { seq: 0, at: 0 }
  /** Monotonic M-key link sequence; consumers dedupe on it across snapshots. */
  let linkWakeSeq = 0
  // Same zero-baseline contract as the AI-key wake: the desktop poll adopts it
  // before any press, and `at: 0` marks a non-press frame.
  voiceMouseState.linkWake = { seq: 0, at: 0, url: '' }

  // ScreenTool capture stack: an optional payload beside the mouse stack — a
  // missing or unreadable library degrades to one error line (the mouse stack
  // must boot without it), and every screenshot press then fails loud through
  // the agent's default capture surface returning NOT_CONNECTED.
  let startCapture: ((trigger: string) => number) | undefined
  if (process.platform === 'win32' || process.platform === 'darwin') {
    try {
      const { ScreenTool: ScreenToolBinding } = loadScreentool()
      /** Monotonic word/notice sequences; consumers dedupe across snapshots. */
      let wordSeq = 0
      let noticeSeq = 0
      const publishWord = (phase: 'converting' | 'done' | 'failed', fields: {
        path?: string
        filename?: string
        saveDir?: string
        code?: string
      } = {}): void => {
        wordSeq += 1
        voiceMouseState.wordProgress = { seq: wordSeq, at: Date.now(), phase, ...fields }
        voiceMouse.changed()
      }
      const publishNotice = (kind: 'signin-required' | 'helper-failed' | 'screen-permission-required'): void => {
        noticeSeq += 1
        voiceMouseState.notice = { seq: noticeSeq, at: Date.now(), kind }
        voiceMouse.changed()
      }
      /** Effective auto-save directory; empty stored preference keeps the default. */
      const wordSaveDir = (): string => {
        const stored = config.wordSaveDir.get()
        return stored !== undefined && stored !== '' ? stored : join(homedir(), 'Downloads', 'DSH截图文档')
      }
      /** The fetched cloud-service snapshot; the helper gets it on every connect. */
      let servicesSnapshot: PhoneLoginServicesSnapshot | undefined
      /** Connection generation for the epoch guard: fetch results a sign-out or a newer fetch superseded are dropped. */
      let servicesEpoch = 0
      let helperConnected = false
      let servicesRetryTimer: ReturnType<typeof setTimeout> | undefined
      let servicesRetryAttempt = 0
      const SERVICES_RETRY_MS: readonly number[] = [30_000, 60_000, 300_000]
      const stopServicesRetry = (): void => {
        if (servicesRetryTimer !== undefined) clearTimeout(servicesRetryTimer)
        servicesRetryTimer = undefined
        servicesRetryAttempt = 0
      }
      const capture = new ScreenToolController({
        sct: new ScreenToolBinding(),
        helperPath: screentoolHelperPath(),
        // The host runs as the Electron executable in Node mode, so its own
        // path reuses the application's embedded icon for the helper windows.
        iconPath: process.execPath,
        log: (level, message) => {
          if (level === 0) vInfo('voice-input-umouse: %s', message)
          else if (level === 1) vWarn('voice-input-umouse: %s', message)
          else vError('voice-input-umouse: %s', message)
        },
        // Product policy: capture is an account feature, so the same login
        // fact the text-selection projection reports gates every press.
        canCapture: () => {
          const phone = phoneLogin()
          if (phone !== undefined && phone.getState().session !== null) return undefined
          publishNotice('signin-required')
          return '未登录'
        },
        // Handler discipline: the trampoline thread is behind every dispatch —
        // heavy work (the temp-file write) moves to the event loop first.
        onHostEvent: (event) => {
          switch (event.kind) {
            case 'connected': {
              helperConnected = true
              // The SDK caches nothing: every (re)connect re-sends the current
              // snapshot, or fetches one first when none exists yet.
              if (servicesSnapshot !== undefined) deliverServices()
              else refreshServices('connect')
              return
            }
            case 'services-changed':
              vInfo('voice-input-umouse: [sct] 服务回执 ocr=%s translate=%s word=%s',
                String(event.services.ocr), String(event.services.translate), String(event.services.word))
              return
            case 'disconnected':
              // A dead helper abandons an in-flight conversion without a
              // word_failed; fail it here so the card and the quit guard settle,
              // and hold service delivery until the next connected receipt.
              helperConnected = false
              if (voiceMouseState.wordProgress?.phase === 'converting') {
                publishWord('failed', { code: 'helper-disconnected' })
              }
              return
            case 'service-auth-expired':
              refreshServices('auth-expired')
              return
            case 'word-started':
              publishWord('converting')
              return
            case 'word-result':
              setImmediate(() => { void landWordResult(event.filename, event.payload) })
              return
            case 'word-failed':
              publishWord('failed', { code: event.code })
              return
            case 'connect-failed':
              publishNotice('helper-failed')
              return
            case 'capture-error':
              if (event.code === 'permission_screen_required') publishNotice('screen-permission-required')
              return
            case 'permission-state':
              // Darwin-only projection: the field's absence is the platform
              // gate every consumer reads, so other platforms never see it.
              if (process.platform === 'darwin') {
                voiceMouseState.screenRecordingPermitted = event.screen
                voiceMouse.changed()
              }
              return
            default:
              return
          }
        },
      })
      const deliverServices = (): void => {
        if (!helperConnected) return
        // Red line: the JSON carries tokens — it goes to the helper and nowhere else.
        const rc = capture.setConfig(JSON.stringify({ services: servicesSnapshot ?? {} }))
        if (rc !== 0) vWarn('voice-input-umouse: [sct] 服务配置下发失败（%s）', String(rc))
      }
      /**
       * Fetch the services snapshot (epoch-guarded): a sign-out or a newer
       * fetch superseding this one drops the result. Failure backs off while
       * a session stays open and undelivered.
       */
      const refreshServices = (reason: string): void => {
        const phone = phoneLogin()
        if (phone === undefined || phone.getState().session === null) return
        const epoch = servicesEpoch
        vInfo('voice-input-umouse: [sct] 取链（%s）', reason)
        void phone.getServicesConfig().then((result) => {
          if (epoch !== servicesEpoch) return
          if (result.ok !== true) {
            // no-session means the session closed mid-fetch: the sign-out path
            // already owns the clearing; anything else backs off.
            if (result.reason === 'no-session') return
            vWarn('voice-input-umouse: [sct] 取链失败（%s），退避重试', result.reason)
            scheduleServicesRetry()
            return
          }
          stopServicesRetry()
          servicesSnapshot = result.services
          deliverServices()
        }).catch((error: unknown) => {
          vError('voice-input-umouse: [sct] 取链崩溃：%s', error instanceof Error ? error.message : String(error))
          if (epoch === servicesEpoch) scheduleServicesRetry()
        })
      }
      const scheduleServicesRetry = (): void => {
        if (servicesRetryTimer !== undefined) return
        const delay = SERVICES_RETRY_MS[Math.min(servicesRetryAttempt, SERVICES_RETRY_MS.length - 1)]
        servicesRetryAttempt += 1
        servicesRetryTimer = setTimeout(() => {
          servicesRetryTimer = undefined
          refreshServices('retry')
        }, delay)
      }
      /** Write one finished DOCX to the temp area, then publish the done frame. */
      const landWordResult = async (filename: string, payload: Buffer): Promise<void> => {
        const saveDir = wordSaveDir()
        try {
          const path = join(tmpdir(), `dsh-word-${String(Date.now())}-${filename}`)
          await writeFile(path, payload)
          publishWord('done', { path, filename, saveDir })
          vInfo('voice-input-umouse: [sct] 文档已就绪（%s，%s 字节）', filename, String(payload.length))
        } catch (error) {
          vWarn('voice-input-umouse: [sct] 文档暂存失败：%s', error instanceof Error ? error.message : String(error))
          publishWord('failed', { code: 'save_failed' })
        }
      }
      // Sign-out flips: in-flight fetch results drop (epoch), the helper gets
      // the empty snapshot, and any retry stops; a fresh login re-fetches.
      const clearServicesOnSignOut = (): void => {
        servicesEpoch += 1
        stopServicesRetry()
        servicesSnapshot = undefined
        deliverServices()
      }
      const openServicesOnLogin = (): void => {
        clearServicesOnSignOut()
        refreshServices('login')
      }
      ctx.inject(['phoneLogin'], (scope) => {
        scope.effect(() => {
          let hadSession = scope.phoneLogin.getState().session !== null
          const unsubscribe = scope.phoneLogin.subscribe(() => {
            const hasSession = scope.phoneLogin.getState().session !== null
            const opened = !hadSession && hasSession
            const closed = hadSession && !hasSession
            hadSession = hasSession
            if (opened) openServicesOnLogin()
            if (closed) clearServicesOnSignOut()
          })
          return () => { unsubscribe() }
        }, 'voice-input-umouse: screentool services watch')
      })
      capture.start()
      // A session that predates the helper's first connect fetches now, so the
      // first connected event already has a snapshot to deliver.
      if (phoneLogin()?.getState().session !== null) refreshServices('boot')
      startCapture = trigger => capture.startCapture(trigger)
      ctx.effect(() => () => {
        if (servicesRetryTimer !== undefined) clearTimeout(servicesRetryTimer)
        servicesRetryTimer = undefined
        capture.dispose()
      }, 'voice-input-umouse: screentool shutdown')
    } catch (error) {
      vError('voice-input-umouse: 截图服务不可用（%s）', error instanceof Error ? error.message : String(error))
    }
  }

  const agent = new VoiceAgent(sdk, createAsrSession, typer, {
    language: () => config.language.get(),
    accent: () => config.accent,
    keyBindings: () => config.keyBindings.get() as Record<number, 'disabled' | 'enter' | 'copy' | 'paste-last' | 'desktop' | 'link' | 'screenshot' | 'voice' | 'translate'> | undefined,
    mKeyLinkTarget: () => config.mKeyLinkTarget.get(),
    startCapture,
    devicePrefs: (dev) => {
      if (dev === undefined || dev === '') return undefined
      return config.devicePrefs.get()?.[dev]
    },
    translationSource: () => config.translationSource.get(),
    translationTarget: () => config.translationTarget.get(),
    log: (level, message) => {
      if (level === 0) vInfo('voice-input-umouse: %s', message)
      else if (level === 1) vWarn('voice-input-umouse: %s', message)
      else vError('voice-input-umouse: %s', message)
    },
  }, {
    onKey: (active) => { vInfo('voice-input-umouse: key %s', active ?? 'idle'); voiceLive.onKey(active) },
    onState: (name) => { vInfo('voice-input-umouse: asr %s', name); voiceLive.onState(name) },
    onText: (kind, text, translation) => { vInfo('voice-input-umouse: %s %s', kind, text); voiceLive.onText(kind, text, translation) },
    onError: (code, message) => { vWarn('voice-input-umouse: asr error %s %s', code, message); voiceLive.onError() },
    onAiText: (text, dev) => {
      // The AI-key session's text becomes one intent frame: the client dedupes
      // on seq and drops intents older than a reconnect window.
      aiIntentSeq += 1
      voiceMouseState.aiIntent = { seq: aiIntentSeq, text, sn: dev ?? '', at: Date.now() }
      voiceMouse.changed()
      vInfo('voice-input-umouse: [ai] 语音意图已发布（%s 字）', String(text.length))
    },
    onAiTap: (dev) => {
      // The wake signal: a quick tap fires it from the release judgment, a
      // hold from its hold-judgment timer. The desktop poll dedupes on seq
      // and treats a restart's reset-to-one as a baseline, not a new press.
      aiWakeSeq += 1
      voiceMouseState.aiWake = { seq: aiWakeSeq, at: Date.now() }
      voiceMouse.changed()
      vInfo('voice-input-umouse: [ai] AI 键唤醒已发布（seq %s，%s）', String(aiWakeSeq), dev ?? '')
    },
    onMKeyLink: (url, dev) => {
      // Same projection contract as the AI-key wake: the desktop dedupes on
      // seq, treats a restart's reset as a baseline, and opens the URL only
      // while fresh.
      linkWakeSeq += 1
      voiceMouseState.linkWake = { seq: linkWakeSeq, at: Date.now(), url }
      voiceMouse.changed()
      vInfo('voice-input-umouse: [m] 一键链接已发布（seq %s，%s）', String(linkWakeSeq), dev ?? '')
    },
    onTypingPermissionDenied: (dev) => {
      // Fold the denial into the voice projection so the bubble and the
      // desktop dialog read it; the tracker notifies the snapshot itself.
      voiceLive.onTypingPermissionDenied()
      vWarn('voice-input-umouse: 打字通道被系统拒绝（辅助功能未授权，%s）', dev ?? '')
    },
  })
  agentRef.current = agent
  agent.markEnginesReady()
  // Warm a plain-recognition standby for the configured recognition language;
  // translation sessions warm their own (query-keyed) standby on demand.
  asrClients.pool.warm(`lanid=${String(LANG_LANID[config.language.get() ?? 'zh'] ?? 0)}`)
  agent.start()

  const refreshDevices = (): void => {
    voiceMouseState.devices = table.list().map(entry => ({
      id: entry.id, sn: entry.sn, battery: entry.battery, mode: entry.mode, dpi: entry.dpi,
    }))
    voiceMouse.changed()
  }

  // The model half runs once per SN per run; transient failures retry on a
  // short backoff while terminal ones (no session, unregistered SN) wait for
  // their real trigger — the login transition or a backend data fix.
  const modelProvisioned = new Set<string>()
  const provisionAttempts = new Map<string, number>()
  const provisionTimers = new Map<string, ReturnType<typeof setTimeout>>()
  ctx.effect(() => () => {
    for (const timer of provisionTimers.values()) clearTimeout(timer)
  }, 'voice-input-umouse: provisioning retry timers')
  const runModelProvision = (sn: string): void => {
    if (modelProvisioned.has(sn)) return
    const pending = provisionTimers.get(sn)
    if (pending !== undefined) {
      clearTimeout(pending)
      provisionTimers.delete(sn)
    }
    const attempts = (provisionAttempts.get(sn) ?? 0) + 1
    provisionAttempts.set(sn, attempts)
    void provisionForSn(sn, overrides, sinks, (status) => {
      if (status.state === 'ok') vInfo('voice-input-umouse: [%s] %s', status.half, status.detail)
      else vWarn('voice-input-umouse: [%s] %s (第 %s 次)', status.half, status.detail, String(attempts))
      if (status.state === 'ok') {
        modelProvisioned.add(sn)
      } else if (attempts < PROVISION_MAX_ATTEMPTS && shouldRetryProvision(status.detail)) {
        const retry = setTimeout(() => {
          provisionTimers.delete(sn)
          runModelProvision(sn)
        }, PROVISION_RETRY_DELAY_MS)
        provisionTimers.set(sn, retry)
      }
      voiceMouseState.provisioning = voiceMouseState.provisioning.filter(row => row.half !== status.half)
      voiceMouseState.provisioning.push({ ...status })
      voiceMouse.changed()
    }, loginFetches).catch((error: unknown) => { vError('voice-input-umouse: provisioning crashed: %s', error) })
  }

  /** Online devices' resolved serial numbers, read live at execution time. */
  const onlineSns = (): string[] => table.list().flatMap(entry => entry.sn !== null ? [entry.sn] : [])
  const table = new MouseDeviceTable(sdk, {
    onUpdated: (entry) => {
      vInfo('voice-input-umouse: device %s sn=%s battery=%s mode=%s', entry.id, entry.sn, entry.battery, entry.mode)
      refreshDevices()
    },
    onRemoved: (id) => {
      vInfo('voice-input-umouse: device gone %s', id)
      refreshDevices()
      // A removed device shrinks the online-SN set; the gateway projection
      // re-reads the merged catalog (and drops the card when none survives).
      if (config.snModels === 'gateway') scheduleGatewayRefresh(300)
    },
    onSnReady: (sn) => {
      if (config.snModels === 'route') runModelProvision(sn)
      if (config.snModels === 'gateway') scheduleGatewayRefresh(300)
    },
    onWarning: (w) => { vWarn('voice-input-umouse: warning %s: %s', w.kind, w.text) },
  }, { dpiMap: config.dpiMap })
  table.start()

  // A mouse may connect before the login opens; the no-session → session
  // transition re-runs model provisioning for every SN already seen. Dynamic
  // injection registers the watch whenever the service mounts, whatever the
  // composition's load order; profiles without the service register nothing.
  ctx.inject(['phoneLogin'], (scope) => {
    scope.effect(() => {
      let hadSession = scope.phoneLogin.getState().session !== null
      const unsubscribe = scope.phoneLogin.subscribe(() => {
        const hasSession = scope.phoneLogin.getState().session !== null
        const opened = !hadSession && hasSession
        const closed = hadSession && !hasSession
        hadSession = hasSession
        // Sign-out drops the cached voice token so the next key press reports
        // "not signed in" instead of riding a token the closed session granted,
        // and clears the per-SN provisioning caches so a fresh login re-reads
        // the server-side catalog instead of trusting the prior run's results.
        if (closed) {
          tokenClient.invalidate()
          modelProvisioned.clear()
          provisionAttempts.clear()
        }
        if (config.snModels === 'route') {
          if (!opened) return
          vInfo('voice-input-umouse: session opened; re-running model provisioning')
          for (const sn of table.seenSnList()) runModelProvision(sn)
          return
        }
        if (config.snModels === 'gateway') {
          // Every session-bearing fire re-projects: renewal rolls the token,
          // and the projection rewrites its credential only through a run.
          // Close drops the card until the next login; `off` sweeps a card an
          // earlier gateway-mode run left behind.
          if (closed) {
            dropGatewayProjection()
            return
          }
          if (!hasSession) return
          scheduleGatewayRefresh(0)
          return
        }
        if (opened) dropGatewayProjection()
      })
      return () => { unsubscribe() }
    }, 'voice-input-umouse: login watch')
  })

  sdk.setDeviceLimit(null, config.deviceLimit)
  sdk.start(1)
  // Ghost-connection recovery: while no device has ever connected, restart
  // the SDK on a timer so a BLE mouse held silent by a dead process's link
  // gets another scan round once that link times out.
  const stopRescan = startGhostRescan(sdk, table, config.deviceLimit,
    () => { vWarn('voice-input-umouse: no device seen yet; restarting uMouseSdk to rescan (BLE ghost-connection recovery)') },
    (error) => { vError('voice-input-umouse: rescan restart failed; cycle stopped: %s', error instanceof Error ? error.message : String(error)) })
  ctx.effect(() => () => { stopRescan() }, 'voice-input-umouse: ghost rescan')
  // Boot sweep: memory-only sessions start signed out, so this first run
  // removes any gateway card the previous launch persisted.
  if (config.snModels === 'gateway') scheduleGatewayRefresh(0)
  vInfo('voice-input-umouse: stack up (uMouseSdk %s, device limit %s)', sdk.version(), config.deviceLimit)
}
