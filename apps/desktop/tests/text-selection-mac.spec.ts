import { describe, expect, it } from 'vitest'

import { MAC_TEXT_CONTEXT_BLOCKED_OWNERS, loadMacInputApi, macKeyCodeFor } from '../src/text-selection/mac-input-api.ts'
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

  it('refuses to load off darwin', async () => {
    if (process.platform === 'darwin') return
    await expect(loadMacInputApi()).rejects.toThrow('darwin')
  })
})
