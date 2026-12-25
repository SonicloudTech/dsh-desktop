/** Client-owned prompts shown in the voice overlay. */
import type { VoiceBubbleLocale } from './voice-bubble-api.ts'

/** Every supported desktop language includes all voice and permission prompts. */
export const voiceBubbleLabels: Record<VoiceBubbleLocale['id'], VoiceBubbleLocale['labels']> = {
  'zh-CN': {
    listening: '正在聆听…',
    translation: '正在聆听（翻译模式）…',
    chat: '正在聆听（AI 对话）…',
    permissionDenied: '无法输入文字：请在 系统设置 → 隐私与安全性 → 辅助功能 中允许本应用',
    failed: '识别失败，请松开按键后重试',
    permissionActive: '辅助功能已生效',
    restartingTyping: '权限已开启，正在重启以恢复打字（约 20 秒）…',
    reconnectingMouse: '权限已开启，正在重连鼠标（约 20 秒）…',
  },
  en: {
    listening: 'Listening…',
    translation: 'Listening (translation mode)…',
    chat: 'Listening (AI chat)…',
    permissionDenied: 'To type, allow this app in System Settings → Privacy & Security → Accessibility.',
    failed: 'Speech recognition failed. Release the button and try again.',
    permissionActive: 'Accessibility is enabled.',
    restartingTyping: 'Permission granted. Restarting to restore typing (about 20 seconds)…',
    reconnectingMouse: 'Permission granted. Reconnecting the mouse (about 20 seconds)…',
  },
}
