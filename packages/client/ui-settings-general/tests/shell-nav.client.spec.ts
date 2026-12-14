// @vitest-environment jsdom
/** The navigation service routes section opens to the attached shell store. */
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import { createSettingsShellStore } from '../src/client/shell-store.ts'
import { SettingsShellNav } from '../src/client/shell-nav.ts'

describe('settings shell nav', () => {
  it('errors before the shell attaches and routes to it afterwards', () => {
    const ctx = new Context()
    const nav = new SettingsShellNav(ctx)
    expect(() => { nav.openSection('voice-mouse') }).toThrow(/has not attached/)

    const shell = createSettingsShellStore().create()
    const openSection = vi.fn((id: string) => { shell.actions.openSection(id) })
    nav.attach(openSection)
    nav.openSection('voice-mouse')
    expect(openSection).toHaveBeenCalledWith('voice-mouse')
    const state = shell.store.getSnapshot()
    expect(state).toMatchObject({ open: true, activeId: 'voice-mouse' })
  })
})
