import { describe, expect, it, vi } from 'vitest'

import { MAC_TEXT_CONTEXT_BLOCKED_OWNERS, loadMacInputApi, macKeyCodeFor, macSelectionPointer } from '../src/text-selection/mac-input-api.ts'
import { EDITABLE_VK_RANGES, VK } from '../src/text-selection/win-input-api.ts'

describe('mac input api', () => {
  it('maps every polled special key', () => {
    // The poll reads these VK entries through isKeyDown; an unmapped key
    // silently reads as never-pressed and drops that gesture signal.
    for (const vk of [VK.back, VK.tab, VK.return, VK.escape, VK.space, VK.delete, VK.control, VK.menu, VK.lwin, VK.rwin]) {
      expect(macKeyCodeFor(vk), `vk 0x${vk.toString(16)}`).toBeDefined()
    }
  })

  it('maps the whole editable-key ranges the detector watches', () => {
    for (const { from, to } of EDITABLE_VK_RANGES) {
      for (let vk = from; vk <= to; vk += 1) {
        expect(macKeyCodeFor(vk), `vk 0x${vk.toString(16)}`).toBeDefined()
      }
    }
  })

  it('blocks the Finder owner for the desktop and file windows', () => {
    expect(MAC_TEXT_CONTEXT_BLOCKED_OWNERS).toContain('Finder')
  })

  it('limits a missing pointer library to WeChat and WPS and reports it once', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const load = vi.fn(() => { throw new Error('missing') })
      const sample = macSelectionPointer(() => 12, load)
      const point = { x: 10, y: -20 }
      expect(sample('com.apple.Safari', point, true)).toBeNull()
      expect(load).not.toHaveBeenCalled()
      expect(sample('微信', point, true)?.control).toBeNull()
      expect(sample('WPS Office', point, false)?.isCurrent()).toBe(false)
      expect(sample('com.apple.TextEdit', point, true)).toBeNull()
      expect(load).toHaveBeenCalledOnce()
      expect(warn).toHaveBeenCalledOnce()
    } finally {
      warn.mockRestore()
    }
  })

  it('refuses to load off darwin', async () => {
    if (process.platform === 'darwin') return
    await expect(loadMacInputApi()).rejects.toThrow('darwin')
  })
})
