/**
 * Hard lock over the main area while no mouse is online: the product is
 * hardware-bound, so a signed-in main surface with zero online devices blocks
 * further use. Sessions that were already running keep executing underneath —
 * the overlay covers without unmounting, so drafts and output survive, and the
 * gateway catalog is retained Host-side for exactly this case. Keyboard reach
 * equals pointer reach while locked: every frame column under the cover goes
 * inert, a focus displaced from them lands on the cover, and the cover is the
 * last dialog in the document, which suspends every command for the duration.
 * Body-portaled dialogs that are already open keep their own scope and stay
 * interactive.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { UseSessions } from '@deepseek-ai/dsh-client-ui-session/client'
import { focusWithoutRing } from '@deepseek-ai/dsh-client-ui-primitives'
import type { VoiceMouseSnapshot, VoiceMouseSource } from '@deepseek-ai/dsh-experimental-api-voice-mouse/client'
import css from './VoiceMouse.module.css'

/** Offline hold before the lock appears; the SDK's disconnect event already
 *  debounces radio flaps internally, so this only smooths one poll gap. */
const OFFLINE_CONFIRM_MS = 200
/** Device enumeration grace after boot: never flash the lock at startup. */
const STARTUP_GRACE_MS = 8_000

/** Selects one value out of the device snapshot; the renderer binds the source. */
type VoiceMouseSeat = <T>(select: (snapshot: VoiceMouseSnapshot) => T) => T

/**
 * Locate the shell frame around a mounted overlay entry. Slot entries render
 * inside wrapper elements, so the overlay layer is found by its hook instead of
 * a fixed parent distance.
 * @param root - the mounted overlay root.
 * @returns the overlay layer and the frame that owns it, or undefined when the
 * entry renders outside the shell frame.
 */
function shellFrameOf(root: HTMLElement | null): { layer: HTMLElement; frame: HTMLElement | null } | undefined {
  const layer = root?.closest<HTMLElement>('[data-shell-overlay]') ?? null
  return layer === null ? undefined : { layer, frame: layer.parentElement }
}

/** The overlay entry's prop shares: the renderer's global sessions seat plus the plugin's inject face. */
export interface MouseOfflineOverlayProps {
  /** Locale seat for the dictionary namespace. */
  t: (key: 'overlayTitle' | 'overlayDesc' | 'overlayTasks') => string
  /** Device-snapshot hook bound from the inject hooks compartment. */
  useVoiceMouse: VoiceMouseSeat
  /** Standing sessions seat; counts sessions still running under the lock. */
  useSessions: UseSessions
}

/** Structural share the inject compartment declares: the bare observable source. */
export type MouseOfflineOverlayInject = { hooks: { voiceMouse: VoiceMouseSource } }

/**
 * Render the offline lock: nothing while a device is online (or the service
 * is absent, or the debounce windows have not elapsed), otherwise a
 * non-dismissable cover that also makes every frame column outside the overlay
 * layer inert and carries a focus displaced from them.
 * @param props - locale, device snapshot hook, and the sessions seat.
 * @returns the cover, or null while unlocked.
 */
export function MouseOfflineOverlay({ t, useVoiceMouse, useSessions }: MouseOfflineOverlayProps) {
  const status = useVoiceMouse(snapshot => ({
    count: snapshot.devices.length,
    // A terminal stream failure means the Host side never served the
    // namespace (non-win32 hosts, test scaffolds): absent service is not
    // "offline" — no service, no lock.
    served: snapshot.error === undefined,
  }))
  const offline = status.served && status.count === 0
  const runningCount = useSessions(sessions => Object.values(sessions.byId)
    .filter(summary => summary.running).length)

  const [graceOver, setGraceOver] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => { setGraceOver(true) }, STARTUP_GRACE_MS)
    return () => { clearTimeout(timer) }
  }, [])

  const [locked, setLocked] = useState(false)
  useEffect(() => {
    if (!graceOver || !offline) {
      setLocked(false)
      return
    }
    const timer = setTimeout(() => { setLocked(true) }, OFFLINE_CONFIRM_MS)
    return () => { clearTimeout(timer) }
  }, [graceOver, offline])

  // Cover from the sidebar's right edge so navigation and settings stay
  // usable: mirror the frame's first grid column and track its width.
  const rootRef = useRef<HTMLDivElement>(null)
  const [left, setLeft] = useState(0)
  useEffect(() => {
    if (!locked || typeof ResizeObserver === 'undefined') return
    const frame = rootRef.current?.parentElement?.parentElement
    if (frame === undefined || frame === null) return
    const measure = (): void => {
      const first = getComputedStyle(frame).gridTemplateColumns.split(' ')[0] ?? ''
      setLeft(Number.parseFloat(first) || 0)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(frame)
    return () => { observer.disconnect() }
  }, [locked])

  // Keyboard reach must equal pointer reach: the cover hides every frame
  // column, so each one outside the overlay layer goes inert and a focus
  // displaced from them lands on the cover. Cleanup releases only the inert
  // attributes this lock set, and returns focus only while the user left it on
  // the cover or on nothing.
  const coverRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!locked) return
    const cover = coverRef.current
    if (cover === null) return
    const shell = shellFrameOf(rootRef.current)
    if (shell === undefined || shell.frame === null) {
      console.warn('voice-mouse: offline lock is mounted outside the shell frame; keyboard input under the cover is not blocked')
      return
    }
    const { layer, frame } = shell
    const covered = [...frame.children].filter(column => column !== layer)
    const active = document.activeElement
    const displaced = active instanceof HTMLElement && covered.some(column => column.contains(active))
    const owned: Element[] = []
    for (const column of covered) {
      if (column.hasAttribute('inert')) continue
      column.setAttribute('inert', '')
      owned.push(column)
    }
    if (displaced) focusWithoutRing(cover)
    return () => {
      for (const column of owned) column.removeAttribute('inert')
      const current = document.activeElement
      if (displaced && active instanceof HTMLElement && active.isConnected
        && (current === null || current === document.body || current === cover)) {
        focusWithoutRing(active)
      }
    }
  }, [locked])

  if (!locked) return null
  return (
    <div ref={rootRef} className={css.offlineRoot}>
      {/* While no body-portaled dialog is open, the cover is the last dialog in
          the document; no command allows its scope, so shortcuts suspend. */}
      <div
        ref={coverRef}
        className={css.offlineCover}
        style={{ left: `${String(left)}px` }}
        role="dialog"
        aria-modal="true"
        aria-label={t('overlayTitle')}
        data-shortcut-modal="voice-mouse-offline"
        tabIndex={-1}
      >
        <div className={css.offlineCard}>
          <div className={css.offlineIcon}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" className={css.offlineIconGlyph}>
              <rect x="7" y="3" width="10" height="18" rx="5" />
              <line x1="12" y1="6.5" x2="12" y2="10" />
              <line x1="3.5" y1="3.5" x2="20.5" y2="20.5" className={css.offlineIconSlash} />
            </svg>
          </div>
          <div className={css.offlineTitle}>{t('overlayTitle')}</div>
          <p className={css.offlineDesc}>{t('overlayDesc')}</p>
          {runningCount > 0 && (
            <div className={css.offlineTasks}>
              <span className={css.offlineTasksDot} />
              {t('overlayTasks').replace('{count}', String(runningCount))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
