/** Text-selection popup bridge: forwards owner commands and dispatches page
 * actions. Channel names arrive as wire strings — the baked pages
 * interpolate the exported constants, so the same TS constant is the single
 * source of truth on both ends. */

import { contextBridge, ipcRenderer } from 'electron'
import { TEXT_SELECTION_IPC, type TextSelectionPageApi } from './text-selection/text-selection-api.ts'

const api: TextSelectionPageApi = {
  onCommand: (channel, listener) => {
    const receive = (_event: Electron.IpcRendererEvent, payload: unknown): void => { listener(payload) }
    ipcRenderer.on(channel, receive)
    return () => { ipcRenderer.removeListener(channel, receive) }
  },
  sendAction: action => ipcRenderer.invoke(TEXT_SELECTION_IPC.action, action).catch(() => false),
}
contextBridge.exposeInMainWorld('textSelection', api)
