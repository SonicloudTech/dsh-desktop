/**
 * Word-conversion flow: consumes word-progress frames from the bubble poll,
 * runs the auto-save into the user's directory, drives the mini window
 * (frames carry localized copy), surfaces the settle notification, and guards
 * quitting while a conversion is in flight — the request already left for the
 * server, so an exit discards a result nobody else will collect.
 * @module desktop/word-flow
 */

import { app, dialog, Notification, shell } from 'electron'
import { spawn } from 'node:child_process'
import { copyFile, mkdir, unlink } from 'node:fs/promises'
import { access, constants } from 'node:fs/promises'
import { join } from 'node:path'
import type { DesktopMessages } from './locale.ts'
import { formatDesktopMessage } from './locale.ts'
import { openWordWindow, type WordWindow } from './word-window.ts'

/** How long the completed card stays before it retires into a notification. */
const DONE_SETTLE_MS = 15_000
/** How long the failure card stays. */
const FAILED_SETTLE_MS = 6_000
/** Minimum spacing between Screen Recording guide dialogs; a cancelled user stays undisturbed this long. */
const SCREEN_PERMISSION_RETRY_MS = 5 * 60_000
/** Deep link to the macOS Screen Recording privacy pane. */
const MACOS_SCREEN_RECORDING_SETTINGS_URL = 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'

/**
 * Present the Screen Recording guide. macOS only: elsewhere the notice cannot
 * fire anyway and the guide stays silent as defense in depth.
 * @param messagesNow - localized copy for the dialog.
 */
function defaultShowScreenPermissionGuide(messagesNow: DesktopMessages): void {
  if (process.platform !== 'darwin') return
  void dialog.showMessageBox({
    type: 'info',
    title: messagesNow.screenPermissionTitle,
    message: messagesNow.screenPermissionMessage,
    detail: messagesNow.screenPermissionDetail,
    buttons: [messagesNow.screenPermissionOpen, messagesNow.screenPermissionLater],
    defaultId: 0,
    cancelId: 1,
  }).then((result) => {
    if (result.response !== 0) return
    void shell.openExternal(MACOS_SCREEN_RECORDING_SETTINGS_URL).catch(() => undefined)
    // The helper's preflight refuses before any permission-requesting API, so
    // macOS never lists it on its own: reveal the bundle in Finder for the
    // manual drag into the Screen Recording list.
    const helperApp = join(app.getAppPath(), '..', 'app.asar.unpacked', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-experimental-device-sdk', 'deps', 'lib', 'screentool', 'darwin', 'helper', 'screenhelper.app')
    spawn('open', ['-R', helperApp], { detached: true, stdio: 'ignore' }).unref()
  }).catch(() => { /* a failed guide dialog must not surface */ })
}

/** Constructor seams; every one is a test seam. */
export interface WordFlowDeps {
  /** Message lookup supplying the localized frame and notification copy. */
  messages: () => DesktopMessages
  /** Mini-window factory; defaults to {@link openWordWindow}. */
  openWindow?: () => WordWindow
  /** Toast presenter; the default builds an Electron Notification. */
  notify?: (title: string, body: string, revealPath: string | undefined) => void
  /** Quit confirmation; the default shows a synchronous message box. */
  confirmQuit?: () => boolean
  /** Directory creator; defaults to `fs/promises.mkdir` recursive. */
  makeDir?: (path: string) => Promise<void>
  /** Copier; defaults to `fs/promises.copyFile`. */
  copy?: (from: string, to: string) => Promise<void>
  /** Temp-file remover; defaults to `fs/promises.unlink`. */
  remove?: (path: string) => Promise<void>
  /** Existence probe for the unique-name search; defaults to `fs/promises.access`. */
  fileExists?: (path: string) => Promise<boolean>
  /** File opener; defaults to `shell.openPath`. */
  openPath?: (path: string) => void
  /** Folder revealer; defaults to `shell.showItemInFolder`. */
  revealPath?: (path: string) => void
  /**
   * Screen Recording guide presenter; the default is a no-op off darwin and a
   * native dialog there, whose "open" action deep-links the Screen Recording
   * pane and reveals the helper bundle in Finder for the manual drag.
   */
  showScreenPermissionGuide?: (messages: DesktopMessages) => void
}

/** The flow handle the poll and the quit path drive. */
export interface WordFlow {
  /** One word-progress frame from the poll. */
  onWord(progress: { phase: 'converting' | 'done' | 'failed'; path?: string; filename?: string; saveDir?: string; code?: string }): void
  /** One host notice from the poll. */
  onNotice(kind: 'signin-required' | 'helper-failed' | 'screen-permission-required'): void
  /** Whether a conversion is in flight; the quit guard reads it. */
  isConverting(): boolean
  /** Teardown: close the mini window and clear timers. */
  dispose(): void
}

/**
 * Start the flow. Registers the quit guard on `app` itself so the main entry
 * only wires the poll handlers.
 * @param deps - seams for tests; defaults resolve from `electron` and `fs`.
 * @returns the flow handle.
 */
export function startWordFlow(deps: WordFlowDeps): WordFlow {
  const window = deps.openWindow?.() ?? openWordWindow()
  const messages = deps.messages
  const notify = deps.notify ?? ((title, body, revealPath) => {
    if (!Notification.isSupported()) return
    const toast = new Notification({ title, body })
    if (revealPath !== undefined) toast.on('click', () => { shell.showItemInFolder(revealPath) })
    toast.show()
  })
  /** Epoch ms of the last Screen Recording guide dialog; 0 arms the first one. */
  let screenPermissionGuideAt = 0
  const confirmQuit = deps.confirmQuit ?? ((): boolean => {
    const choice = dialog.showMessageBoxSync({
      type: 'warning',
      buttons: [messages().quit, messages().cancel],
      defaultId: 1,
      title: messages().wordQuitTitle,
      message: messages().wordQuitTitle,
      detail: messages().wordQuitDetail,
    })
    return choice === 0
  })
  const makeDir = deps.makeDir ?? (async (path: string) => { await mkdir(path, { recursive: true }) })
  const copy = deps.copy ?? (async (from: string, to: string) => { await copyFile(from, to) })
  const remove = deps.remove ?? (async (path: string) => { await unlink(path) })
  const fileExists = deps.fileExists ?? (async (path: string) => {
    try {
      await access(path, constants.F_OK)
      return true
    } catch {
      return false
    }
  })
  const openPath = deps.openPath ?? ((path: string) => { void shell.openPath(path) })
  const revealPath = deps.revealPath ?? ((path: string) => { shell.showItemInFolder(path) })

  let converting = false
  let settleTimer: ReturnType<typeof setTimeout> | undefined
  /** Saved document the window's buttons act on; kept until the next task. */
  let savedPath: string | undefined

  const cancelSettle = (): void => {
    if (settleTimer !== undefined) {
      clearTimeout(settleTimer)
      settleTimer = undefined
    }
  }
  const labels = (): { openLabel: string; folderLabel: string; dismissLabel: string } => {
    const messagesNow = messages()
    return { openLabel: messagesNow.wordOpen, folderLabel: messagesNow.wordFolder, dismissLabel: messagesNow.wordDismiss }
  }
  /** Pick the destination name: the delivered name, then `name (n).ext`. */
  const uniqueDestination = async (saveDir: string, filename: string): Promise<string> => {
    const first = join(saveDir, filename)
    if (!await fileExists(first)) return first
    const dot = filename.lastIndexOf('.')
    const stem = dot > 0 ? filename.slice(0, dot) : filename
    const extension = dot > 0 ? filename.slice(dot) : ''
    for (let n = 1; ; n += 1) {
      const candidate = join(saveDir, `${stem} (${String(n)})${extension}`)
      if (!await fileExists(candidate)) return candidate
    }
  }
  const landDocument = async (path: string, filename: string, saveDir: string): Promise<void> => {
    try {
      await makeDir(saveDir)
      const destination = await uniqueDestination(saveDir, filename)
      await copy(path, destination)
      void remove(path).catch(() => undefined)
      savedPath = destination
      const messagesNow = messages()
      window.update({
        phase: 'done',
        title: messagesNow.wordDoneTitle,
        detail: formatDesktopMessage(messagesNow.wordDoneDetail, { path: destination }),
        actions: true,
        ...labels(),
      })
      settleTimer = setTimeout(() => {
        settleTimer = undefined
        window.hide()
        notify(messagesNow.wordDoneTitle, formatDesktopMessage(messagesNow.wordNoticeSaved, { path: destination }), destination)
      }, DONE_SETTLE_MS)
    } catch (error) {
      console.warn(`word-flow: auto-save failed: ${error instanceof Error ? error.message : String(error)}`)
      savedPath = undefined
      const messagesNow = messages()
      window.update({
        phase: 'failed',
        title: messagesNow.wordFailedTitle,
        detail: messagesNow.wordFailedDetail,
        actions: false,
        ...labels(),
      })
      settleTimer = setTimeout(() => {
        settleTimer = undefined
        window.hide()
        notify(messagesNow.wordFailedTitle, messagesNow.wordFailedDetail, undefined)
      }, FAILED_SETTLE_MS)
    }
  }
  window.onActions({
    open: () => { if (savedPath !== undefined) openPath(savedPath) },
    folder: () => { if (savedPath !== undefined) revealPath(savedPath) },
    dismiss: () => {
      cancelSettle()
      window.hide()
    },
  })
  app.on('before-quit', (event) => {
    if (!converting) return
    if (confirmQuit()) return
    event.preventDefault()
  })

  return {
    onWord(progress) {
      const messagesNow = messages()
      if (progress.phase === 'converting') {
        cancelSettle()
        converting = true
        savedPath = undefined
        window.update({
          phase: 'converting',
          title: messagesNow.wordConvertingTitle,
          detail: messagesNow.wordConvertingDetail,
          actions: false,
          ...labels(),
        })
        return
      }
      converting = false
      if (progress.phase === 'done') {
        if (progress.path === undefined || progress.filename === undefined || progress.saveDir === undefined) return
        void landDocument(progress.path, progress.filename, progress.saveDir)
        return
      }
      cancelSettle()
      savedPath = undefined
      window.update({
        phase: 'failed',
        title: messagesNow.wordFailedTitle,
        detail: messagesNow.wordFailedDetail,
        actions: false,
        ...labels(),
      })
      settleTimer = setTimeout(() => {
        settleTimer = undefined
        window.hide()
        notify(messagesNow.wordFailedTitle, messagesNow.wordFailedDetail, undefined)
      }, FAILED_SETTLE_MS)
    },
    onNotice(kind) {
      const messagesNow = messages()
      if (kind === 'screen-permission-required') {
        // Rate-limited latch: a cancelled user stays undisturbed until the
        // window passes, while a later refusal can still reach them.
        if (Date.now() - screenPermissionGuideAt < SCREEN_PERMISSION_RETRY_MS) return
        screenPermissionGuideAt = Date.now()
        ;(deps.showScreenPermissionGuide ?? defaultShowScreenPermissionGuide)(messagesNow)
        return
      }
      if (kind === 'signin-required') notify(messagesNow.noticeSigninRequired, '', undefined)
      else notify(messagesNow.noticeHelperFailed, '', undefined)
    },
    isConverting: () => converting,
    dispose() {
      cancelSettle()
      window.close()
    },
  }
}
