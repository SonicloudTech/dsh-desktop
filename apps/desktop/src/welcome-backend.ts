import type { ProductEvent } from '@deepseek-ai/dsh-client-product-analytics/types'
/** Native welcome operations using the shared Web authentication and RPC APIs. */

import { randomUUID } from 'node:crypto'
import type {
  PhoneLoginCaptchaResult, PhoneLoginSendResult, PhoneLoginSessionView, PhoneLoginStateValue, PhoneLoginVerifyResult,
} from '@deepseek-ai/dsh-api-phone-login-controller/types'
import { desktopAccountBackend, type DesktopAccountBackend } from './account-backend.ts'
import type { WelcomeAuthentication } from './welcome-api.ts'
import type { VoiceBubbleFrame } from './voice-bubble-api.ts'

/**
 * One `voiceMouse/state` read split for the bubble poll: the bubble frame the
 * overlay renders and the AI-key wake counter the poll dedupes on.
 */
export interface VoiceMouseProbe {
  /** Bubble frame; absent while no session is presentable. */
  readonly bubble?: VoiceBubbleFrame
  /** AI-key press wake: a lower seq than last observed marks a Host restart; `at` feeds the poll's freshness window. */
  readonly aiWake?: { readonly seq: number; readonly at: number }
  /** M-key link wake: same dedupe contract as `aiWake`; `url` is the validated link to open. */
  readonly linkWake?: { readonly seq: number; readonly at: number; readonly url: string }
  /** Latest ScreenTool word conversion; the desktop A' window and auto-save ride it. */
  readonly wordProgress?: {
    readonly seq: number
    readonly at: number
    readonly phase: 'converting' | 'done' | 'failed'
    readonly path?: string
    readonly filename?: string
    readonly saveDir?: string
    readonly code?: string
  }
  /** Latest host notice the desktop turns into an OS notification or a permission dialog. */
  readonly notice?: { readonly seq: number; readonly at: number; readonly kind: 'signin-required' | 'helper-failed' | 'screen-permission-required' }
  /** Whether macOS Screen Recording is granted to the capture helper; darwin-only projection, absent elsewhere. */
  readonly screenRecordingPermitted?: boolean
  /** Live 划词翻译 state the desktop capture pipeline gates on; absent while unserved. */
  readonly textSelection?: { readonly supported: boolean; readonly enabled: boolean; readonly signedIn: boolean; readonly autoTranslate: boolean; readonly mode: 'auto' | 'pinned'; readonly pinnedFrom: string; readonly translationTo: string }
}

/** Metadata needed before the native entry or workspace becomes visible. */
export interface WelcomeState extends WelcomeAuthentication {
  readonly writable: boolean
  readonly localePreference: string | null
}

/** Phone-login RPC face over the shared Web transport. */
export interface DesktopPhoneBackend {
  /**
   * Read the masked session state.
   * @returns the state, or `undefined` while no active Remote serves the namespace.
   */
  state(): Promise<PhoneLoginStateValue | undefined>
  /**
   * Fetch one graphic captcha for the login form.
   * @returns the image payload and its key, or the network failure.
   */
  getCaptcha(): Promise<PhoneLoginCaptchaResult>
  /**
   * Send the SMS code after the server validates the graphic captcha.
   * @param phone - full mainland-China mobile number.
   * @param key - captcha key from {@link getCaptcha}.
   * @param code - the user's answer to the captcha image.
   * @returns the validated send outcome.
   */
  requestCode(phone: string, key: string, code: string): Promise<PhoneLoginSendResult>
  /**
   * Check one code and open the session on a match.
   * @param phone - full mainland-China mobile number.
   * @param code - user-entered verification code.
   * @returns the validated verification outcome.
   */
  verify(phone: string, code: string): Promise<PhoneLoginVerifyResult>
  /**
   * Close the session and remove its durable record.
   * @returns the validated session state after sign-out.
   */
  signOut(): Promise<PhoneLoginStateValue>
  /**
   * Close the session only while the namespace is active; the shared
   * account sign-out calls this so its exit path is a no-op elsewhere.
   */
  signOutIfActive(): Promise<void>
}

/** Narrow operations available to the native welcome flow. */
export interface DesktopWelcomeBackend {
  /** @returns the current Host policy; every read observes live configuration. */
  analyticsEnabled(): Promise<boolean>
  readonly account: DesktopAccountBackend
  /** Phone-login operations over the shared Web transport. */
  readonly phone: DesktopPhoneBackend
  /** @returns true while a mouse is online. */
  mouseOnline(): Promise<boolean>
  /**
   * Read the live voice-session projection and AI-key wake counter in one
   * `voiceMouse/state` request; the bubble poll consumes both.
   * @returns the probe, or `undefined` while no active Remote serves the
   * namespace or the answer lacks a usable shape.
   */
  voiceMouseProbe(): Promise<VoiceMouseProbe | undefined>
  /**
   * Ask the Host to re-run the vendor injection-capability probe: the
   * "can the running Host inject right now" channel the accessibility
   * closure loop polls after guiding the user to grant the permission.
   * @returns the fresh verdict, or `undefined` while no active Remote serves
   * the namespace (Host starting, older Host without the endpoint).
   */
  probeInjection(): Promise<boolean | undefined>
  /**
   * Ask the Host to swap its vendor typer instance in place: the no-restart
   * recovery tier. Same host process, BLE stack and sessions untouched.
   * @returns the swap outcome, or `undefined` while no active Remote serves
   * the namespace (Host starting, older Host without the endpoint).
   */
  rebuildTyper(): Promise<'swapped' | 'busy' | 'failed' | undefined>
  /**
   * Translate one captured selection through the Host's SiniCloud client.
   * @param text - captured selection, already length-capped.
   * @param from - source language code, `auto` allowed.
   * @param to - target language code.
   * @returns the translated text; rejects with the provider's message.
   */
  textSelectionTranslate(text: string, from: string, to: string): Promise<string>
  /**
   * Persist one text-selection settings patch into the voice-mouse plugin's
   * user section (direction writes from the result window's pills).
   * @param patch - volatile fields to merge.
   * @returns after the settings service commits.
   */
  updateTextSelectionPrefs(patch: Record<string, unknown>): Promise<void>
  /** @param event - desktop-owned fields. @returns after local Host intake. */
  report(event: ProductEvent): Promise<void>
  /** @returns Configured-key presence and the shared language preference, without credential values. */
  read(): Promise<WelcomeState>
  /** @returns The saved UI language without account or provider requests. */
  readLocalePreference(): Promise<string | null>
  /**
   * @param apiKey - User-entered official provider key.
   * @returns A safe write outcome without provider diagnostics.
   */
  save(apiKey: string): Promise<{ ok: boolean }>
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** One RPC envelope result half, exactly as the connection transport writes it. */
type EnvelopeResult = { readonly ok: true; readonly value: unknown } | {
  readonly ok: false
  readonly error: { readonly code: string; readonly message: string }
}

/** Gateway failure codes that mean "no active Remote serves this endpoint". */
const ENDPOINT_ABSENT_CODES = new Set(['gateway/invocation-unavailable', 'gateway/definition-unavailable'])

/** Parse one masked phone session view; a verify success always carries one. */
function parseSessionView(value: unknown): PhoneLoginSessionView {
  if (!record(value) || typeof value.phone !== 'string' || typeof value.expiresAt !== 'number') {
    throw new Error('desktop welcome: invalid phone-login session')
  }
  return { phone: value.phone, expiresAt: value.expiresAt }
}

/** Validate one phoneLogin.state read. */
function parseState(value: unknown): PhoneLoginStateValue {
  if (!record(value)) throw new Error('desktop welcome: invalid phone-login state')
  const ended = value.ended
  if (ended !== null && ended !== 'signed-out' && ended !== 'expired') {
    throw new Error('desktop welcome: invalid phone-login state')
  }
  return { session: value.session === null ? null : parseSessionView(value.session), ended }
}

/** Validate one phoneLogin.captcha result. */
function parseCaptchaResult(value: unknown): PhoneLoginCaptchaResult {
  if (!record(value) || typeof value.ok !== 'boolean') throw new Error('desktop welcome: invalid phone-login captcha result')
  if (value.ok) {
    const captcha = value.captcha
    if (!record(captcha) || typeof captcha.image !== 'string' || typeof captcha.key !== 'string') {
      throw new Error('desktop welcome: invalid phone-login captcha result')
    }
    return { ok: true, captcha: { image: captcha.image, key: captcha.key } }
  }
  if (value.reason !== 'network') throw new Error('desktop welcome: invalid phone-login captcha result')
  return { ok: false, reason: 'network' }
}

/** Validate one phoneLogin.requestCode result. */
function parseSendResult(value: unknown): PhoneLoginSendResult {
  if (!record(value) || typeof value.ok !== 'boolean') throw new Error('desktop welcome: invalid phone-login send result')
  if (value.ok) {
    if (typeof value.resendInSeconds !== 'number') {
      throw new Error('desktop welcome: invalid phone-login send result')
    }
    return { ok: true, resendInSeconds: value.resendInSeconds }
  }
  if (value.reason !== 'invalid-phone' && value.reason !== 'invalid-captcha' && value.reason !== 'cooldown'
    && value.reason !== 'network') {
    throw new Error('desktop welcome: invalid phone-login send result')
  }
  if (typeof value.retryAfterSeconds !== 'number') throw new Error('desktop welcome: invalid phone-login send result')
  const message = value.message
  if (message !== undefined && typeof message !== 'string') throw new Error('desktop welcome: invalid phone-login send result')
  return { ok: false, reason: value.reason, retryAfterSeconds: value.retryAfterSeconds,
    ...(message === undefined ? {} : { message }) }
}

/** Validate one phoneLogin.verify result. */
function parseVerifyResult(value: unknown): PhoneLoginVerifyResult {
  if (!record(value) || typeof value.ok !== 'boolean') throw new Error('desktop welcome: invalid phone-login verify result')
  if (value.ok) return { ok: true, session: parseSessionView(value.session) }
  if (value.reason !== 'invalid-phone' && value.reason !== 'code-mismatch'
    && value.reason !== 'expired' && value.reason !== 'network') {
    throw new Error('desktop welcome: invalid phone-login verify result')
  }
  const message = value.message
  if (message !== undefined && typeof message !== 'string') throw new Error('desktop welcome: invalid phone-login verify result')
  return { ok: false, reason: value.reason, ...(message === undefined ? {} : { message }) }
}

/**
 * Authenticate the native HTTP client through the Web application's launch URL.
 * @param authenticatedUrl - URL supplied by the running Desktop Host.
 * @param send - Electron session fetch, retaining the Web authentication cookie.
 * @returns metadata reads and write-only credential operations over standard RPC.
 */
export async function connectDesktopWelcome(
  authenticatedUrl: string,
  send: (input: string, init?: RequestInit) => Promise<Response>,
  cookies: () => Promise<string> = () => Promise.resolve(''),
): Promise<DesktopWelcomeBackend> {
  const origin = new URL(authenticatedUrl).origin
  const authenticated = await send(authenticatedUrl, { credentials: 'include' })
  await authenticated.body?.cancel()
  if (!authenticated.ok) throw new Error('desktop welcome: Web authentication failed')
  const post = async (
    request: { namespace: string; method: string; args: Record<string, unknown> },
    signal?: AbortSignal,
  ): Promise<EnvelopeResult> => {
    const rpcId = randomUUID()
    const method = `${request.namespace}/${request.method}`
    const response = await send(new URL(`/api/${method}`, origin).href, {
      method: 'POST', credentials: 'include', redirect: 'error', ...(signal === undefined ? {} : { signal }),
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'client-request', rpcId, method, payload: { args: request.args } }),
    })
    if (!response.ok) throw new Error('desktop welcome: Web request failed')
    const envelope: unknown = await response.json()
    if (!record(envelope) || envelope.type !== 'server-response' || envelope.rpcId !== rpcId || !record(envelope.result)) {
      throw new Error('desktop welcome: Web RPC failed')
    }
    const result = envelope.result
    if (result.ok === true) return { ok: true, value: result.value }
    if (!record(result.error) || typeof result.error.code !== 'string' || typeof result.error.message !== 'string') {
      throw new Error('desktop welcome: Web RPC failed')
    }
    return { ok: false, error: { code: result.error.code, message: result.error.message } }
  }
  const invoke = async (
    request: { namespace: string; method: string; args: Record<string, unknown> },
    signal?: AbortSignal,
  ): Promise<unknown> => {
    const result = await post(request, signal)
    if (!result.ok) throw new Error('desktop welcome: Web RPC failed')
    return result.value
  }
  /**
   * Invoke one endpoint that an optional plugin may not serve: an endpoint no
   * active Remote exports reads as `undefined`, while every other failure
   * stays an error.
   */
  const probe = async (
    request: { namespace: string; method: string; args: Record<string, unknown> },
  ): Promise<unknown> => {
    const result = await post(request)
    if (result.ok) return result.value
    if (ENDPOINT_ABSENT_CODES.has(result.error.code)) return undefined
    throw new Error('desktop welcome: Web RPC failed')
  }
  const account = desktopAccountBackend(origin, invoke, cookies)
  const settingsAndReference = async () => {
    const settings = await invoke({ namespace: 'settings', method: 'describe', args: {} })
    if (!record(settings) || !Array.isArray(settings.namespaces)) throw new Error('desktop welcome: missing settings namespaces')
    const official: unknown = settings.namespaces.find((item: unknown) => record(item) && item.ns === 'llm-deepseek')
    if (official === undefined) return { settings: { namespaces: settings.namespaces }, ref: undefined }
    if (!record(official) || !record(official.value) || typeof official.value.apiKeyEnv !== 'string') {
      throw new Error('desktop welcome: missing official DeepSeek credential reference')
    }
    return { settings: { namespaces: settings.namespaces }, ref: official.value.apiKeyEnv }
  }
  const localePreference = (namespaces: unknown[]): string | null => {
    const locale: unknown = namespaces.find((item: unknown) => record(item) && item.ns === 'locale')
    if (!record(locale) || !record(locale.value)
      || (locale.value.preference !== undefined && typeof locale.value.preference !== 'string')) {
      throw new Error('desktop welcome: invalid locale preference')
    }
    return locale.value.preference ?? null
  }
  const phone: DesktopPhoneBackend = {
    async state() {
      const value = await probe({ namespace: 'phoneLogin', method: 'state', args: {} })
      return value === undefined ? undefined : parseState(value)
    },
    async getCaptcha() {
      return parseCaptchaResult(await invoke({ namespace: 'phoneLogin', method: 'getCaptcha', args: {} }))
    },
    async requestCode(phoneNumber: string, key: string, code: string) {
      return parseSendResult(await invoke({ namespace: 'phoneLogin', method: 'requestCode', args: { phone: phoneNumber, key, code } }))
    },
    async verify(phoneNumber: string, code: string) {
      return parseVerifyResult(await invoke({ namespace: 'phoneLogin', method: 'verify', args: { phone: phoneNumber, code } }))
    },
    async signOut() {
      return parseState(await invoke({ namespace: 'phoneLogin', method: 'signOut', args: {} }))
    },
    async signOutIfActive() {
      const state = await phone.state()
      if (state !== undefined && state.session !== null) await phone.signOut()
    },
  }
  const mouseOnline = async (): Promise<boolean> => {
    // The mouse indicator is advisory: an unregistered namespace, a serving
    // error from an inert plugin, or a malformed answer reads as offline
    // instead of failing the boot read.
    const value = await probe({ namespace: 'voiceMouse', method: 'state', args: {} }).catch(() => undefined)
    if (!record(value) || !Array.isArray(value.devices)) return false
    return value.devices.some(device => record(device) && typeof device.sn === 'string')
  }
  const voiceMouseProbe = async (): Promise<VoiceMouseProbe | undefined> => {
    // The probe is advisory in the same way as mouseOnline: any absent or
    // malformed answer reads as "nothing to show".
    const value = await probe({ namespace: 'voiceMouse', method: 'state', args: {} }).catch(() => undefined)
    if (!record(value)) return undefined
    let bubble: VoiceBubbleFrame | undefined
    if (record(value.voice)) {
      const voice = value.voice
      const phase = voice.phase
      if (phase === 'connecting' || phase === 'listening' || phase === 'finished' || phase === 'error') {
        bubble = {
          phase,
          seq: typeof voice.seq === 'number' ? voice.seq : 0,
          mode: voice.mode === 'translation' ? 'translation' : 'typing',
          interim: typeof voice.interim === 'string' ? voice.interim : '',
          finalText: typeof voice.finalText === 'string' ? voice.finalText : '',
          sourceText: typeof voice.sourceText === 'string' ? voice.sourceText : '',
          position: voice.position === 'bottom-center' ? 'bottom-center' : 'bottom-right',
          permissionDenied: voice.permissionDenied === true,
          ...typeof voice.notice === 'string' && voice.notice !== '' ? { notice: voice.notice } : {},
          ...(voice.noticeHold === 'brief' || voice.noticeHold === 'window') ? { noticeHold: voice.noticeHold } : {},
        }
      }
    }
    const aiWake = record(value.aiWake) && typeof value.aiWake.seq === 'number' && typeof value.aiWake.at === 'number'
      ? { seq: value.aiWake.seq, at: value.aiWake.at }
      : undefined
    const linkWake = record(value.linkWake) && typeof value.linkWake.seq === 'number' && typeof value.linkWake.at === 'number'
      && typeof value.linkWake.url === 'string'
      ? { seq: value.linkWake.seq, at: value.linkWake.at, url: value.linkWake.url }
      : undefined
    const rawWord = record(value.wordProgress) ? value.wordProgress : undefined
    const wordPhase: 'converting' | 'done' | 'failed' | undefined = rawWord !== undefined
      && (rawWord.phase === 'converting' || rawWord.phase === 'done' || rawWord.phase === 'failed')
      ? rawWord.phase
      : undefined
    const wordProgress = wordPhase !== undefined && rawWord !== undefined
      && typeof rawWord.seq === 'number' && typeof rawWord.at === 'number'
      ? {
        seq: rawWord.seq,
        at: rawWord.at,
        phase: wordPhase,
        ...typeof rawWord.path === 'string' && rawWord.path !== '' ? { path: rawWord.path } : {},
        ...typeof rawWord.filename === 'string' && rawWord.filename !== '' ? { filename: rawWord.filename } : {},
        ...typeof rawWord.saveDir === 'string' && rawWord.saveDir !== '' ? { saveDir: rawWord.saveDir } : {},
        ...typeof rawWord.code === 'string' && rawWord.code !== '' ? { code: rawWord.code } : {},
      }
      : undefined
    const rawNotice = record(value.notice) ? value.notice : undefined
    const noticeKind: 'signin-required' | 'helper-failed' | 'screen-permission-required' | undefined = rawNotice !== undefined
      && (rawNotice.kind === 'signin-required' || rawNotice.kind === 'helper-failed' || rawNotice.kind === 'screen-permission-required')
      ? rawNotice.kind
      : undefined
    const notice = noticeKind !== undefined && rawNotice !== undefined
      && typeof rawNotice.seq === 'number' && typeof rawNotice.at === 'number'
      ? { seq: rawNotice.seq, at: rawNotice.at, kind: noticeKind }
      : undefined
    const raw = record(value.textSelection) ? value.textSelection : undefined
    const textSelection = raw !== undefined
      && typeof raw.supported === 'boolean' && typeof raw.enabled === 'boolean' && typeof raw.signedIn === 'boolean'
      ? {
        supported: raw.supported,
        enabled: raw.enabled,
        signedIn: raw.signedIn,
        autoTranslate: raw.autoTranslate === true,
        mode: raw.mode === 'pinned' ? 'pinned' as const : 'auto' as const,
        pinnedFrom: typeof raw.pinnedFrom === 'string' ? raw.pinnedFrom : 'auto',
        translationTo: typeof raw.translationTo === 'string' ? raw.translationTo : '',
      }
      : undefined
    return {
      ...bubble === undefined ? {} : { bubble },
      ...aiWake === undefined ? {} : { aiWake },
      ...linkWake === undefined ? {} : { linkWake },
      ...wordProgress === undefined ? {} : { wordProgress },
      ...notice === undefined ? {} : { notice },
      ...typeof value.screenRecordingPermitted === 'boolean' ? { screenRecordingPermitted: value.screenRecordingPermitted } : {},
      ...textSelection === undefined ? {} : { textSelection },
    }
  }
  const probeInjection = async (): Promise<boolean | undefined> => {
    // Advisory in the same way as the state probe: an absent endpoint or a
    // malformed answer reads as "unknown", never as denied.
    const value = await probe({ namespace: 'voiceMouse', method: 'probeInjection', args: {} }).catch(() => undefined)
    if (!record(value) || typeof value.injectionPermitted !== 'boolean') return undefined
    return value.injectionPermitted
  }
  const rebuildTyper = async (): Promise<'swapped' | 'busy' | 'failed' | undefined> => {
    // Advisory in the same way: absent endpoint reads as "unknown", the caller
    // keeps its fallback tier.
    const value = await probe({ namespace: 'voiceMouse', method: 'rebuildTyper', args: {} }).catch(() => undefined)
    if (!record(value)) return undefined
    const outcome = value.outcome
    return outcome === 'swapped' || outcome === 'busy' || outcome === 'failed' ? outcome : undefined
  }
  const read = async (): Promise<WelcomeState> => {
    const { settings, ref } = await settingsAndReference()
    const providers = await invoke({ namespace: 'llm', method: 'listConfigurableProviders', args: {} })
    if (!Array.isArray(providers)) throw new Error('desktop welcome: invalid provider directory')
    const namespaces = settings.namespaces
    const refs = providers.flatMap((provider: unknown) => {
      if (!record(provider) || typeof provider.settingsNs !== 'string' || !Array.isArray(provider.settingsPath)) {
        throw new Error('desktop welcome: invalid provider settings address')
      }
      const namespace: unknown = namespaces.find((item: unknown) => record(item) && item.ns === provider.settingsNs)
      let value: unknown = record(namespace) ? namespace.value : undefined
      for (const key of provider.settingsPath as unknown[]) {
        if (typeof key !== 'string') throw new Error('desktop welcome: invalid provider settings path')
        value = record(value) ? value[key] : undefined
      }
      return record(value) && typeof value.apiKeyEnv === 'string' ? [value.apiKeyEnv] : []
    })
    const unique = [...new Set([...(ref === undefined ? [] : [ref]), ...refs])]
    const states: Record<string, unknown> = {}
    // credentials.describe accepts at most 64 references per request.
    for (let offset = 0; offset < unique.length; offset += 64) {
      const batch = await invoke({ namespace: 'credentials', method: 'describe', args: { refs: unique.slice(offset, offset + 64) } })
      if (!record(batch)) throw new Error('desktop welcome: invalid credential metadata')
      Object.assign(states, batch)
    }
    if (ref !== undefined && !record(states[ref])) throw new Error('desktop welcome: missing credential metadata')
    const phoneState = await phone.state()
    return {
      loggedIn: (await account.state()).status === 'credential-stored',
      hasApiKey: Object.values(states).some(value => record(value) && value.configured === true),
      phoneLoginActive: phoneState !== undefined,
      phoneSessionValid: phoneState?.session !== null && phoneState !== undefined,
      mouseOnline: await mouseOnline(),
      writable: ref !== undefined && record(states[ref]) && states[ref].writable === true,
      localePreference: localePreference(namespaces),
    }
  }
  return {
    account,
    phone,
    mouseOnline,
    textSelectionTranslate: async (text: string, from: string, to: string) => {
      // post() over invoke(): a business failure carries the host's message —
      // the result window surfaces the real cause instead of a generic RPC error.
      const result = await post({ namespace: 'voiceMouse', method: 'textSelectionTranslate', args: { request: { text, from, to } } })
      if (!result.ok) throw new Error(result.error.message)
      const value = result.value
      if (!record(value) || typeof value.resultText !== 'string') throw new Error('desktop text-selection: translate response malformed')
      return value.resultText
    },
    updateTextSelectionPrefs: async (patch: Record<string, unknown>) => {
      const result = await post({ namespace: 'settings', method: 'update', args: { ns: 'experimental-voice-input-umouse', patch, expectedRevision: undefined } })
      if (!result.ok) throw new Error(result.error.message)
    },
    voiceMouseProbe,
    probeInjection,
    rebuildTyper,
    read,
    async analyticsEnabled() {
      const enabled = await invoke({ namespace: 'productAnalytics', method: 'enabled', args: {} }, AbortSignal.timeout(1000))
      if (typeof enabled !== 'boolean') throw new Error('desktop analytics: invalid collection policy')
      return enabled
    },
    async report(event) { await invoke({ namespace: 'productAnalytics', method: 'report', args: { event } }, AbortSignal.timeout(1000)) },
    async readLocalePreference() {
      const settings = await invoke({ namespace: 'settings', method: 'describe', args: {} })
      if (!record(settings) || !Array.isArray(settings.namespaces)) throw new Error('desktop welcome: missing settings namespaces')
      return localePreference(settings.namespaces)
    },
    async save(apiKey) {
      if (!/^[\x21-\x7e]+$/.test(apiKey)) return { ok: false }
      try {
        const { ref } = await settingsAndReference()
        if (ref === undefined) return { ok: false }
        await invoke({ namespace: 'credentials', method: 'set', args: { ref, value: apiKey } })
        return { ok: true }
      } catch {
        // Provider diagnostics may contain credentials; the native form owns failure copy.
        return { ok: false }
      }
    },
  }
}
