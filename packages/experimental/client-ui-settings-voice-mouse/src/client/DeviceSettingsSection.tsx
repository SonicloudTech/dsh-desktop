/** The 我的设备 settings section: device carousel, per-device preference rows, and DPI dispatch. */

import { useEffect, useState, useSyncExternalStore } from 'react'
import { Button, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { VoiceMouseDevice } from '@deepseek-ai/dsh-experimental-api-voice-mouse/client'
import type { VoiceMouseInjected } from './mount.ts'
import css from './VoiceMouse.module.css'
import { PickerSelect } from './PickerSelect.tsx'

/** Full section props: runtime share (close), injected share, and the locale seat. */
export type DeviceSettingsSectionProps = PropsRuntime<'settings.section'>
  & PropsLocale<'settings.voiceMouse'> & InjectFace<VoiceMouseInjected>

/** Language options shared by voice typing and the translation pair; values are
 * the provider doc's language codes, written under the device's prefs entry. */
export const LANGUAGE_OPTIONS = [
  { value: 'zh', labelKey: 'langZh' },
  { value: 'en', labelKey: 'langEn' },
  { value: 'ja', labelKey: 'langJa' },
  { value: 'ko', labelKey: 'langKo' },
  { value: 'yue', labelKey: 'langYue' },
  { value: 'ru', labelKey: 'langRu' },
  { value: 'es', labelKey: 'langEs' },
  { value: 'it', labelKey: 'langIt' },
  { value: 'fr', labelKey: 'langFr' },
  { value: 'de', labelKey: 'langDe' },
  { value: 'pt', labelKey: 'langPt' },
] as const

/** Legacy setting tags from persisted profile patches, normalized to doc codes on read. */
const LEGACY_LANGUAGE_TAGS: Record<string, string> = { zh_cn: 'zh', en_us: 'en' }

/** Map a stored language value onto the doc-code option space. */
export function normalizeLanguage(value: string | undefined, fallback: string): string {
  const code = value === undefined ? '' : LEGACY_LANGUAGE_TAGS[value] ?? value
  return LANGUAGE_OPTIONS.some(option => option.value === code) ? code : fallback
}

/** M-key action options written under the device's `keyBindings` entry. */
const M_ACTION_OPTIONS = [
  { value: 'disabled', labelKey: 'actionDisabled' },
  { value: 'enter', labelKey: 'actionEnter' },
  { value: 'copy', labelKey: 'actionCopy' },
  { value: 'paste-last', labelKey: 'actionPaste' },
  { value: 'desktop', labelKey: 'actionDesktop' },
  { value: 'link', labelKey: 'actionLink' },
  { value: 'screenshot', labelKey: 'actionScreenshot' },
  { value: 'voice', labelKey: 'actionVoice' },
  { value: 'translate', labelKey: 'actionTranslate' },
] as const

/** The M key the shipped hardware exposes. */
const M_KEY = 1

/** Bubble-overlay parking spots; a global field, not per-device. */
const POSITION_OPTIONS = [
  { value: 'bottom-right', labelKey: 'posCorner' },
  { value: 'bottom-center', labelKey: 'posCenter' },
] as const

/** Map a stored bubble-position value onto the option space. */
function normalizePosition(value: unknown): 'bottom-right' | 'bottom-center' {
  return value === 'bottom-center' ? 'bottom-center' : 'bottom-right'
}

const LOW_BATTERY_PERCENT = 20

/** The per-device preference view rendered by the rows. */
interface DevicePrefsView {
  language: string
  translationSource: string
  translationTarget: string
  punctuate: boolean
  speechKeyMode: 'input' | 'translate'
  aiKeyAction: 'chat' | 'disabled'
  mKey: string
  /** Link URL for the M-key `link` action; empty until configured. */
  mKeyLinkTarget: string
  /** Persisted DPI preference for this device; null while never saved. */
  savedDpi: number | null
}

function readRecord(source: unknown): Record<string, unknown> | undefined {
  return source !== undefined && source !== null && typeof source === 'object' && !Array.isArray(source)
    ? source as Record<string, unknown>
    : undefined
}

function readString(source: Record<string, unknown> | undefined, key: string): string | undefined {
  const v = source?.[key]
  return typeof v === 'string' ? v : undefined
}

/** Whether the link row's value parses as an http/https URL, mirroring the host's press-time check. */
function isHttpUrl(value: string): boolean {
  try {
    const protocol = new URL(value).protocol
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

/** Whether a save-directory value names an absolute path (drive letter or root). */
function isAbsoluteDir(value: string): boolean {
  return /^[a-zA-Z]:[\\/]/u.test(value) || value.startsWith('/') || value.startsWith('\\')
}

/**
 * Merge the stored document for one device: the device's prefs entry over the
 * global fields, with the same defaults the Host falls back to. A stored equal
 * translation pair heals to the first other target, mirroring the agent's
 * prefs read.
 * @param value - last accepted settings section value.
 * @param sn - resolved serial number of the selected device.
 * @returns the effective preference view for the rows.
 */
function mergedPrefs(value: Record<string, unknown> | undefined, sn: string): DevicePrefsView {
  const overlay = readRecord(readRecord(value?.devicePrefs)?.[sn])
  const bindings = readRecord(overlay?.keyBindings) ?? readRecord(value?.keyBindings)
  const mKey = readString(bindings, String(M_KEY))
  const savedDpi = overlay?.dpi
  const translationSource = normalizeLanguage(
    readString(overlay, 'translationSource') ?? readString(value, 'translationSource'), 'zh')
  const storedTarget = normalizeLanguage(
    readString(overlay, 'translationTarget') ?? readString(value, 'translationTarget'), 'en')
  // A stored equal pair is dirty data no picker can write (taking the other
  // end's language swaps instead), and shown raw it strands both pickers on
  // their own selected row. Heal the target to the first other option; the
  // agent's prefs read heals identically so sessions never run the raw pair.
  const translationTarget = storedTarget === translationSource
    ? (translationSource === 'zh' ? 'en' : 'zh')
    : storedTarget
  return {
    savedDpi: typeof savedDpi === 'number' && Number.isFinite(savedDpi) ? savedDpi : null,
    language: normalizeLanguage(readString(overlay, 'language') ?? readString(value, 'language'), 'zh'),
    translationSource,
    translationTarget,
    punctuate: overlay?.punctuate !== false,
    speechKeyMode: readString(overlay, 'speechKeyMode') === 'translate' ? 'translate' : 'input',
    aiKeyAction: readString(overlay, 'aiKeyAction') === 'disabled' ? 'disabled' : 'chat',
    mKey: mKey ?? 'disabled',
    mKeyLinkTarget: readString(overlay, 'mKeyLinkTarget') ?? readString(value, 'mKeyLinkTarget') ?? '',
  }
}

/** Small circled-i glyph for the row hints; the copy lives in `title`. */
function InfoGlyph() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
      <circle cx="8" cy="8" r="6.6" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <rect x="7.3" y="7" width="1.4" height="4.4" rx="0.7" fill="currentColor" />
      <circle cx="8" cy="4.9" r="0.9" fill="currentColor" />
    </svg>
  )
}

/** Chevron glyph for the carousel arrows and the translation pair separator. */
function ChevronGlyph({ direction }: { direction: 'left' | 'right' }) {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"
      style={direction === 'left' ? { transform: 'scaleX(-1)' } : undefined}>
      <path d="m5.5 3 5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  )
}

/** Connection transport glyph: USB receiver trident, or the Bluetooth mark. */
function ConnectionGlyph({ mode }: { mode: string }) {
  if (mode === 'BLE') {
    return (
      <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
        <path d="M8 1.5v13L11.5 11 4.5 4.5M8 8l3.5-3.5L4.5 11.5"
          fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
      <circle cx="8" cy="12.5" r="1.6" fill="currentColor" />
      <path d="M8 11V4M4.5 4h7M5.5 4v2.5h5V4"
        fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  )
}

/** Battery outline glyph; the numeric value renders beside it. */
function BatteryGlyph() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
      <rect x="1.8" y="5" width="11" height="6" rx="1.6" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <path d="M14.2 7v2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <rect x="3.4" y="6.6" width="5.2" height="2.8" rx="0.8" fill="currentColor" />
    </svg>
  )
}

/**
 * The silver mouse illustration; the payload carries no color identity, so
 * every device renders the one finish.
 * @param props - the accessible label.
 * @returns the inline SVG artwork.
 */
function MouseArt(props: { label: string }) {
  return (
    <svg className={css.mouseArt} viewBox="0 0 260 300" role="img" aria-label={props.label}>
      <defs>
        <linearGradient id="vm-art-body" x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#ffffff" />
          <stop offset="1" stopColor="#d0d3d7" />
        </linearGradient>
        <linearGradient id="vm-art-side" x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#b3b8be" />
          <stop offset="1" stopColor="#cdd1d5" />
        </linearGradient>
      </defs>
      <ellipse cx="130" cy="284" rx="86" ry="10" fill="rgba(0,0,0,.08)" />
      <path d="M130 12 C186 12 224 58 224 132 L224 218 C224 262 186 282 130 282 C74 282 36 262 36 218 L36 132 C36 58 74 12 130 12 Z"
        fill="url(#vm-art-body)" />
      <path d="M130 12 C186 12 224 58 224 132 L224 218 C224 262 186 282 130 282 C136 282 132 282 130 282 Z"
        fill="url(#vm-art-side)" opacity=".55" />
      <line x1="130" y1="14" x2="130" y2="96" stroke="rgba(0,0,0,.12)" strokeWidth="2" />
      <rect x="118" y="34" width="24" height="52" rx="12" fill="rgba(0,0,0,.07)" stroke="rgba(0,0,0,.1)" />
      <rect x="123" y="40" width="14" height="22" rx="7" fill="rgba(0,0,0,.14)" />
      <circle cx="130" cy="204" r="26" fill="rgba(0,0,0,.05)" stroke="rgba(0,0,0,.12)" />
      <text x="130" y="211" textAnchor="middle" fontSize="17" fontWeight="500"
        fill="rgba(0,0,0,.45)">AI</text>
    </svg>
  )
}

/**
 * Render the device section: the carousel over the resolved online devices and
 * the preference rows, which read and write the selected device's prefs entry
 * with the global fields as the fallback layer.
 * @param props - locale, device state, DPI dispatch, and the settings form.
 * @returns the section content.
 */
export function DeviceSettingsSection(props: DeviceSettingsSectionProps) {
  const { t } = props
  const state = props.useVoiceMouse(snapshot => snapshot)
  const devices = state.devices.filter((device): device is VoiceMouseDevice & { sn: string } => device.sn !== null)
  const [index, setIndex] = useState(0)
  const at = devices.length === 0 ? 0 : Math.min(index, devices.length - 1)
  const selected = devices[at]
  const form = props.configForm()
  const snapshot = useSyncExternalStore(
    onStoreChange => form?.subscribe(onStoreChange) ?? (() => {}),
    () => form?.getSnapshot(),
  )
  const value = snapshot?.value
  const writable = snapshot?.writable ?? false
  const prefs = selected === undefined ? undefined : mergedPrefs(value, selected.sn)
  /** Link URL draft while editing; null shows the stored value. */
  const [linkDraft, setLinkDraft] = useState<string | null>(null)
  /** The last confirm rejected the draft; typing clears it. */
  const [linkRejected, setLinkRejected] = useState(false)
  /** Whether the link row's URL fails the http/https check the host enforces. */
  const linkInvalid = linkRejected
    || (prefs?.mKeyLinkTarget !== undefined && prefs.mKeyLinkTarget !== '' && !isHttpUrl(prefs.mKeyLinkTarget))
  const [notice, setNotice] = useState('')
  const [dpiError, setDpiError] = useState('')
  /** Word save-directory draft while editing; null shows the stored value. */
  const [wordDirDraft, setWordDirDraft] = useState<string | null>(null)
  /** The last confirm rejected the save-directory draft; typing clears it. */
  const [wordDirRejected, setWordDirRejected] = useState(false)
  /** Stored global save directory; empty reads as the default location. */
  const wordSaveDir = readString(value, 'wordSaveDir') ?? ''
  // Desktop-only native chooser bridge (preload-app); plain web keeps the
  // text input alone. Same inline typing as ui-directory-picker-native.
  const directoryPicker = (globalThis as typeof globalThis & {
    __DSH_DIRECTORY_PICKER__?: { pick: () => Promise<string | null> }
  }).__DSH_DIRECTORY_PICKER__
  const wordDirInvalid = wordDirRejected
    || (wordSaveDir !== '' && !isAbsoluteDir(wordSaveDir))
  const confirmWordDir = (): void => {
    if (wordDirDraft === null) return
    // Empty restores the default location; otherwise an absolute path lands.
    if (wordDirDraft === '' || isAbsoluteDir(wordDirDraft)) {
      setWordDirRejected(false)
      setWordDirDraft(null)
      writeGlobal('wordSaveDir', wordDirDraft)
      return
    }
    setWordDirRejected(true)
  }
  /** Placeholder shown before any DPI is known. */
  const [dpiPick, setDpiPick] = useState('')
  /** Per-SN software dispatches; hardware broadcasts supersede them. */
  const [dpiDispatched, setDpiDispatched] = useState<Record<string, number>>({})
  // A draft belongs to one device: switching the carousel discards it, so a
  // half-typed URL never leaks onto another device's stored value.
  useEffect(() => { setLinkDraft(null); setLinkRejected(false) }, [selected?.sn])
  const selectedSn = selected?.sn
  const selectedHardwareDpi = selected?.dpi ?? null

  useEffect(() => {
    if (notice === '') return
    const timer = setTimeout(() => { setNotice('') }, 2600)
    return () => { clearTimeout(timer) }
  }, [notice])

  useEffect(() => {
    // A hardware broadcast is the authoritative gear: drop the optimistic
    // dispatch value the moment the device reports one.
    if (selectedSn === undefined || selectedHardwareDpi === null) return
    setDpiDispatched(prev => Object.fromEntries(Object.entries(prev).filter(([sn]) => sn !== selectedSn)))
  }, [selectedSn, selectedHardwareDpi])

  if (prefs === undefined || selected === undefined) {
    return (
      <section className={css.section} aria-label={t('nav')}>
        <h3 className={css.heading}>{t('nav')}</h3>
        <p className={css.intro}>{t('offlineGuide')}</p>
        {snapshot?.status === 'unavailable' ? <p className={css.readOnly}>{t('formUnavailable')}</p> : null}
      </section>
    )
  }

  /** Write one field of the selected device's prefs entry; failures surface as a transient notice. */
  const writePref = (field: string, v: string | boolean | number | Record<string, string>): void => {
    if (form === undefined || !writable) return
    setNotice('')
    void form.mutate([{ op: 'set', path: ['devicePrefs', selected.sn, field], value: v }])
      .then((landed: boolean) => { if (!landed) setNotice(t('saveFailed')) })
      .catch(() => { setNotice(t('saveFailed')) })
  }

  /** Commit the link draft: a valid or empty URL writes; an invalid one flags and stays editable. */
  const confirmLink = (): void => {
    if (linkDraft === null) return
    if (linkDraft === '' || isHttpUrl(linkDraft)) {
      setLinkRejected(false)
      setLinkDraft(null)
      writePref('mKeyLinkTarget', linkDraft)
    } else {
      setLinkRejected(true)
    }
  }

  /** Swap the healed translation pair with one two-op batch — from the healed
   * view, so a dirty stored pair lands clean — failures surface as the same
   * transient notice. */
  const swapPair = (): void => {
    if (form === undefined || !writable) return
    setNotice('')
    void form.mutate([
      { op: 'set', path: ['devicePrefs', selected.sn, 'translationSource'], value: prefs.translationTarget },
      { op: 'set', path: ['devicePrefs', selected.sn, 'translationTarget'], value: prefs.translationSource },
    ])
      .then((landed: boolean) => { if (!landed) setNotice(t('saveFailed')) })
      .catch(() => { setNotice(t('saveFailed')) })
  }

  /** Write one global (non-per-device) field; failures surface as the same notice. */
  const writeGlobal = (field: string, v: string): void => {
    if (form === undefined || !writable) return
    setNotice('')
    void form.mutate([{ op: 'set', path: [field], value: v }])
      .then((landed: boolean) => { if (!landed) setNotice(t('saveFailed')) })
      .catch(() => { setNotice(t('saveFailed')) })
  }

  /** Dispatch one DPI value to the selected device; the firmware never acknowledges. */
  const applyDpi = (raw: string): void => {
    const dpiValue = Number(raw)
    if (!Number.isFinite(dpiValue) || dpiValue <= 0) return
    setDpiError('')
    void props.setDpi(selected.sn, dpiValue).then((result) => {
      if (result.ok) setNotice(t('dpiApplied', { sn: selected.sn }))
      else setDpiError(result.error.message)
    })
  }

  const deviceName = t('deviceName')
  const lowBattery = selected.battery !== null && selected.battery <= LOW_BATTERY_PERCENT
  // Display priority: this session's optimistic dispatch (the firmware never
  // acknowledges), then the hardware broadcast — the connect-time dpiChanged
  // gear is the device's authoritative state and outranks the preference,
  // which may record a dispatch the firmware never applied — then the
  // per-SN persisted preference as the never-broadcasted fallback, then the
  // placeholder.
  const dispatchedDpi = selectedSn === undefined ? undefined : dpiDispatched[selectedSn]
  const shownDpi = dispatchedDpi !== undefined
    ? String(dispatchedDpi)
    : selectedHardwareDpi !== null
      ? String(selectedHardwareDpi)
      : prefs.savedDpi !== null
        ? String(prefs.savedDpi)
        : dpiPick

  return (
    <section className={css.section} aria-label={t('nav')}>
      <h3 className={css.heading}>{t('nav')}</h3>
      <p className={css.intro}>{t('intro', { count: String(devices.length) })}</p>
      {snapshot?.status === 'unavailable' ? <p className={css.readOnly}>{t('formUnavailable')}</p> : null}
      {writable ? null : <p className={css.readOnly}>{t('formReadOnly')}</p>}

      <div className={css.carousel}>
        <button type="button" className={css.arrow} aria-label={t('prevDevice')} disabled={devices.length < 2}
          onClick={() => { setIndex((at + devices.length - 1) % devices.length) }}>
          <ChevronGlyph direction="left" />
        </button>
        <div className={css.slide}>
          <MouseArt label={t('deviceArtLabel')} />
          <p className={css.caption}>{deviceName}</p>
        </div>
        <button type="button" className={css.arrow} aria-label={t('nextDevice')} disabled={devices.length < 2}
          onClick={() => { setIndex((at + 1) % devices.length) }}>
          <ChevronGlyph direction="right" />
        </button>
        <div className={css.dots} role="group" aria-label={t('chooseDevice')}>
          {devices.map((device, k) => (
            <button key={device.sn} type="button" aria-pressed={k === at}
              aria-label={t('switchTo', { name: t('deviceName') })}
              onClick={() => { setIndex(k) }}>
              <span />
            </button>
          ))}
        </div>
      </div>

      <fieldset className={css.fieldset} aria-label={t('currentSettings')} disabled={!writable}>
        <div className={css.row}>
          <span className={css.rowLabel}>{t('snRow')}</span>
          <div className={css.rowControl}><span className={css.serial}>{selected.sn}</span></div>
        </div>
        <div className={css.row}>
          <span className={css.rowLabel}>{t('connectionMode')}</span>
          <div className={css.rowControl}>
            <span className={css.mutedVal}>
              <ConnectionGlyph mode={selected.mode} />
              {selected.mode === 'BLE' ? t('transportBle') : t('transportUsbReceiver')}
            </span>
          </div>
        </div>
        <div className={css.row}>
          <span className={css.rowLabel}>{t('batteryRow')}</span>
          <div className={css.rowControl}>
            <span className={`${css.mutedVal} ${lowBattery ? css.mutedValLow : ''}`}>
              <BatteryGlyph />
              {selected.battery === null ? t('batteryUnknown') : t('battery', { value: String(selected.battery) })}
            </span>
          </div>
        </div>
        <div className={css.row}>
          <span className={css.rowLabel}>
            {t('voiceTyping')}
            <Tooltip label={t('voiceTypingHint')} side="bottom" delayMs={400} maxWidth={360}>
              <span className={css.hint}><InfoGlyph /></span>
            </Tooltip>
          </span>
          <div className={css.rowControl}>
            {/* Punctuation toggle hidden until the recognition engine exposes the parameter;
                the pref stays persisted so re-enabling is a UI-only change. */}
            <PickerSelect label={t('voiceTypingLang')} value={prefs.language}
              options={LANGUAGE_OPTIONS.map(option => ({ value: option.value, label: t(option.labelKey) }))}
              onChange={(next) => { writePref('language', next) }} />
          </div>
        </div>
        <div className={css.row}>
          <span className={css.rowLabel}>{t('voiceTranslation')}</span>
          <div className={css.rowControl}>
            <PickerSelect label={t('sourceLabel')} value={prefs.translationSource}
              options={LANGUAGE_OPTIONS.map(option => ({ value: option.value, label: t(option.labelKey) }))}
              onChange={(next) => {
                if (next === prefs.translationTarget) swapPair()
                else writePref('translationSource', next)
              }} />
            <span className={css.transSep} aria-hidden="true"><ChevronGlyph direction="right" /></span>
            <PickerSelect label={t('targetLabel')} value={prefs.translationTarget}
              options={LANGUAGE_OPTIONS.map(option => ({ value: option.value, label: t(option.labelKey) }))}
              onChange={(next) => {
                if (next === prefs.translationSource) swapPair()
                else writePref('translationTarget', next)
              }} />
          </div>
        </div>
        <div className={css.row}>
          <span className={css.rowLabel}>
            {t('dpiRow')}
            <Tooltip label={t('dpiHint')} side="bottom" delayMs={400} maxWidth={360}>
              <span className={css.hint}><InfoGlyph /></span>
            </Tooltip>
          </span>
          <div className={css.rowControl}>
            <PickerSelect label={t('dpiRow')} value={shownDpi}
              options={[
                ...(shownDpi === '' ? [{ value: '', label: t('dpiPick'), disabled: true }] : []),
                ...state.dpiOptions.map(option => ({ value: String(option), label: String(option) })),
              ]}
              onChange={(picked) => {
                setDpiPick(picked)
                if (selectedSn !== undefined) {
                  setDpiDispatched(prev => ({ ...prev, [selectedSn]: Number(picked) }))
                }
                writePref('dpi', Number(picked))
                applyDpi(picked)
              }} />
          </div>
        </div>
        <div className={css.row}>
          <span className={css.rowLabel}>
            {t('mKeyRow')}
            <Tooltip label={t('mKeyHint')} side="bottom" delayMs={400} maxWidth={360}>
              <span className={css.hint}><InfoGlyph /></span>
            </Tooltip>
          </span>
          <div className={css.rowControl}>
            <PickerSelect label={t('mKeyRow')} value={prefs.mKey}
              options={M_ACTION_OPTIONS.map(option => ({ value: option.value, label: t(option.labelKey) }))}
              onChange={(next) => { writePref('keyBindings', { [String(M_KEY)]: next }) }} />
          </div>
        </div>
        {prefs.mKey === 'screenshot' && !state.textSelection.signedIn && (
          <p className={css.readOnly}>{t('mKeyNeedLogin')}</p>
        )}
        {prefs.mKey === 'screenshot' && state.screenRecordingPermitted === false && (
          <p className={css.readOnly}>{t('mKeyNeedScreenPermission')}</p>
        )}
        {prefs.mKey === 'screenshot' && (
          <div className={css.row}>
            <span className={css.rowLabel}>
              {t('wordDirRow')}
              <Tooltip label={t('wordDirHint')} side="bottom" delayMs={400} maxWidth={360}>
                <span className={css.hint}><InfoGlyph /></span>
              </Tooltip>
            </span>
            <div className={css.linkControl}>
              <div className={css.linkFields}>
                <input
                  type="text"
                  className={css.linkInput}
                  aria-label={t('wordDirRow')}
                  aria-invalid={wordDirInvalid ? 'true' : undefined}
                  placeholder={t('wordDirPlaceholder')}
                  value={wordDirDraft ?? wordSaveDir}
                  onChange={(event) => { setWordDirDraft(event.target.value); setWordDirRejected(false) }}
                />
                {directoryPicker !== undefined && (
                  <Button variant="outline" size="md" onClick={() => {
                    void directoryPicker.pick().then((path) => {
                      if (path !== null) { setWordDirDraft(path); setWordDirRejected(false) }
                    }).catch(() => undefined)
                  }}>
                    {t('wordDirBrowse')}
                  </Button>
                )}
                <Button variant="primary" size="md" disabled={wordDirDraft === null} onClick={confirmWordDir}>
                  {t('wordDirConfirm')}
                </Button>
              </div>
              {wordDirInvalid ? <span className={css.linkError}>{t('wordDirInvalid')}</span> : null}
            </div>
          </div>
        )}
        {prefs.mKey === 'link' && (
          <div className={css.row}>
            <span className={css.rowLabel}>
              {t('linkRow')}
              <Tooltip label={t('linkHint')} side="bottom" delayMs={400} maxWidth={360}>
                <span className={css.hint}><InfoGlyph /></span>
              </Tooltip>
            </span>
            <div className={css.linkControl}>
              <div className={css.linkFields}>
                <input
                  type="text"
                  inputMode="url"
                  className={css.linkInput}
                  aria-label={t('linkRow')}
                  aria-invalid={linkInvalid ? 'true' : undefined}
                  placeholder={t('linkPlaceholder')}
                  value={linkDraft ?? prefs.mKeyLinkTarget}
                  onChange={(event) => { setLinkDraft(event.target.value); setLinkRejected(false) }}
                />
                <Button variant="primary" size="md" disabled={linkDraft === null} onClick={confirmLink}>
                  {t('linkConfirm')}
                </Button>
              </div>
              {linkInvalid ? <span className={css.linkError}>{t('linkInvalid')}</span> : null}
            </div>
          </div>
        )}
        <div className={css.row}>
          <span className={css.rowLabel}>
            {t('speechKey')}
            <Tooltip label={t('speechKeyHint')} side="bottom" delayMs={400} maxWidth={360}>
              <span className={css.hint}><InfoGlyph /></span>
            </Tooltip>
          </span>
          <div className={css.rowControl}>
            <div className={css.radioGroup} role="radiogroup" aria-label={t('speechKey')}>
              <label>
                <input type="radio" name="voice-mouse-speech-key" checked={prefs.speechKeyMode === 'input'}
                  onChange={() => { writePref('speechKeyMode', 'input') }} />
                {t('speechKeyTyping')}
              </label>
              <label>
                <input type="radio" name="voice-mouse-speech-key" checked={prefs.speechKeyMode === 'translate'}
                  onChange={() => { writePref('speechKeyMode', 'translate') }} />
                {t('speechKeyTranslation')}
              </label>
            </div>
          </div>
        </div>
        <div className={css.row}>
          <span className={css.rowLabel}>
            {t('aiKey')}
            <Tooltip label={t('aiKeyHint')} side="bottom" delayMs={400} maxWidth={360}>
              <span className={css.hint}><InfoGlyph /></span>
            </Tooltip>
          </span>
          <div className={css.rowControl}>
            <PickerSelect label={t('aiKey')} value={prefs.aiKeyAction}
              options={[
                { value: 'chat', label: t('aiKeyChat') },
                { value: 'disabled', label: t('actionDisabled') },
              ]}
              onChange={(next) => { writePref('aiKeyAction', next) }} />
          </div>
        </div>
        <div className={css.row}>
          <span className={css.rowLabel}>
            {t('bubblePosition')}
            <Tooltip label={t('bubblePositionHint')} side="bottom" delayMs={400} maxWidth={360}>
              <span className={css.hint}><InfoGlyph /></span>
            </Tooltip>
          </span>
          <div className={css.rowControl}>
            <PickerSelect label={t('bubblePosition')} value={normalizePosition(value?.bubblePosition)}
              options={POSITION_OPTIONS.map(option => ({ value: option.value, label: t(option.labelKey) }))}
              onChange={(next) => { writeGlobal('bubblePosition', next) }} />
          </div>
        </div>
      </fieldset>

      {notice === '' ? null : <p className={css.notice} role="status">{notice}</p>}
      {dpiError === '' ? null : <p className={css.error} role="alert">{dpiError}</p>}
    </section>
  )
}
