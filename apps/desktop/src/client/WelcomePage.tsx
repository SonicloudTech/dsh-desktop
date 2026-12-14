/** Desktop welcome presentation; account and credential operations stay in the preload. */
import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Toast } from '@deepseek-ai/dsh-client-ui-primitives/src/Toast.tsx'
import { StateDot } from '@deepseek-ai/dsh-client-ui-primitives/src/StateDot.tsx'
import type { AccountView } from '@deepseek-ai/dsh-deepseek-account/types'
import type { PhoneLoginSessionView } from '@deepseek-ai/dsh-api-phone-login-controller/types'
import type { WelcomeApi } from '../welcome-api.ts'

type Page = 'entry' | 'key' | 'account'

/** Mainland-China mobile numbers the phone form accepts. */
const MAINLAND_PHONE = /^1[3-9]\d{9}$/u

/** The welcome mark follows the build's channel: `'fish'` restores the original DeepSeek logo bitmap. */
function welcomeLogo(): string {
  return process.env.DSH_CLIENT_BRAND_MARK === 'fish' ? 'assets/welcome-logo-fish.png' : 'assets/welcome-logo.png'
}

/**
 * Render the standalone welcome flow using shell-owned operations and localized copy.
 * While the Host serves phone login, the window shows only the phone page with its
 * live voice-mouse connection row. Clearing the account attempt returns the sign-in
 * status page to the initial choices.
 * @param props.api - isolated preload API; no account credentials reach the renderer.
 * @returns welcome pages with fixed bottom actions.
 */
export function Welcome({ api }: { api: WelcomeApi }) {
  const { messages: m } = api
  const [noticeText, setNoticeText] = useState('')
  const [page, setPage] = useState<Page>('entry')
  const pageRef = useRef<Page>('entry')
  const visiblePage = useRef<Page>('entry')
  const [attempt, setAttempt] = useState<AccountView['attempt']>(null)
  const attemptRef = useRef<AccountView['attempt']>(null)
  const [starting, setStarting] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [copyFeedback, setCopyFeedback] = useState<{ status: 'idle' | 'busy' | 'copied' | 'failed' }>({ status: 'idle' })
  const copyState = copyFeedback.status
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const mounted = useRef(true)
  const revision = useRef(0)
  const input = useRef<HTMLInputElement>(null)
  const keyButton = useRef<HTMLButtonElement>(null)
  const focusEntry = useRef(false)

  // Phone-login mode is decided before the window loads; the remembered session
  // arrives over IPC, so the page centers a loader until that read settles.
  const [phoneMode] = useState<boolean>(api.phoneActive)
  const [sessionKnown, setSessionKnown] = useState(false)
  const [phoneDraft, setPhoneDraft] = useState(() => {
    // The last successfully-verified number: pre-fill the login form so a
    // returning user only types the SMS code. Stored locally in the
    // welcome window's Chromium profile; cleared only by that storage.
    try { return localStorage.getItem('lastPhone') ?? '' } catch { return '' }
  })
  const [captchaImage, setCaptchaImage] = useState('')
  const [captchaKey, setCaptchaKey] = useState('')
  const [captchaDraft, setCaptchaDraft] = useState('')
  const [captchaLoading, setCaptchaLoading] = useState(false)
  const [codeDraft, setCodeDraft] = useState('')
  const [cooldown, setCooldown] = useState(0)
  const [phoneNotice, setPhoneNotice] = useState('')
  const [phoneBusy, setPhoneBusy] = useState(false)
  const phoneBusyRef = useRef(false)
  const [session, setSession] = useState<PhoneLoginSessionView | null>(null)
  const [mouseOnline, setMouseOnline] = useState(false)
  const phoneInput = useRef<HTMLInputElement>(null)

  function navigate(next: Page) {
    pageRef.current = next
    setPage(next)
  }
  function showAccount(state: AccountView) {
    if (pageRef.current === 'key' || (state.attempt === null && pageRef.current === 'entry')) return
    attemptRef.current = state.attempt
    setAttempt(state.attempt)
    setStarting(false)
    setCopyFeedback({ status: 'idle' })
    navigate(state.attempt === null || state.attempt.phase === 'cancelled' ? 'entry' : 'account')
  }

  useEffect(() => {
    mounted.current = true
    document.documentElement.lang = api.id
    document.title = m.welcomeTitle
    const takeNotice = (): void => {
      void api.takeNotice().then((notice) => {
        if (mounted.current && notice === 'session-expired') setNoticeText(m.welcomeSessionExpired)
        else if (mounted.current && notice === 'phone-session-expired') setNoticeText(m.welcomePhoneExpired)
      }).catch((_closedChannel: unknown) => {
        // A closed Welcome IPC channel must not interrupt the sign-in page.
      })
    }
    takeNotice()
    const stop = api.onAccountState((state) => {
      revision.current++
      takeNotice()
      showAccount(state)
    })
    return () => { mounted.current = false; stop() }
  }, [api, m.welcomeTitle])

  useEffect(() => {
    if (!phoneMode) return
    void api.phone.state().then((state) => {
      if (!mounted.current) return
      setSession(state?.session ?? null)
    }).catch((_absentNamespace: unknown) => {
      // A Host without the namespace still accepts the form; its requests fail loud.
      if (mounted.current) setSession(null)
    }).finally(() => {
      if (mounted.current) setSessionKnown(true)
    })
  }, [api, phoneMode])

  // The mouse connection row is live: one poll per second while the window exists.
  useEffect(() => {
    if (!phoneMode) return
    let alive = true
    const poll = (): void => {
      void api.mouseOnline().then((online) => {
        if (alive) setMouseOnline(online)
      }).catch((_offlineHost: unknown) => {
        // A failed read keeps the row offline; the next poll retries.
        if (alive) setMouseOnline(false)
      })
    }
    poll()
    const timer = setInterval(poll, 1000)
    return () => { alive = false; clearInterval(timer) }
  }, [api, phoneMode])

  useEffect(() => {
    if (!phoneMode) return
    phoneInput.current?.focus()
  }, [phoneMode])

  useEffect(() => {
    if (cooldown <= 0) return
    const timer = setTimeout(() => { setCooldown(cooldown - 1) }, 1000)
    return () => { clearTimeout(timer) }
  }, [cooldown])

  /** Fetch one graphic captcha; the image refreshes on click and after a rejected send. */
  const refreshCaptcha = (): void => {
    if (captchaLoading) return
    setCaptchaLoading(true)
    void api.phone.getCaptcha().then((result) => {
      if (!mounted.current) return
      if (result.ok) {
        setCaptchaImage(result.captcha.image)
        setCaptchaKey(result.captcha.key)
        setCaptchaDraft('')
      } else {
        setCaptchaImage('')
        setCaptchaKey('')
      }
    }).catch(() => {
      if (mounted.current) { setCaptchaImage(''); setCaptchaKey('') }
    }).finally(() => {
      if (mounted.current) setCaptchaLoading(false)
    })
  }

  // The graphic captcha loads with the form so the user can fill it while typing the phone.
  useEffect(() => {
    if (!phoneMode) return
    refreshCaptcha()
  }, [phoneMode])

  async function enterWorkspace() {
    if (phoneBusyRef.current) return
    phoneBusyRef.current = true
    setPhoneBusy(true)
    try {
      await api.skip()
    } catch {
      if (mounted.current) setPhoneNotice(m.welcomeContinueFailed)
    } finally {
      phoneBusyRef.current = false
      if (mounted.current) setPhoneBusy(false)
    }
  }

  // A verified or remembered session enters once the mouse is online; the
  // debounce keeps a flapping connection from re-entering immediately.
  useEffect(() => {
    if (!phoneMode || session === null || !mouseOnline) return
    const timer = setTimeout(() => { void enterWorkspace() }, 500)
    return () => { clearTimeout(timer) }
  }, [phoneMode, session, mouseOnline])

  async function requestCode() {
    if (phoneBusyRef.current || cooldown > 0) return
    if (!MAINLAND_PHONE.test(phoneDraft)) {
      setPhoneNotice(m.welcomePhoneInvalidPhone)
      phoneInput.current?.focus()
      return
    }
    if (captchaKey === '' || captchaDraft.trim() === '') {
      setPhoneNotice(m.welcomePhoneCaptchaBlank)
      refreshCaptcha()
      return
    }
    phoneBusyRef.current = true
    setPhoneBusy(true)
    setPhoneNotice('')
    try {
      const result = await api.phone.requestCode(phoneDraft, captchaKey, captchaDraft.trim())
      if (!mounted.current) return
      if (result.ok) {
        setCooldown(result.resendInSeconds)
        setPhoneNotice(m.welcomePhoneSent)
      } else if (result.reason === 'cooldown') {
        setCooldown(result.retryAfterSeconds)
        setPhoneNotice(m.welcomePhoneCooldown)
      } else if (result.reason === 'network') {
        setPhoneNotice(m.welcomePhoneNetworkError)
      } else {
        // The server rejected the graphic captcha or the phone; its copy decides.
        setPhoneNotice(result.message ?? m.welcomePhoneCaptchaWrong)
        refreshCaptcha()
      }
    } catch {
      if (mounted.current) setPhoneNotice(m.welcomePhoneFailed)
    } finally {
      phoneBusyRef.current = false
      if (mounted.current) setPhoneBusy(false)
    }
  }

  async function signIn() {
    if (phoneBusyRef.current) return
    if (!MAINLAND_PHONE.test(phoneDraft)) {
      setPhoneNotice(m.welcomePhoneInvalidPhone)
      phoneInput.current?.focus()
      return
    }
    if (codeDraft.trim() === '') {
      setPhoneNotice(m.welcomePhoneCodeBlank)
      return
    }
    phoneBusyRef.current = true
    setPhoneBusy(true)
    setPhoneNotice('')
    try {
      const result = await api.phone.verify(phoneDraft, codeDraft.trim())
      if (!mounted.current) return
      if (result.ok) {
        setSession(result.session)
        setCodeDraft('')
        // Persist the now-verified number for the next launch's pre-fill;
        // a verify success is the only point the number is known-good.
        try { localStorage.setItem('lastPhone', phoneDraft) } catch { /* profile storage unavailable */ }
        if (!mouseOnline) setPhoneNotice(m.welcomePhoneMouseMissing)
        return
      }
      if (result.reason === 'network') {
        setPhoneNotice(m.welcomePhoneNetworkError)
        return
      }
      // The server's own copy wins when it names the failure.
      setPhoneNotice(result.message ?? m.welcomePhoneWrongCode.replace('{count}', ''))
    } catch {
      if (mounted.current) setPhoneNotice(m.welcomePhoneFailed)
    } finally {
      phoneBusyRef.current = false
      if (mounted.current) setPhoneBusy(false)
    }
  }

  async function switchAccount() {
    if (phoneBusyRef.current) return
    phoneBusyRef.current = true
    setPhoneBusy(true)
    try {
      await api.phone.signOut()
    } catch {
      // The local view resets regardless; the next request re-reads Host state.
    } finally {
      phoneBusyRef.current = false
      if (mounted.current) {
        setSession(null)
        setPhoneDraft('')
        setCodeDraft('')
        setPhoneNotice('')
        setCooldown(0)
        setPhoneBusy(false)
        refreshCaptcha()
        phoneInput.current?.focus()
      }
    }
  }

  useEffect(() => {
    if (page === 'entry' && visiblePage.current !== 'entry') void api.analytics?.('auth_page_view', {})
    visiblePage.current = page
    if (page === 'key') input.current?.focus()
    else if (page === 'entry' && focusEntry.current) {
      focusEntry.current = false
      keyButton.current?.focus()
    }
  }, [page, api])

  useEffect(() => {
    if (copyState !== 'copied' && copyState !== 'failed') return
    const timer = setTimeout(() => { setCopyFeedback({ status: 'idle' }) }, 2000)
    return () => { clearTimeout(timer) }
  }, [copyState])

  async function saveKey(event: FormEvent) {
    event.preventDefault()
    if (busyRef.current) return
    void api.analytics?.('api_key_save_click', {})
    const value = draft.trim()
    if (!/^[\x21-\x7e]+$/.test(value) || /^[A-Z][A-Z0-9_]*=[^=]/.test(value)
      || ((value.startsWith('"') || value.startsWith("'") || value.charCodeAt(0) === 96) && value.at(-1) === value[0])) {
      setError(value === '' ? m.welcomeKeyBlank : m.welcomeKeyInvalid)
      input.current?.focus()
      return
    }
    busyRef.current = true
    setBusy(true)
    setError('')
    try {
      const result = await api.saveApiKey(value)
      if (!mounted.current) return
      if (result.ok) setDraft('')
      else setError(m.welcomeKeyFailed)
    } catch {
      if (mounted.current) setError(m.welcomeKeyFailed)
    } finally {
      busyRef.current = false
      if (mounted.current) setBusy(false)
    }
  }
  async function skip() {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    try {
      await api.skip()
      if (mounted.current) setDraft('')
    } catch {
      if (mounted.current) setError(m.welcomeContinueFailed)
    } finally {
      busyRef.current = false
      if (mounted.current) setBusy(false)
    }
  }
  async function start() {
    navigate('account')
    setStarting(true)
    setAttempt(null)
    attemptRef.current = null
    const current = ++revision.current
    try {
      const state = await api.startSignIn()
      if (mounted.current && revision.current === current) showAccount(state)
    } catch {
      if (mounted.current && revision.current === current) setStarting(false)
    }
  }
  async function cancel() {
    if (cancelling || attemptRef.current === null) return
    setCancelling(true)
    const current = ++revision.current
    try {
      const state = await api.cancelSignIn(attemptRef.current.id)
      if (mounted.current && revision.current === current) showAccount(state)
    } catch {
      // The current attempt remains visible so cancellation can be retried.
    } finally {
      if (mounted.current) setCancelling(false)
    }
  }
  async function copyLink() {
    const current = attemptRef.current
    if (current?.phase !== 'waiting-browser' || (copyState === 'busy' || copyState === 'copied')) return
    setCopyFeedback({ status: 'busy' })
    try {
      await api.copySignInLink(current.id)
      if (mounted.current && attemptRef.current === current) setCopyFeedback({ status: 'copied' })
    } catch {
      if (mounted.current && attemptRef.current === current) setCopyFeedback({ status: 'failed' })
    }
  }

  const phase = starting ? 'initializing' : attempt?.phase ?? 'failed'
  const waiting = phase === 'waiting-browser'
  const failed = phase === 'expired' || phase === 'failed'
  const title = phase === 'initializing' ? m.welcomeAuthStarting
    : waiting ? m.welcomeAuthWaiting : phase === 'expired' ? m.welcomeAuthExpired
      : phase === 'failed' ? m.welcomeAuthFailed : m.welcomeAuthExchanging
  const heading = page === 'entry' ? 'welcome-heading' : page === 'key' ? 'key-title' : 'auth-status'
  const mouseRow = (
    <p className="phone-mouse" role="status">
      <StateDot state={mouseOnline ? 'done' : 'idle'} />
      <span>{mouseOnline ? m.welcomePhoneMouseOnline : m.welcomePhoneMouseOffline}</span>
    </p>
  )

  if (phoneMode) {
    if (!sessionKnown) {
      return <>
        <div className="titlebar" aria-hidden="true" />
        <main className="welcome" aria-busy="true">
          <div className="brand"><img src={welcomeLogo()} alt="" width="40" height="40" /><span>{m.welcomeBrand}</span></div>
          <StateDot state="ongoing" size={16} className="phone-resolving" />
        </main>
      </>
    }
    return <>
      {noticeText !== '' && <Toast text={noticeText} onDone={() => { setNoticeText('') }} />}
      <div className="titlebar" aria-hidden="true" />
      <main className="welcome" aria-labelledby={session === null ? 'phone-title' : 'phone-session-title'}>
        <div className="brand"><img src={welcomeLogo()} alt="" width="40" height="40" /><span>{m.welcomeBrand}</span></div>
        <form id="phone-form" className="phone-form" hidden={session !== null} noValidate
          onSubmit={(event) => { event.preventDefault(); void signIn() }} aria-busy={phoneBusy}>
          <header className="key-heading">
            <h1 id="phone-title">{m.welcomePhoneTitle}</h1>
            <p id="phone-description">{m.welcomePhoneDescription}</p>
          </header>
          <div className="phone-fields">
            <div className="key-field">
              <label className="visually-hidden" htmlFor="phone-input">{m.welcomePhonePlaceholder}</label>
              <input ref={phoneInput} id="phone-input" type="tel" inputMode="numeric" autoComplete="tel-national"
                autoCapitalize="off" spellCheck={false} required aria-describedby="phone-description phone-notice"
                aria-invalid={phoneNotice !== ''} placeholder={m.welcomePhonePlaceholder}
                value={phoneDraft} disabled={phoneBusy}
                onChange={(event) => { setPhoneDraft(event.target.value.replace(/\D/gu, '').slice(0, 11)); setPhoneNotice('') }} />
            </div>
            <div className="phone-code">
              <div className="key-field">
                <label className="visually-hidden" htmlFor="phone-captcha">{m.welcomePhoneCaptchaPlaceholder}</label>
                <input id="phone-captcha" type="text" autoComplete="off" autoCapitalize="off" spellCheck={false}
                  required aria-describedby="phone-notice"
                  placeholder={m.welcomePhoneCaptchaPlaceholder}
                  value={captchaDraft} disabled={phoneBusy}
                  onChange={(event) => { setCaptchaDraft(event.target.value.slice(0, 8)); setPhoneNotice('') }} />
              </div>
              <button className="captcha-image" type="button" disabled={captchaLoading} aria-label={m.welcomePhoneCaptchaRefresh}
                onClick={() => { refreshCaptcha() }}>
                {captchaLoading
                  ? <StateDot state="ongoing" size={14} />
                  : captchaImage !== ''
                    ? <img src={captchaImage} alt={m.welcomePhoneCaptchaImage} />
                    : <span className="captcha-fallback">{m.welcomePhoneCaptchaRetry}</span>}
              </button>
            </div>
            <div className="phone-code">
              <div className="key-field">
                <label className="visually-hidden" htmlFor="phone-code">{m.welcomePhoneCodePlaceholder}</label>
                <input id="phone-code" type="text" inputMode="numeric" autoComplete="one-time-code"
                  autoCapitalize="off" spellCheck={false} required aria-describedby="phone-notice"
                  placeholder={m.welcomePhoneCodePlaceholder}
                  value={codeDraft} disabled={phoneBusy}
                  onChange={(event) => { setCodeDraft(event.target.value.replace(/\D/gu, '').slice(0, 6)); setPhoneNotice('') }} />
              </div>
              <button className="code-request" type="button"
                disabled={phoneBusy || cooldown > 0 || !MAINLAND_PHONE.test(phoneDraft) || captchaDraft.trim() === ''}
                onClick={() => { void requestCode() }}>
                {cooldown > 0 ? m.welcomePhoneRequestAgain.replace('{seconds}', String(cooldown)) : m.welcomePhoneRequestCode}
              </button>
            </div>
            {mouseRow}
            <p id="phone-notice" className="phone-notice" role="alert">{phoneNotice}</p>
          </div>
        </form>
        <section id="phone-session" className="key-heading" hidden={session === null} aria-live="polite">
          <h1 id="phone-session-title">{m.welcomePhoneSignedIn.replace('{phone}', session?.phone ?? '')}</h1>
          {mouseRow}
          <p hidden={mouseOnline} className="phone-hint">{m.welcomePhoneMouseHint}</p>
        </section>
        <div className="actions" hidden={session !== null}>
          <button id="phone-sign-in" className="primary" type="submit" form="phone-form"
            disabled={phoneBusy}>{m.welcomePhoneSignIn}</button>
        </div>
        <div className="actions" hidden={session === null}>
          <button id="phone-enter" className="primary" type="button" disabled={phoneBusy || !mouseOnline}
            onClick={() => { void enterWorkspace() }}>{m.welcomePhoneEnter}</button>
          <button id="phone-switch" className="secondary" type="button" disabled={phoneBusy}
            onClick={() => { void switchAccount() }}>{m.welcomePhoneSwitch}</button>
        </div>
      </main>
    </>
  }

  return <>
    {noticeText !== '' && <Toast text={noticeText} onDone={() => { setNoticeText('') }} />}
    <div className="titlebar" aria-hidden="true" />
    <main className="welcome" aria-labelledby={heading}>
      <div className="brand"><img src={welcomeLogo()} alt="" width="40" height="40" /><span>{m.welcomeBrand}</span></div>
      <div id="tagline" className="tagline" hidden={page !== 'entry'}>
        <h1 id="welcome-heading"><span>{m.welcomeTaglineBefore}</span><em>{m.welcomeTaglineBrand}</em><span>{m.welcomeTaglineAfter}</span></h1>
        <p id="welcome-description">{m.welcomeDescription}</p>
      </div>
      <form id="key-form" className="key-form" hidden={page !== 'key'} noValidate onSubmit={(event) => { void saveKey(event) }} aria-busy={busy}>
        <header className="key-heading"><h1 id="key-title">{m.welcomeKeyTitle}</h1><p id="key-description">{m.welcomeKeyDescription}</p></header>
        <div className="key-field">
          <label className="visually-hidden" htmlFor="key-input">{m.welcomeKeyPlaceholder}</label>
          <input ref={input} id="key-input" type="password" autoComplete="new-password" autoCapitalize="off" spellCheck={false} required
            aria-describedby="key-description key-error" aria-invalid={error !== ''} placeholder={m.welcomeKeyPlaceholder}
            value={draft} disabled={busy} onChange={(event) => { setDraft(event.target.value); setError('') }} />
          <p id="key-error" className="key-error" role="alert" hidden={error === ''}>{error}</p>
        </div>
      </form>
      <section id="auth-page" className={`key-heading ${waiting ? 'auth-waiting' : phase === 'expired' ? 'auth-expired' : ''}`}
        hidden={page !== 'account'} aria-live="polite">
        <h1 id="auth-status">{title}</h1>
        <p id="auth-description" hidden={!waiting && phase !== 'expired'}>{waiting ? m.welcomeAuthWaitingDescription : m.welcomeAuthExpiredDescription}</p>
        <button id="auth-copy" className="copy-link" type="button" hidden={!waiting} disabled={!waiting || (copyState === 'busy' || copyState === 'copied')} onClick={() => { void copyLink() }}>
          {copyState === 'copied' ? m.welcomeAuthCopied : copyState === 'failed' ? m.welcomeAuthCopyFailed : m.welcomeAuthCopyLink}
        </button>
      </section>
      <div id="auth-actions" className="actions" hidden={page !== 'account'}>
        <button id="auth-loading" className="primary" type="button" hidden={failed} disabled aria-label={m.welcomeAuthExchanging}>
          <StateDot state="ongoing" size={16} className="welcome-loading" />
        </button>
        <button id="auth-retry" className="primary" type="button" hidden={!failed} onClick={() => { void api.analytics?.('auth_page_click', { button_name: 'sign_in' }); void start() }}>{m.welcomeAuthRetry}</button>
        <button id="auth-api-key" className="secondary" type="button" hidden={!failed} onClick={() => { void api.analytics?.('auth_page_click', { button_name: 'api-key' }); navigate('key') }}>{m.welcomeApiKey}</button>
        <button id="auth-cancel" className="secondary" type="button" hidden={failed}
          disabled={cancelling || phase === 'committing' || phase === 'succeeded' || (phase === 'initializing' && !attempt?.id)}
          onClick={() => { void cancel() }}>{m.welcomeAuthCancel}</button>
      </div>
      <div id="entry-actions" className="actions" hidden={page !== 'entry'}>
        <button id="sign-in" className="primary" type="button" onClick={() => { void api.analytics?.('auth_page_click', { button_name: 'sign_in' }); void start() }}>{m.welcomeSignIn}</button>
        <button ref={keyButton} id="api-key" className="secondary" type="button" onClick={() => { void api.analytics?.('auth_page_click', { button_name: 'api-key' }); navigate('key') }}>{m.welcomeApiKey}</button>
      </div>
      <div id="key-actions" className="actions" hidden={page !== 'key'}>
        <button id="save-key" className="primary" type="submit" form="key-form" disabled={busy || draft.trim() === ''}>{m.welcomeKeySave}</button>
        <button id="skip-key" className="secondary" type="button" disabled={busy} onClick={() => { void skip() }}>{m.welcomeKeyLater}</button>
        <button id="back-to-login" className="back" type="button" disabled={busy} onClick={() => {
          if (busyRef.current) return
          setDraft(''); setError(''); focusEntry.current = true; navigate('entry')
        }}>{m.welcomeKeyBack}</button>
      </div>
    </main>
  </>
}
