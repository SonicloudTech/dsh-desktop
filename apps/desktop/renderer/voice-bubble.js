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
let labels
let promptKey

const showPrompt = (key) => {
  promptKey = key
  text.textContent = labels[key]
}

window.dshVoiceBubble.onLocale((locale) => {
  document.documentElement.lang = locale.id
  labels = locale.labels
  if (promptKey) showPrompt(promptKey)
})

const scheduleHide = (ms) => {
  if (hideTimer !== undefined) clearTimeout(hideTimer)
  hideTimer = setTimeout(() => {
    hideTimer = undefined
    promptKey = undefined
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
  // The owner replays the latest frame after sending the initial language.
  if (!labels) return
  promptKey = undefined
  root.dataset.position = frame.position
  root.dataset.mode = frame.mode
  root.dataset.phase = frame.phase
  // A main-process notice (permission taking effect, mouse reconnecting) is
  // independent of the session phase: it renders once and holds longer than a
  // finished frame so it survives a host restart's poll gap.
  if (frame.noticeKey || frame.notice) {
    if (frame.noticeKey) showPrompt(frame.noticeKey)
    else text.textContent = frame.notice
    text.classList.remove('caret')
    src.textContent = ''
    scheduleHide(frame.noticeHold === 'brief' ? NOTICE_BRIEF_HOLD_MS : NOTICE_WINDOW_HOLD_MS)
    return
  }
  // A new session's live frames cancel any pending hide from the previous
  // session, so the bubble never flickers off mid-session.
  if (frame.phase === 'connecting' || frame.phase === 'listening') cancelHide()
  if (frame.phase === 'connecting') {
    showPrompt(frame.mode === 'translation' ? 'translation' : frame.mode === 'chat' ? 'chat' : 'listening')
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
  showPrompt(frame.permissionDenied ? 'permissionDenied' : 'failed')
  text.classList.remove('caret')
  src.textContent = ''
  scheduleHide(ERROR_HOLD_MS)
}

window.dshVoiceBubble.onFrame(render)
