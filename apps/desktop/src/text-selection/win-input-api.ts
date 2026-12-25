/**
 * Windows native input symbols for text selection: one loaded seam following
 * `foreground.ts` — production resolves koffi, tests inject fakes. Coordinates
 * for the toolbar stay in Electron DIPs. Native hit testing uses the screen
 * point from the same sample as the cursor handle. This module reads key
 * states and window classes, tracks the clipboard sequence and injects the copy
 * shortcut (one four-event `SendInput` batch).
 * @module desktop/text-selection/win-input-api
 */

/** Keyboard/mouse virtual-key codes the poll watches. */
export const VK = {
  lbutton: 0x01,
  rbutton: 0x02,
  back: 0x08,
  tab: 0x09,
  return: 0x0d,
  escape: 0x1b,
  space: 0x20,
  delete: 0x2e,
  shift: 0x10,
  control: 0x11,
  menu: 0x12,
  lwin: 0x5b,
  rwin: 0x5c,
} as const

/**
 * Foreground window classes where Ctrl+C is destructive or meaningless: the
 * desktop and Explorer copy files (CF_HDROP, unrecoverable), terminals
 * receive it as an interrupt.
 */
export const TEXT_CONTEXT_BLOCKED_CLASSES: readonly string[] = [
  'Progman', 'WorkerW', 'CabinetWClass', 'ExploreWClass',
  'CASCADIA_HOSTING_WINDOW_CLASS', 'ConsoleWindowClass', 'mintty',
]

/** Editing keys, letters, digits and OEM punctuation. */
export const EDITABLE_VK_RANGES: readonly { from: number; to: number }[] = [
  { from: VK.tab, to: VK.tab },
  { from: VK.return, to: VK.return },
  { from: VK.space, to: VK.space },
  { from: 0x30, to: 0x39 },
  { from: 0x41, to: 0x5a },
  { from: 0xba, to: 0xc0 },
  { from: 0xdb, to: 0xdf },
]

/** Only the mixed-content windows that need a pointer check before copying. */
export interface SelectionPointer {
  app: 'wechat' | 'wps'
  /** Distinguish separate windows using the same renderer class. */
  rootWindow: number
  /** Null when the pointer cannot be tied to the foreground window. */
  control: string | null
  textCursor: boolean
  /** Recheck the sampled point even if the user has since moved the mouse. */
  isCurrent: () => boolean
}

/** The native symbol table text selection reads. */
export interface WinInputApi {
  /** `GetAsyncKeyState` high bit as a boolean. */
  isKeyDown(vk: number): boolean
  /** Windows class or macOS bundle identifier, falling back to the app name. */
  foregroundClassName(): string | null
  /** Inspect a recognized mixed-content window at the press or release point in screen DIPs. */
  selectionPointer?(foreground: string, point: { x: number; y: number }, pressed: boolean): SelectionPointer | null
  /** Distinguish Windows foreground windows sharing the same class. */
  foregroundWindow?(): number | null
  /** The clipboard's current `GetClipboardSequenceNumber`, 0 on failure. */
  clipboardSequence(): number
  /** Inject the Ctrl+C chord through one `SendInput` batch; false on failure. */
  sendCopyShortcut(): boolean
  /** Live user locale name (BCP-47) from the OS, or `null` when the read fails. */
  systemLocale(): string | null
}

/**
 * Load the Windows symbols through koffi. The struct layout mirrors the
 * platform INPUT record (40 bytes on x64) with explicit padding fields.
 * @returns the callable symbol table.
 */
export async function loadWinInputApi(): Promise<WinInputApi> {
  const { default: koffi } = await import('koffi')
  const user32 = koffi.load('user32.dll')
  const TextSelInput = koffi.struct('TextSelInput', {
    type: 'uint32',
    _pad0: 'uint32',
    wVk: 'uint16',
    wScan: 'uint16',
    dwFlags: 'uint32',
    time: 'uint32',
    _pad1: 'uint32',
    dwExtraInfo: 'uintptr_t',
    _pad2: 'uint64',
  })
  const TEXT_SEL_INPUT_SIZE = koffi.sizeof(TextSelInput)
  const sendInput = user32.func('uint32_t SendInput(uint32_t n, TextSelInput *inputs, uint32_t cbSize)')
  const getKeyState = user32.func('int16_t GetAsyncKeyState(int32_t vKey)')
  const getForegroundWindow = user32.func('int64_t GetForegroundWindow()') as () => number
  const getClassName = user32.func('int32_t GetClassNameW(int64_t hwnd, char *lpClassName, int32_t nMaxCount)') as
    (hwnd: number, target: Buffer, size: number) => number
  const findChild = user32.func('int64_t FindWindowExW(int64_t parent, int64_t after, const char16_t *cls, const char16_t *title)')
  const getAncestor = user32.func('int64_t GetAncestor(int64_t hwnd, uint32_t flags)')
  const point = koffi.struct({ x: 'int32_t', y: 'int32_t' })
  const cursorInfo = koffi.struct({ size: 'uint32_t', flags: 'uint32_t', handle: 'uintptr_t', position: point })
  const getCursorInfo = user32.func('GetCursorInfo', 'int32_t', [koffi.inout(koffi.pointer(cursorInfo))])
  const windowFromPoint = user32.func('WindowFromPoint', 'int64_t', [point])
  const loadCursor = user32.func('uintptr_t LoadCursorW(uintptr_t instance, uintptr_t resource)')
  const IDC_IBEAM = 32513
  const GA_ROOT = 2
  // GetClipboardSequenceNumber exports from user32, not kernel32 — declaring it
  // on the wrong module makes koffi's eager symbol resolve fail and the whole
  // feature go inert (2026-12-11 dev log evidence).
  const getClipboardSequence = user32.func('uint32_t GetClipboardSequenceNumber()')
  // LOCALE_NAME_MAX_LENGTH: the live per-call read reflects OS locale changes
  // without a restart, which Electron's startup-cached locale cannot promise.
  const LOCALE_NAME_MAX_LENGTH = 85
  const kernel32 = koffi.load('kernel32.dll')
  const localeNameBuffer = Buffer.alloc(LOCALE_NAME_MAX_LENGTH * 2)
  const getUserDefaultLocaleName = kernel32.func('int32_t GetUserDefaultLocaleName(uint16_t *localeName, int32_t cchLocaleName)') as
    (localeName: Buffer, cchLocaleName: number) => number
  const classNameBuffer = Buffer.alloc(512)
  const windowClass = (hwnd: number): string | null => {
    if (!hwnd) return null
    const length = getClassName(hwnd, classNameBuffer, classNameBuffer.length / 2)
    return length > 0 ? classNameBuffer.toString('utf16le', 0, length * 2) : null
  }
  const keyEvent = (vk: number, flags: number): object => ({
    type: 1,
    _pad0: 0,
    wVk: vk,
    wScan: 0,
    dwFlags: flags,
    time: 0,
    _pad1: 0,
    dwExtraInfo: 0n,
    _pad2: 0n,
  })
  return {
    isKeyDown(vk: number): boolean {
      return (Number(getKeyState(vk)) & 0x8000) !== 0
    },
    foregroundWindow: () => getForegroundWindow() || null,
    foregroundClassName: () => windowClass(getForegroundWindow()),
    selectionPointer(foreground) {
      const qt = /^Qt\d+QWindow/.test(foreground)
      if (!qt && foreground !== 'XLMAIN') return null
      const hwnd = getForegroundWindow()
      // Other Qt apps and Excel share these top-level classes. Check the
      // direct renderer or nested workbook host before restricting drags.
      if (!hwnd || !findChild(hwnd, 0, qt ? 'MMUIRenderSubWindowHW' : 'XLMAIN', null)) return null
      const app = qt ? 'wechat' : 'wps'
      const cursor = { size: koffi.sizeof(cursorInfo), flags: 0, handle: 0, position: { x: 0, y: 0 } }
      const hit = getCursorInfo(cursor) ? Number(windowFromPoint(cursor.position)) : 0
      const control = hit && getAncestor(hit, GA_ROOT) === hwnd ? windowClass(hit) : null
      const textCursor = cursor.handle !== 0 && cursor.handle === loadCursor(0, IDC_IBEAM)
      const isCurrent = (): boolean => control !== null && getForegroundWindow() === hwnd
        && windowFromPoint(cursor.position) === hit && getAncestor(hit, GA_ROOT) === hwnd
      return { app, rootWindow: hwnd, control, textCursor, isCurrent }
    },
    clipboardSequence(): number {
      return Number(getClipboardSequence())
    },
    sendCopyShortcut(): boolean {
      try {
        const inputs = [
          keyEvent(VK.control, 0),
          keyEvent(0x43, 0),
          keyEvent(0x43, 0x0002),
          keyEvent(VK.control, 0x0002),
        ]
        return sendInput(4, inputs, TEXT_SEL_INPUT_SIZE) === 4
      } catch {
        return false
      }
    },
    systemLocale(): string | null {
      // The return counts the terminating null; 0 means the read failed.
      const length = getUserDefaultLocaleName(localeNameBuffer, LOCALE_NAME_MAX_LENGTH)
      if (length <= 1) return null
      return localeNameBuffer.toString('utf16le', 0, (length - 1) * 2)
    },
  }
}
