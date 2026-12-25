/** macOS result window. The same local page runs in WebKit with a restricted action bridge. */
import type { Rectangle } from 'electron'
import { loadMacPanels } from './mac-toolbar.ts'
import type { PopupWindow } from './popup-windows.ts'
import { isTextSelectionLanguage, TEXT_SELECTION_IPC, type TextSelectionAction } from './text-selection-api.ts'

function loadResultPanel() {
  const lib = loadMacPanels()
  return {
    open: lib.func('int DSHResultOpen(const char *html, const char *bridge)') as (html: string, script: string) => number,
    show: lib.func('int DSHResultShow(int x, int y, int w, int h)') as (x: number, y: number, width: number, height: number) => number,
    send: lib.func('void DSHResultSend(int locale, const char *packet)') as (locale: number, packet: string) => void,
    take: lib.func('const char *DSHResultTake(void)') as () => string | null,
    reply: lib.func('void DSHResultReply(uint32_t key, int ok)') as (key: number, ok: number) => void,
    contains: lib.func('int DSHResultContains(int x, int y)') as (x: number, y: number) => number,
    resetAnchor: lib.func('void DSHResultResetAnchor(void)') as () => void,
    hide: lib.func('void DSHResultHide(void)') as () => void,
    close: lib.func('void DSHResultClose(void)') as () => void,
  }
}

// Only the empty space between the language and pin controls starts a native drag.
const BRIDGE = `(() => {
  const handlers = window.webkit.messageHandlers;
  const listeners = new Map();
  let placement = 0;
  window.textSelection = {
    onCommand(channel, fn) {
      listeners.set(channel, fn);
      return () => listeners.delete(channel);
    },
    sendAction(action) {
      return handlers.action.postMessage([placement, action]).catch(() => false);
    }
  };
  window.deliverSelection = ([channel, value, next]) => {
    if (channel === '${TEXT_SELECTION_IPC.resultCommand}' && placement !== next) {
      placement = next;
      document.querySelectorAll('.pill.open').forEach(p => p.classList.remove('open'));
    }
    listeners.get(channel)(value);
  };
  document.addEventListener('DOMContentLoaded', () => {
    const grip = document.querySelector('.spacer');
    const measure = () => {
      const box = grip.getBoundingClientRect();
      const row = grip.parentElement;
      handlers.grip.postMessage([box.left, row.offsetTop + row.offsetHeight, box.width, row.offsetHeight]).catch(() => {});
    };
    new ResizeObserver(measure).observe(grip);
    measure();
  });
})();`

function resultAction(value: unknown): TextSelectionAction | undefined {
  if (!value || typeof value !== 'object' || !('type' in value)) return
  const type = value.type
  switch (type) {
    case 'close': case 'regenerate': return { type }
    case 'pin-toggle':
      if ('pinned' in value && typeof value.pinned === 'boolean') return { type, pinned: value.pinned }
      return
    case 'from-change':
      if ('from' in value && typeof value.from === 'string' && (value.from === 'auto' || isTextSelectionLanguage(value.from))) {
        return { type, from: value.from }
      }
      return
    case 'target-change':
      if ('to' in value && typeof value.to === 'string' && isTextSelectionLanguage(value.to)) return { type, to: value.to }
      return
    case 'copy-content': case 'copy-original':
      if ('revision' in value && typeof value.revision === 'number' && Number.isSafeInteger(value.revision)) {
        return { type, revision: value.revision }
      }
      return
    default: return
  }
}

/**
 * Prepare the hidden result panel and drain its actions only while it is visible.
 * @param html - Local result page, without selected text.
 * @param dispatch - Owner action handler. Copy feedback waits for its clipboard result.
 * @param fallback - Replace this panel with an Electron window after a display or WebKit failure.
 * @param panel - Main-thread AppKit calls.
 * @returns A popup that owns its action timer and native panel.
 */
export function openMacResult(
  html: string, dispatch: (action: TextSelectionAction) => void | Promise<boolean>,
  fallback: () => PopupWindow, panel = loadResultPanel(),
): PopupWindow {
  const policy = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'">'
  if (!panel.open(html.replace('<head>', '<head>' + policy), BRIDGE)) throw new Error('macOS result panel unavailable')
  let timer: NodeJS.Timeout | undefined
  let placement = 0
  let bounds: Rectangle | undefined
  let lastResult: unknown
  const stop = (): void => {
    placement++
    clearInterval(timer)
    timer = undefined
    bounds = undefined
    lastResult = undefined
  }
  const replacePanel = (): void => {
    const position = bounds
    const command = lastResult
    stop()
    panel.close()
    const window = fallback()
    if (position) window.showAt(position.x, position.y, position.width, position.height)
    if (command !== undefined) window.sendCommand(TEXT_SELECTION_IPC.resultCommand, command)
  }
  const drain = (): void => {
    const raw = panel.take()
    if (raw === null) return
    if (raw === 'failed') return replacePanel()
    let packet: unknown
    try {
      packet = JSON.parse(raw)
    } catch {
      return replacePanel()
    }
    if (!Array.isArray(packet) || packet.length !== 3) return replacePanel()
    const [key, current, value] = packet
    if (typeof key !== 'number' || !Number.isInteger(key) || key < 0 || key > 0xffffffff) return replacePanel()
    const action = current === placement ? resultAction(value) : undefined
    if (!action) return panel.reply(key, 0)
    const reply = (ok: boolean): void => {
      if (placement === current) panel.reply(key, Number(ok))
    }
    const pending = dispatch(action)
    if (pending) void pending.then(reply, () => reply(false))
    else reply(false)
  }
  return {
    sendCommand(channel, payload) {
      if (channel === TEXT_SELECTION_IPC.resultCommand) lastResult = payload
      panel.send(Number(channel === TEXT_SELECTION_IPC.locale), JSON.stringify([channel, payload, placement]))
    },
    showAt(x, y, width, height) {
      placement++
      bounds = { x: Math.round(x), y: Math.round(y), width, height }
      if (!panel.show(bounds.x, bounds.y, width, height)) return replacePanel()
      timer ??= setInterval(drain, 16)
    },
    resetAnchor: () => panel.resetAnchor(),
    hide() { stop(); panel.hide() },
    close() { stop(); panel.close() },
    visible: () => timer !== undefined,
    containsPoint: (x, y) => timer !== undefined && !!panel.contains(x, y),
  }
}
