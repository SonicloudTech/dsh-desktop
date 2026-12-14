// Voice-bubble page: renders frames pushed from the main process. The page
// owns hold/fade timing; each frame carries a per-press `seq`, so a press
// whose session fails inside one poll gap still re-arms the error display
// even when its frame matches the previous press's in every other field.
'use strict'

const root = document.getElementById('bubble-root')
const src = document.getElementById('src')
const text = document.getElementById('text')

const HOLD_MS = 1200
const ERROR_HOLD_MS = 1800
// A window notice must outlive the fallback tier's host restart: the bubble
// page owns its own hold timing and the poll that feeds it pauses during the
// swap. A brief notice only confirms an instant transition (permission
// effective), so it clears in the same order as a finished frame.
const NOTICE_WINDOW_HOLD_MS = 30000
const NOTICE_BRIEF_HOLD_MS = 4000

let hideTimer = undefined

const scheduleHide = (ms) => {
  if (hideTimer !== undefined) clearTimeout(hideTimer)
  hideTimer = setTimeout(() => {
    hideTimer = undefined
    root.dataset.phase = 'idle'
    text.textContent = ''
    src.textContent = ''
  }, ms)
}

const cancelHide = () => {
  if (hideTimer !== undefined) {
    clearTimeout(hideTimer)
    hideTimer = undefined
  }
}

const render = (frame) => {
  root.dataset.position = frame.position
  root.dataset.mode = frame.mode
  root.dataset.phase = frame.phase
  // A main-process notice (permission taking effect, mouse reconnecting) is
  // independent of the session phase: it renders once and holds longer than a
  // finished frame so it survives a host restart's poll gap.
  if (frame.notice !== undefined && frame.notice !== '') {
    text.textContent = frame.notice
    text.classList.remove('caret')
    src.textContent = ''
    scheduleHide(frame.noticeHold === 'brief' ? NOTICE_BRIEF_HOLD_MS : NOTICE_WINDOW_HOLD_MS)
    return
  }
  // A new session's live frames cancel any pending hide from the previous
  // session, so the bubble never flickers off mid-session.
  if (frame.phase === 'connecting' || frame.phase === 'listening') cancelHide()
  if (frame.phase === 'connecting') {
    text.textContent = frame.mode === 'translation' ? '正在聆听（翻译模式）…' : frame.mode === 'chat' ? '正在聆听（AI 对话）…' : '正在聆听…'
    text.classList.remove('caret')
    src.textContent = ''
    return
  }
  if (frame.phase === 'listening') {
    text.textContent = frame.interim
    text.classList.add('caret')
    src.textContent = ''
    return
  }
  if (frame.phase === 'finished') {
    text.textContent = frame.finalText
    text.classList.remove('caret')
    src.textContent = frame.sourceText
    scheduleHide(HOLD_MS)
    return
  }
  // A refused typing channel keeps recognizing fine, so the generic error text
  // would mislead: the cause is a macOS permission, and only the user can grant it.
  text.textContent = frame.permissionDenied
    ? '无法输入文字：请在 系统设置 → 隐私与安全性 → 辅助功能 中允许本应用'
    : '识别失败，请松开按键后重试'
  text.classList.remove('caret')
  src.textContent = ''
  scheduleHide(ERROR_HOLD_MS)
}

window.dshVoiceBubble.onFrame(render)
