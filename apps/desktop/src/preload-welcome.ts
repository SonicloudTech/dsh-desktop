import type { AccountView, SignInAttemptId } from '@deepseek-ai/dsh-deepseek-account/types'
import type {
  PhoneLoginCaptchaResult, PhoneLoginSendResult, PhoneLoginStateValue, PhoneLoginVerifyResult,
} from '@deepseek-ai/dsh-api-phone-login-controller/types'
/** Localized welcome copy and write-only credential actions. */

import { contextBridge, ipcRenderer } from 'electron'
import { resolveDesktopLocale } from './locale.ts'
import { WELCOME_IPC, type WelcomeApi, type WelcomeNotice, type WelcomeSaveResult } from './welcome-api.ts'

const prefix = '--dsh-welcome-locale='
const locale = process.argv.find(argument => argument.startsWith(prefix))?.slice(prefix.length)
if (locale === undefined) throw new Error('desktop welcome: missing window locale')
const phoneActive = process.argv.includes('--dsh-welcome-phone=1')
const api: WelcomeApi = {
  ...resolveDesktopLocale(locale),
  phoneActive,
  analytics: async (eventName, attributes) => {
    if (await api.analyticsEnabled()) await ipcRenderer.invoke(WELCOME_IPC.analytics, eventName, attributes)
  },
  analyticsEnabled: () => ipcRenderer.invoke(WELCOME_IPC.analyticsEnabled) as Promise<boolean>,
  takeNotice: () => ipcRenderer.invoke(WELCOME_IPC.takeNotice) as Promise<WelcomeNotice | undefined>,
  startSignIn: () => ipcRenderer.invoke(WELCOME_IPC.start) as Promise<AccountView>,
  cancelSignIn: (id: SignInAttemptId) => ipcRenderer.invoke(WELCOME_IPC.cancel, id) as Promise<AccountView>,
  copySignInLink: (id: SignInAttemptId) => ipcRenderer.invoke(WELCOME_IPC.copyLink, id) as Promise<void>,
  onAccountState: (listener) => {
    const receive = (_event: Electron.IpcRendererEvent, state: AccountView): void =>{  listener(state) }
    ipcRenderer.on(WELCOME_IPC.state, receive)
    return () => { ipcRenderer.removeListener(WELCOME_IPC.state, receive) }
  },
  saveApiKey: (value: string) => ipcRenderer.invoke(WELCOME_IPC.saveApiKey, value) as Promise<WelcomeSaveResult>,
  skip: () => ipcRenderer.invoke(WELCOME_IPC.skip) as Promise<void>,
  phone: {
    state: () => ipcRenderer.invoke(WELCOME_IPC.phoneState) as Promise<PhoneLoginStateValue | undefined>,
    getCaptcha: () => ipcRenderer.invoke(WELCOME_IPC.phoneCaptcha) as Promise<PhoneLoginCaptchaResult>,
    requestCode: (phone: string, key: string, code: string) =>
      ipcRenderer.invoke(WELCOME_IPC.phoneRequestCode, phone, key, code) as Promise<PhoneLoginSendResult>,
    verify: (phone: string, code: string) =>
      ipcRenderer.invoke(WELCOME_IPC.phoneVerify, phone, code) as Promise<PhoneLoginVerifyResult>,
    signOut: () => ipcRenderer.invoke(WELCOME_IPC.phoneSignOut) as Promise<PhoneLoginStateValue>,
  },
  mouseOnline: () => ipcRenderer.invoke(WELCOME_IPC.mouseOnline) as Promise<boolean>,
}
contextBridge.exposeInMainWorld('dshWelcome', api)
