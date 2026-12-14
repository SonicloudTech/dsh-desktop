// @vitest-environment jsdom
/**
 * The offline hard lock: absent service never locks; offline locks only after the startup grace plus the debounce,
 * recovers instantly, and keeps keyboard reach equal to pointer reach while locked.
 */
import { cleanup, render, screen } from '@testing-library/react'
import { act, type ReactElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MouseOfflineOverlay, type MouseOfflineOverlayProps } from '../src/client/MouseOfflineOverlay.tsx'
import { zh } from '../src/client/locales.ts'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const t = (key: keyof typeof zh) => zh[key] as string

/** One controllable device snapshot; `error` set means the service never served. */
let snapshot: { devices: unknown[]; error?: string }
let sessions: Record<string, { running: boolean }>

const props: MouseOfflineOverlayProps = {
  t: t as unknown as MouseOfflineOverlayProps['t'],
  useVoiceMouse: select => select(snapshot as unknown as Parameters<typeof select>[0]),
  useSessions: select => select({ byId: sessions } as Parameters<typeof select>[0]),
}

function mount(): void {
  render(<MouseOfflineOverlay {...props} />)
}

/** The lock cover; null while unlocked. */
const cover = () => screen.queryByRole('dialog', { name: zh.overlayTitle })

/** Advance the fake clock one step so timer→state→effect cascades flush between steps. */
function step(ms: number): void {
  act(() => { vi.advanceTimersByTime(ms) })
}

/** Pass the startup grace and the offline debounce. */
function engage(): void {
  step(8_000)
  step(300)
}

function requireElement<T extends Element>(root: HTMLElement, selector: string): T {
  const element = root.querySelector<T>(selector)
  if (element === null) throw new Error(`shell fixture lacks ${selector}`)
  return element
}

interface Shell {
  frame: HTMLElement
  sidebar: HTMLElement
  main: HTMLElement
  rightbar: HTMLElement
  bottom: HTMLElement
  layer: HTMLElement
  handle: HTMLElement
  session: HTMLButtonElement
  composer: HTMLInputElement
  /** Re-render the host so the overlay reads the current device snapshot. */
  rerender: () => void
}

/**
 * Frame-shaped host mirroring the real shell: the sidebar column, the other columns the cover hides, the overlay layer
 * with a wrapper around the slot entry, then the drag handle.
 */
function mountShell(): Shell {
  // A fresh element per render: React skips re-rendering an identical element.
  const tree = (): ReactElement => (
    <div data-testid="frame">
      <div data-testid="sidebar"><button type="button">session</button></div>
      <div data-testid="main"><input aria-label="composer" /></div>
      <div data-testid="rightbar"><textarea aria-label="terminal" /></div>
      <div data-testid="bottom"><button type="button">status</button></div>
      <div data-testid="layer" data-shell-overlay>
        <div data-slot><MouseOfflineOverlay {...props} /></div>
      </div>
      <div data-testid="handle" data-side="sidebar" />
    </div>
  )
  const view = render(tree())
  const node = (id: string): HTMLElement => screen.getByTestId(id)
  return {
    frame: node('frame'), sidebar: node('sidebar'), main: node('main'), rightbar: node('rightbar'),
    bottom: node('bottom'), layer: node('layer'), handle: node('handle'),
    session: requireElement(node('sidebar'), 'button'),
    composer: requireElement(node('main'), 'input'),
    rerender: () => { view.rerender(tree()) },
  }
}

describe('MouseOfflineOverlay', () => {
  it('never locks while a device is online', () => {
    vi.useFakeTimers()
    snapshot = { devices: [{ sn: 'SN1' }] }
    sessions = {}
    mount()
    act(() => { vi.advanceTimersByTime(60_000) })
    expect(cover()).toBeNull()
  })

  it('never locks when the service never served (absent namespace reads not-offline)', () => {
    vi.useFakeTimers()
    snapshot = { devices: [], error: 'stream ended before its first frame' }
    sessions = {}
    mount()
    act(() => { vi.advanceTimersByTime(60_000) })
    expect(cover()).toBeNull()
  })

  it('locks only after the startup grace plus the offline debounce', () => {
    vi.useFakeTimers()
    snapshot = { devices: [] }
    sessions = {}
    mount()
    step(8_000)
    step(100)
    expect(cover()).toBeNull()
    step(200)
    expect(cover()).not.toBeNull()
    expect(screen.getByText(zh.overlayTitle)).toBeDefined()
  })

  it('recovers instantly when a device comes back online', () => {
    vi.useFakeTimers()
    snapshot = { devices: [] }
    sessions = {}
    const view = render(<MouseOfflineOverlay {...props} />)
    step(8_000)
    step(300)
    expect(cover()).not.toBeNull()
    snapshot = { devices: [{ sn: 'SN1' }] }
    view.rerender(<MouseOfflineOverlay {...props} />)
    // No timer advance: any device online clears the lock synchronously.
    expect(cover()).toBeNull()
  })

  it('shows the running-task line only while sessions run underneath', () => {
    vi.useFakeTimers()
    snapshot = { devices: [] }
    sessions = { a: { running: true }, b: { running: true } }
    mount()
    step(8_000)
    step(3_100)
    expect(screen.getByText(zh.overlayTasks.replace('{count}', '2'))).toBeDefined()
  })

  it('hides the running-task line with nothing running', () => {
    vi.useFakeTimers()
    snapshot = { devices: [] }
    sessions = { a: { running: false } }
    mount()
    step(8_000)
    step(3_100)
    expect(screen.queryByText(zh.overlayTasks.replace('{count}', '1'))).toBeNull()
  })

  it('makes every frame column outside the overlay layer inert, and releases them on unlock', () => {
    vi.useFakeTimers()
    snapshot = { devices: [] }
    sessions = {}
    const shell = mountShell()
    engage()
    expect(cover()).not.toBeNull()
    const columns = [shell.sidebar, shell.main, shell.rightbar, shell.bottom, shell.handle]
    for (const column of columns) {
      expect(column.hasAttribute('inert')).toBe(true)
    }
    expect(shell.layer.hasAttribute('inert')).toBe(false)
    snapshot = { devices: [{ sn: 'SN1' }] }
    shell.rerender()
    expect(cover()).toBeNull()
    for (const column of columns) {
      expect(column.hasAttribute('inert')).toBe(false)
    }
  })

  it('declares the cover as a focusable modal dialog with a shortcut scope of its own', () => {
    vi.useFakeTimers()
    snapshot = { devices: [] }
    sessions = {}
    mountShell()
    engage()
    expect(cover()?.getAttribute('aria-modal')).toBe('true')
    expect(cover()?.getAttribute('data-shortcut-modal')).toBe('voice-mouse-offline')
    expect(cover()?.getAttribute('tabindex')).toBe('-1')
  })

  it('carries a focus displaced from a locked column onto the cover and returns it on unlock', () => {
    vi.useFakeTimers()
    snapshot = { devices: [] }
    sessions = {}
    const shell = mountShell()
    shell.composer.focus()
    engage()
    expect(document.activeElement).toBe(cover())
    snapshot = { devices: [{ sn: 'SN1' }] }
    shell.rerender()
    expect(document.activeElement).toBe(shell.composer)
  })

  it('displaces a focus that sits in the sidebar column too', () => {
    vi.useFakeTimers()
    snapshot = { devices: [] }
    sessions = {}
    const shell = mountShell()
    shell.session.focus()
    engage()
    expect(document.activeElement).toBe(cover())
  })

  it('leaves a focus outside the locked columns where it is', () => {
    vi.useFakeTimers()
    snapshot = { devices: [] }
    sessions = {}
    const shell = mountShell()
    // A body-portaled dialog sits outside the frame, like the settings panel.
    const dialogInput = document.createElement('input')
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    dialog.append(dialogInput)
    document.body.append(dialog)
    try {
      dialogInput.focus()
      engage()
      expect(cover()).not.toBeNull()
      expect(document.activeElement).toBe(dialogInput)
      snapshot = { devices: [{ sn: 'SN1' }] }
      shell.rerender()
      expect(document.activeElement).toBe(dialogInput)
    } finally {
      dialog.remove()
    }
  })

  it('does not pull focus back once the user placed it elsewhere during the lock', () => {
    vi.useFakeTimers()
    snapshot = { devices: [] }
    sessions = {}
    const shell = mountShell()
    shell.composer.focus()
    engage()
    // The lock first carries the focus onto the cover; only then does the user move it.
    expect(document.activeElement).toBe(cover())
    shell.session.focus()
    snapshot = { devices: [{ sn: 'SN1' }] }
    shell.rerender()
    expect(document.activeElement).toBe(shell.session)
  })

  it('releases only the inert attributes the lock set', () => {
    vi.useFakeTimers()
    snapshot = { devices: [] }
    sessions = {}
    const shell = mountShell()
    shell.rightbar.setAttribute('inert', '')
    engage()
    expect(shell.main.hasAttribute('inert')).toBe(true)
    snapshot = { devices: [{ sn: 'SN1' }] }
    shell.rerender()
    expect(shell.main.hasAttribute('inert')).toBe(false)
    expect(shell.rightbar.hasAttribute('inert')).toBe(true)
  })

  it('renders the cover without locking anything when mounted outside the shell frame', () => {
    vi.useFakeTimers()
    snapshot = { devices: [] }
    sessions = {}
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    mount()
    engage()
    expect(cover()).not.toBeNull()
    expect(warn).toHaveBeenCalledTimes(1)
  })
})
