/** Word-window page bridge: forwards frames down and action commands back. */

import { contextBridge, ipcRenderer } from 'electron'
import { WORD_WINDOW_IPC, type WordWindowApi, type WordWindowFrame } from './word-window-api.ts'

const api: WordWindowApi = {
  onFrame: (listener) => {
    const receive = (_event: Electron.IpcRendererEvent, frame: WordWindowFrame): void => { listener(frame) }
    ipcRenderer.on(WORD_WINDOW_IPC.frame, receive)
    return () => { ipcRenderer.removeListener(WORD_WINDOW_IPC.frame, receive) }
  },
  open: () => { ipcRenderer.send(WORD_WINDOW_IPC.open) },
  folder: () => { ipcRenderer.send(WORD_WINDOW_IPC.folder) },
  dismiss: () => { ipcRenderer.send(WORD_WINDOW_IPC.dismiss) },
}
contextBridge.exposeInMainWorld('dshWordWindow', api)
