// Word-window page: renders frames pushed from the main process. The page owns
// no copy and no timing — every label arrives localized in the frame and the
// main process hides the window after its settle window.
'use strict'

const card = document.getElementById('card')
const title = document.getElementById('title')
const detail = document.getElementById('detail')

const render = (frame) => {
  card.dataset.phase = frame.phase
  card.dataset.actions = frame.actions ? 'on' : 'off'
  title.textContent = frame.title
  detail.textContent = frame.detail
  document.getElementById('open').textContent = frame.openLabel
  document.getElementById('folder').textContent = frame.folderLabel
  document.getElementById('dismiss').textContent = frame.dismissLabel
}

const api = window.dshWordWindow
if (api !== undefined) {
  api.onFrame(render)
  document.getElementById('open').addEventListener('click', () => { api.open() })
  document.getElementById('folder').addEventListener('click', () => { api.folder() })
  document.getElementById('dismiss').addEventListener('click', () => { api.dismiss() })
}
