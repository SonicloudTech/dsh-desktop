/** Bubble-page bridge: forwards voice-session frames from the main process. */

import { contextBridge, ipcRenderer } from 'electron'
import { VOICE_BUBBLE_IPC, type VoiceBubbleApi, type VoiceBubbleFrame } from './voice-bubble-api.ts'

const api: VoiceBubbleApi = {
  onFrame: (listener) => {
    const receive = (_event: Electron.IpcRendererEvent, frame: VoiceBubbleFrame): void => { listener(frame) }
    ipcRenderer.on(VOICE_BUBBLE_IPC.frame, receive)
    return () => { ipcRenderer.removeListener(VOICE_BUBBLE_IPC.frame, receive) }
  },
}
contextBridge.exposeInMainWorld('dshVoiceBubble', api)
