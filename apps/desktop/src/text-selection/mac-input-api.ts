/**
 * macOS native input symbols for text selection: the darwin counterpart to
 * `win-input-api.ts`, implementing the same `WinInputApi` seam. The interface
 * keeps Windows virtual-key numbering as its lingua franca — `event-poll` and
 * `detector` stay platform-neutral — and this module translates each code to
 * a macOS keycode, mouse-button probe, or ApplicationServices call.
 * Coordinates stay with Electron's DIP APIs; clipboard text reads go through
 * Electron's `clipboard`. Keyboard guards read hardware state while mouse
 * buttons use session state. The copy shortcut posts one Cmd+C key pair
 * to the login session through `CGEventPost`. The clipboard counter is
 * `NSPasteboard.changeCount`, and the foreground context is the frontmost
 * application's bundle identifier, with its localized name as a fallback.
 * @module desktop/text-selection/mac-input-api
 */

import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { SelectionPointer, WinInputApi } from './win-input-api.ts'

/** Mouse gestures include pointing devices connected through the session. */
const STATE_COMBINED = 0
/** Session state can retain the injected Command flag while the copy completes. */
const STATE_HID_SYSTEM = 1
/** `kCGSessionEventTap` delivers the shortcut downstream of the hardware state. */
const EVENT_TAP_SESSION = 1
/** `kCGEventFlagMaskCommand`, the macOS copy-chord modifier. */
const FLAG_COMMAND = 1 << 20
/** `kVK_ANSI_C`, the macOS virtual keycode for the C key. */
const KVK_ANSI_C = 0x08

/** Windows virtual keys to macOS keycodes (`kVK_ANSI_*`, positional HID order). */
const WIN_TO_MAC_KEY: Readonly<Record<number, number>> = {
  0x08: 0x33, 0x09: 0x30, 0x0d: 0x24, 0x1b: 0x35, 0x20: 0x31, 0x2e: 0x75,
  0x10: 0x38, 0x11: 0x3b, 0x12: 0x3a, 0x5b: 0x37, 0x5c: 0x36,
  0x30: 0x1d, 0x31: 0x12, 0x32: 0x13, 0x33: 0x14, 0x34: 0x15, 0x35: 0x17,
  0x36: 0x16, 0x37: 0x1a, 0x38: 0x1c, 0x39: 0x19,
  0x41: 0x00, 0x42: 0x0b, 0x43: 0x08, 0x44: 0x02, 0x45: 0x0e, 0x46: 0x03,
  0x47: 0x05, 0x48: 0x04, 0x49: 0x22, 0x4a: 0x26, 0x4b: 0x28, 0x4c: 0x25,
  0x4d: 0x2e, 0x4e: 0x2d, 0x4f: 0x1f, 0x50: 0x23, 0x51: 0x0c, 0x52: 0x0f,
  0x53: 0x01, 0x54: 0x11, 0x55: 0x20, 0x56: 0x09, 0x57: 0x0d, 0x58: 0x07,
  0x59: 0x10, 0x5a: 0x06,
  0xba: 0x29, 0xbb: 0x18, 0xbc: 0x2b, 0xbd: 0x1b, 0xbe: 0x2f, 0xbf: 0x2c,
  0xc0: 0x32, 0xdb: 0x21, 0xdc: 0x2a, 0xdd: 0x1e, 0xde: 0x27,
  // OEM 8 / OEM_102 slot: the ISO-layout section key is its printable cousin.
  0xdf: 0x0a,
}

/** Windows mouse-button virtual keys to macOS `kCGMouseButton` numbers. */
const WIN_TO_MAC_BUTTON: Readonly<Record<number, number>> = { 0x01: 0, 0x02: 1 }

/**
 * Translate one Windows virtual key to its macOS keycode, or `undefined` when
 * no macOS counterpart exists (the poll treats that key as never pressed).
 * @param vk - Windows virtual-key code from the shared `VK` table.
 * @returns The macOS keycode, or `undefined` for unmapped keys.
 */
export function macKeyCodeFor(vk: number): number | undefined {
  return WIN_TO_MAC_KEY[vk]
}

/**
 * Finder owns desktop and file selections. Include localized names for
 * systems where the running application has no bundle identifier.
 */
export const MAC_TEXT_CONTEXT_BLOCKED_OWNERS: readonly string[] = ['com.apple.finder', 'Finder', '访达', '訪達']

interface MacPointerApi {
  textCursor(): number
  windowAt(pid: number, x: number, y: number): number
}

/**
 * Restrict synthetic copy in mixed-content Mac windows. Missing symbols or
 * an unverified point block only the two affected applications.
 * @param foregroundPid - Live process identifier for the frontmost app.
 * @param load - Bind the native functions on the first relevant gesture.
 * @returns Pointer sampling for the shared selection poll.
 */
export function macSelectionPointer(
  foregroundPid: () => number, load: () => MacPointerApi,
): NonNullable<WinInputApi['selectionPointer']> {
  let native: MacPointerApi | undefined
  let failed = false
  return (owner, { x, y }, pressed): SelectionPointer | null => {
    const app = owner === 'com.tencent.xinWeChat' || owner === 'WeChat' || owner === '微信' ? 'wechat'
      : owner === 'com.kingsoft.wpsoffice.mac' || owner === 'wpsoffice' || owner === 'WPS Office' ? 'wps' : undefined
    if (!app) return null
    if (!native && !failed) {
      try {
        native = load()
      } catch (error) {
        failed = true
        console.warn('text-selection: skipping Mac WeChat and WPS drags without pointer support', error)
      }
    }
    const pid = foregroundPid()
    const textCursor = pressed && native?.textCursor() === 1
    const windowAtPoint = (): number => native?.windowAt(pid, x, y) ?? 0
    const rootWindow = pressed && !textCursor ? 0 : windowAtPoint()
    return {
      app, rootWindow, textCursor, control: rootWindow ? owner : null,
      isCurrent: () => rootWindow !== 0 && windowAtPoint() === rootWindow,
    }
  }
}

/**
 * Load the macOS symbols through koffi and the Objective-C runtime.
 * @returns The callable symbol table satisfying the `WinInputApi` seam.
 * @throws When called off darwin or when the frameworks fail to load.
 */
export async function loadMacInputApi(): Promise<WinInputApi> {
  if (process.platform !== 'darwin') throw new Error('text-selection: mac input symbols require darwin')
  const { default: koffi } = await import('koffi')
  const { app } = await import('electron')
  const cg = koffi.load('/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics')
  const keyState = cg.func('bool CGEventSourceKeyState(uint32_t state, uint32_t key)') as (state: number, key: number) => boolean
  const buttonState = cg.func('bool CGEventSourceButtonState(uint32_t state, uint32_t button)') as (state: number, button: number) => boolean
  const createKeyboardEvent = cg.func('void *CGEventCreateKeyboardEvent(void *source, uint32_t virtualKey, bool keyDown)') as
    (source: null, virtualKey: number, keyDown: boolean) => unknown
  const setFlags = cg.func('void CGEventSetFlags(void *event, uint64_t flags)')
  const post = cg.func('void CGEventPost(uint32_t tap, void *event)')
  // CGEvent is a CoreFoundation type: releasing goes through CFRelease, not a
  // CoreGraphics-specific symbol (CGEventRelease does not exist).
  const cf = koffi.load('/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation')
  const release = cf.func('void CFRelease(void *cf)')
  // Separate handles per return prototype: one module redeclaring the same
  // symbol name conflicts, while distinct loads accept id, char*, and int64
  // returns of `objc_msgSend`.
  const objcId = koffi.load('/usr/lib/libobjc.A.dylib')
  const objcStr = koffi.load('/usr/lib/libobjc.A.dylib')
  const objcInt = koffi.load('/usr/lib/libobjc.A.dylib')
  const getClass = objcId.func('void *objc_getClass(const char *name)') as (name: string) => unknown
  const sel = objcId.func('void *sel_registerName(const char *name)') as (name: string) => unknown
  const msgId = objcId.func('void *objc_msgSend(void *self, void *sel)') as (receiver: unknown, selector: unknown) => unknown
  const msgStr = objcStr.func('const char *objc_msgSend(void *self, void *sel)') as (receiver: unknown, selector: unknown) => string | null
  const msgInt = objcInt.func('int64_t objc_msgSend(void *self, void *sel)') as (receiver: unknown, selector: unknown) => number
  const pasteboard = msgId(getClass('NSPasteboard'), sel('generalPasteboard'))
  const changeCount = sel('changeCount')
  const workspace = msgId(getClass('NSWorkspace'), sel('sharedWorkspace'))
  const frontmostApp = sel('frontmostApplication')
  const processIdentifier = sel('processIdentifier')
  const bundleIdentifier = sel('bundleIdentifier')
  const localizedName = sel('localizedName')
  const utf8String = sel('UTF8String')
  const currentLocale = sel('currentLocale')
  const localeIdentifier = sel('localeIdentifier')
  return {
    selectionPointer: macSelectionPointer(
      () => msgInt(msgId(workspace, frontmostApp), processIdentifier),
      () => {
        const library = koffi.load(app.isPackaged ? join(process.resourcesPath, 'mac-toolbar.dylib')
          : fileURLToPath(new URL('./mac-toolbar.dylib', import.meta.url)))
        return {
          textCursor: library.func('int DSHSelectionTextCursor(void)') as MacPointerApi['textCursor'],
          windowAt: library.func('uint32_t DSHSelectionWindow(int pid, int x, int y)') as MacPointerApi['windowAt'],
        }
      },
    ),
    isKeyDown(vk: number): boolean {
      const button = WIN_TO_MAC_BUTTON[vk]
      if (button !== undefined) return buttonState(STATE_COMBINED, button)
      const code = WIN_TO_MAC_KEY[vk]
      return code === undefined ? false : keyState(STATE_HID_SYSTEM, code)
    },
    foregroundClassName(): string | null {
      const application = msgId(workspace, frontmostApp)
      if (application === null || application === undefined) return null
      const bundle = msgId(application, bundleIdentifier)
      if (bundle != null) {
        const identifier = msgStr(bundle, utf8String)
        if (identifier) return identifier
      }
      const name = msgId(application, localizedName)
      if (name === null || name === undefined) return null
      return msgStr(name, utf8String) || null
    },
    clipboardSequence(): number {
      return msgInt(pasteboard, changeCount)
    },
    sendCopyShortcut(): boolean {
      let down: unknown
      let up: unknown
      try {
        down = createKeyboardEvent(null, KVK_ANSI_C, true)
        if (down == null) return false
        up = createKeyboardEvent(null, KVK_ANSI_C, false)
        if (up == null) return false
        setFlags(down, FLAG_COMMAND)
        setFlags(up, 0)
        post(EVENT_TAP_SESSION, down)
        post(EVENT_TAP_SESSION, up)
        return true
      } catch (_eventCreationOrPostFailed) {
        return false
      } finally {
        if (up != null) release(up)
        if (down != null) release(down)
      }
    },
    systemLocale(): string | null {
      // Live read: NSLocale re-queries the user's current locale per call.
      // localeIdentifier returns an NSString object, not a C string; only the
      // UTF8String hop yields a const char* the msgStr bridge can marshal.
      const locale = msgId(getClass('NSLocale'), currentLocale)
      if (locale === null || locale === undefined) return null
      const identifier = msgId(locale, localeIdentifier)
      if (identifier === null || identifier === undefined) return null
      return msgStr(identifier, utf8String) || null
    },
  }
}
