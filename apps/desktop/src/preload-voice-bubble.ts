/** Bubble-page bridge: forwards voice-session frames from the main process. */

import { contextBridge, ipcRenderer } from 'electron'
import { VOICE_BUBBLE_IPC, type VoiceBubbleApi, type VoiceBubbleFrame, type VoiceBubbleLocale } from './voice-bubble-api.ts'

const api: VoiceBubbleApi = {
  onLocale: (listener) => {
    const receive = (_event: Electron.IpcRendererEvent, locale: VoiceBubbleLocale): void => { listener(locale) }
    ipcRenderer.on(VOICE_BUBBLE_IPC.locale, receive)
    return () => { ipcRenderer.removeListener(VOICE_BUBBLE_IPC.locale, receive) }
  },
  onFrame: (listener) => {
    const receive = (_event: Electron.IpcRendererEvent, frame: VoiceBubbleFrame): void => { listener(frame) }
    ipcRenderer.on(VOICE_BUBBLE_IPC.frame, receive)
    return () => { ipcRenderer.removeListener(VOICE_BUBBLE_IPC.frame, receive) }
  },
}
contextBridge.exposeInMainWorld('dshVoiceBubble', api)
