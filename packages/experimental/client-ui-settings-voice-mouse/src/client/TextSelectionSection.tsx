/** The 划词翻译 settings section: master switch, direction mode, and the pinned pair. */

import { useEffect, useState, useSyncExternalStore } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { VoiceMouseInjected } from './mount.ts'
import css from './VoiceMouse.module.css'
import { PickerSelect } from './PickerSelect.tsx'
import { LANGUAGE_OPTIONS, normalizeLanguage } from './DeviceSettingsSection.tsx'

/** Full section props: runtime share, injected share, and the locale seat. */
export type TextSelectionSectionProps = PropsRuntime<'settings.section'>
  & PropsLocale<'settings.voiceMouse'> & InjectFace<VoiceMouseInjected>

/** Language option rows shared with the voice-translation pair. */
interface Row { readonly value: string; readonly label: string }

/**
 * Render the 划词 section: master switch, auto/pinned direction, and the
 * pinned source/target pickers. Returns null while the build reports the
 * capture pipeline unsupported (the section slot itself stays unregistered).
 * @param props - locale, runtime hooks, and injected actions.
 * @returns the section, or null when unsupported.
 */
export function TextSelectionSection(props: TextSelectionSectionProps) {
  const { t } = props
  const state = props.useVoiceMouse(snapshot => snapshot)
  const textSelection = state.textSelection
  const form = props.configForm()
  const snapshot = useSyncExternalStore(
    onStoreChange => form?.subscribe(onStoreChange) ?? (() => {}),
    () => form?.getSnapshot(),
  )
  const value = snapshot?.value as Record<string, unknown> | undefined
  const writable = snapshot?.writable ?? false
  const [notice, setNotice] = useState('')
  useEffect(() => {
    if (notice === '') return
    const timer = setTimeout(() => { setNotice('') }, 2600)
    return () => { clearTimeout(timer) }
  }, [notice])

  if (textSelection === undefined || !textSelection.supported) return null
  const enabled = readBoolean(value, 'textSelectionEnabled', true)
  const autoTranslate = readBoolean(value, 'textSelectionAutoTranslate', false)
  const mode = value?.textSelectionMode === 'pinned' ? 'pinned' : 'auto'
  const pinnedFrom = normalizeLanguage(readString(value, 'textSelectionPinnedFrom', 'auto'), 'auto')
  const translationTo = normalizeLanguage(readString(value, 'textSelectionTranslationTo', 'en'), 'en')

  /** Write one flat field; failures surface as a transient notice. */
  const writePref = (field: string, v: string | boolean): void => {
    if (form === undefined || !writable) return
    void form.mutate([{ op: 'set', path: [field], value: v }]).catch(() => { setNotice(t('saveFailed')) })
  }

  const languageRows: Row[] = [{ value: 'auto', label: t('textSelectionAutoDetect') },
    ...LANGUAGE_OPTIONS.map(option => ({ value: option.value, label: t(option.labelKey) }))]
  const targetRows: Row[] = LANGUAGE_OPTIONS.map(option => ({ value: option.value, label: t(option.labelKey) }))

  return (
    <section className={css.section} aria-label={t('textSelectionNav')}>
      <h3 className={css.heading}>{t('textSelectionNav')}</h3>
      <p className={css.intro}>{t('textSelectionIntro')}</p>
      {!textSelection.signedIn ? <p className={css.readOnly}>{t('textSelectionNeedLogin')}</p> : null}
      {snapshot?.status === 'unavailable' ? <p className={css.readOnly}>{t('formUnavailable')}</p> : null}
      {notice !== '' ? <p className={css.readOnly} role="status">{notice}</p> : null}
      <div className={css.row}>
        <span className={css.rowLabel}>{t('textSelectionEnabled')}</span>
        <div className={css.rowControl}>
          <button type="button" role="switch" aria-checked={enabled} aria-label={t('textSelectionEnabled')}
            className={`${css.switch} ${enabled ? css.switchOn : ''}`}
            disabled={!writable}
            onClick={() => { writePref('textSelectionEnabled', !enabled) }}>
            <span />
          </button>
        </div>
      </div>
      <div className={css.row}>
        <span className={css.rowLabel}>{t('textSelectionAutoTranslate')}</span>
        <div className={css.rowControl}>
          <button type="button" role="switch" aria-checked={autoTranslate} aria-label={t('textSelectionAutoTranslate')}
            className={`${css.switch} ${autoTranslate ? css.switchOn : ''}`}
            disabled={!writable}
            onClick={() => { writePref('textSelectionAutoTranslate', !autoTranslate) }}>
            <span />
          </button>
        </div>
      </div>
      <div className={css.row}>
        <span className={css.rowLabel}>{t('textSelectionMode')}</span>
        <div className={css.rowControl}>
          <PickerSelect label={t('textSelectionMode')} value={mode} disabled={!writable}
            options={[{ value: 'auto', label: t('textSelectionModeAuto') }, { value: 'pinned', label: t('textSelectionModePinned') }]}
            onChange={(next) => { writePref('textSelectionMode', next) }} />
        </div>
      </div>
      {mode === 'pinned' ? (
        <>
          <div className={css.row}>
            <span className={css.rowLabel}>{t('textSelectionPinnedFrom')}</span>
            <div className={css.rowControl}>
              <PickerSelect label={t('textSelectionPinnedFrom')} value={pinnedFrom} disabled={!writable}
                options={languageRows} onChange={(next) => { writePref('textSelectionPinnedFrom', next) }} />
            </div>
          </div>
          <div className={css.row}>
            <span className={css.rowLabel}>{t('textSelectionTranslationTo')}</span>
            <div className={css.rowControl}>
              <PickerSelect label={t('textSelectionTranslationTo')} value={translationTo} disabled={!writable}
                options={targetRows} onChange={(next) => { writePref('textSelectionTranslationTo', next) }} />
            </div>
          </div>
        </>
      ) : null}
    </section>
  )
}

function readBoolean(value: Record<string, unknown> | undefined, field: string, fallback: boolean): boolean {
  const raw = value?.[field]
  return typeof raw === 'boolean' ? raw : fallback
}

function readString(value: Record<string, unknown> | undefined, field: string, fallback: string): string {
  const raw = value?.[field]
  return typeof raw === 'string' && raw !== '' ? raw : fallback
}
