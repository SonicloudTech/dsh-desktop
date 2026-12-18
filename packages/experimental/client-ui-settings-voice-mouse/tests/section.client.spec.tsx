// @vitest-environment jsdom
/** The settings section registers beside the chip, renders the device carousel, and writes per-device prefs. */
import assert from 'node:assert/strict'
import { Context, Service } from '@deepseek-ai/cordis'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { VoiceMouseInjected as InjectedShape } from '../src/client/mount.ts'
import { RemoteError, type TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DeviceSettingsSection } from '../src/client/DeviceSettingsSection.tsx'
import { inject, mountVoiceMouseUi, type VoiceMouseInjected } from '../src/client/mount.ts'
import { NS, zh } from '../src/client/locales.ts'

afterEach(() => { cleanup() })

/** Open one picker trigger and settle the row naming `option`. */
function pick(label: string, option: string): void {
  fireEvent.click(screen.getByRole('button', { name: label }))
  fireEvent.click(screen.getByRole('menuitemradio', { name: option }))
}

const REMOTE: TypertRemoteContribution = {
  package: '@deepseek-ai/dsh-experimental-api-voice-mouse',
  descriptors: [],
}

const DEVICES = [
  { id: 'SN1', sn: 'SN1', battery: 86, mode: 'USB' as const, dpi: 1600 as number | null },
  { id: 'SN2', sn: 'SN2', battery: 12, mode: 'BLE' as const, dpi: null as number | null },
]

const STORED = {
  language: 'zh',
  translationSource: 'zh',
  translationTarget: 'en',
  keyBindings: { 1: 'copy' },
  devicePrefs: { SN2: { language: 'en', punctuate: false } },
}

function fakeForm(value: Record<string, unknown>, writable: boolean): {
  form: ConfigForm<Record<string, unknown>>
  mutate: ReturnType<typeof vi.fn>
} {
  const mutate = vi.fn(async () => true)
  const snapshot = {
    status: 'ready' as const, value, base: undefined, user: undefined,
    revision: 1, writable, mode: 'host' as const,
  }
  const form: ConfigForm<Record<string, unknown>> = {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    mutate,
    set: async () => true,
    unset: async () => true,
  }
  return { form, mutate }
}

function sectionProps(stored: Record<string, unknown>, devices = DEVICES, writable = true, signedIn = true, screenRecordingPermitted?: boolean) {
  const { form, mutate } = fakeForm(stored, writable)
  const deviceStore = createSnapshotStore({ devices, provisioning: [], dpiOptions: [800, 1600, 3200],
    textSelection: { supported: false, enabled: false, signedIn, mode: 'auto', pinnedFrom: 'auto', translationTo: '' },
    ...screenRecordingPermitted === undefined ? {} : { screenRecordingPermitted } })
  type SetDpi = InjectedShape['setDpi']
  const setDpi = vi.fn<SetDpi>(async () => ({ ok: true, value: { sn: 'SN1', dpi: 1600, applied: true } }))
  const props = {
    close: vi.fn(),
    t: makeTranslate(zh, commonZh),
    useVoiceMouse: bindSnapshotSelector(deviceStore),
    openSettings: vi.fn(),
    setDpi,
    configForm: () => form,
  }
  return { props: props as unknown as Parameters<typeof DeviceSettingsSection>[0], mutate, setDpi, deviceStore }
}

it('registers the settings section and the chip, and withdraws both on disposal', async () => {
  const ctx = new Context()
  const unmount = vi.fn(async () => {})
  class Remote extends Service {
    constructor() { super(ctx, 'remote') }
    async $mount(contribution: TypertRemoteContribution) {
      expect(contribution).toBe(REMOTE)
      return unmount
    }
  }
  new Remote()
  const openSection = vi.fn()
  ctx.provide('settingsShellNav', { openSection })
  ctx.provide('configForms', { get: () => undefined, whileServed: (_names: readonly string[], fn: () => void) =>{  fn() } })
  ctx.provide('locale', new LocaleRuntime(ctx))
  ctx.provide('voiceMouseClient', { state: { useVoiceMouse: () => undefined, getSnapshot: () => ({ devices: [], provisioning: [], dpiOptions: [], textSelection: { supported: false, enabled: false, signedIn: false, mode: 'auto', pinnedFrom: 'auto', translationTo: '' } }), subscribe: () => () => {} }, watch: () => () => {}, setDpi: vi.fn() })
  await ctx.plugin(SlotRegistry)
  ctx.slots.register({ name: 'root', children: {
    'conversation.input.left': { kind: 'list', scope: 'root' },
    'settings.section': { kind: 'list', scope: 'root' },
  } } as never, () => null)
  const fiber = ctx.plugin({ inject: [...inject], apply: pluginCtx => mountVoiceMouseUi(pluginCtx, REMOTE) })
  await fiber
  try {
    const section = ctx.slots.entries('settings.section').find(item => item.options?.id === 'voice-mouse')
    expect(section).toMatchObject({ options: { order: 5 }, locale: NS })
    const actions = section!.inject!() as unknown as VoiceMouseInjected
    assert.equal(typeof actions.configForm(), 'undefined')
    const chip = ctx.slots.entries('conversation.input.left').find(item => item.options?.id === 'voice-mouse')
    assert.equal(typeof chip, 'object')
    const chipActions = chip!.inject!() as unknown as VoiceMouseInjected
    chipActions.openSettings()
    expect(openSection).toHaveBeenCalledWith('voice-mouse')
  } finally { await fiber.dispose() }
  expect(ctx.slots.entries('settings.section').some(item => item.options?.id === 'voice-mouse')).toBe(false)
  expect(unmount).toHaveBeenCalledOnce()
})

describe('device settings section', () => {
  it('renders the carousel, the selected device rows, and per-device merged prefs', () => {
    const { props } = sectionProps(STORED)
    render(<DeviceSettingsSection {...props} />)
    expect(screen.getByText(zh.intro.replace('{count}', '2'))).toBeDefined()
    expect(screen.getByText(zh.deviceName)).toBeDefined()
    expect(screen.getByText('SN1')).toBeDefined()
    expect(screen.getByText(zh.transportUsbReceiver)).toBeDefined()
    expect(screen.getByText(zh.battery.replace('{value}', '86'))).toBeDefined()
    expect(screen.getByLabelText(zh.dpiRow).textContent).toBe('1600')
    // SN2's overlay: language en, punctuate off.
    fireEvent.click(screen.getByRole('button', { name: zh.nextDevice }))
    expect(screen.getByText(zh.deviceName)).toBeDefined()
    expect(screen.getByText('SN2')).toBeDefined()
    expect(screen.getByText(zh.transportBle)).toBeDefined()
    expect(screen.getByLabelText(zh.voiceTypingLang).textContent).toBe(zh.langEn)
    // SN2 无硬件上报 → 占位符；SN1 有 → 显示 1600（已在上方断言）
    expect(screen.getByLabelText(zh.dpiRow).textContent).toBe(zh.dpiPick)
  })

  it('writes single ops under the selected device prefs path', async () => {
    const { props, mutate } = sectionProps(STORED)
    render(<DeviceSettingsSection {...props} />)
    pick(zh.mKeyRow, zh.actionEnter)
    await waitFor(() =>{  expect(mutate).toHaveBeenCalledWith(
      [{ op: 'set', path: ['devicePrefs', 'SN1', 'keyBindings'], value: { 1: 'enter' } }]) })
    fireEvent.click(screen.getByLabelText(zh.speechKeyTranslation))
    await waitFor(() =>{  expect(mutate).toHaveBeenCalledWith(
      [{ op: 'set', path: ['devicePrefs', 'SN1', 'speechKeyMode'], value: 'translate' }]) })
  })

  it('offers and persists the show-desktop M-key action', async () => {
    const { props, mutate } = sectionProps(STORED)
    render(<DeviceSettingsSection {...props} />)
    pick(zh.mKeyRow, zh.actionDesktop)
    await waitFor(() => { expect(mutate).toHaveBeenCalledWith(
      [{ op: 'set', path: ['devicePrefs', 'SN1', 'keyBindings'], value: { 1: 'desktop' } }]) })
  })

  it('offers and persists the link M-key action', async () => {
    const { props, mutate } = sectionProps(STORED)
    render(<DeviceSettingsSection {...props} />)
    pick(zh.mKeyRow, zh.actionLink)
    await waitFor(() => { expect(mutate).toHaveBeenCalledWith(
      [{ op: 'set', path: ['devicePrefs', 'SN1', 'keyBindings'], value: { 1: 'link' } }]) })
  })

  it('offers and persists the screenshot M-key action', async () => {
    const { props, mutate } = sectionProps(STORED)
    render(<DeviceSettingsSection {...props} />)
    pick(zh.mKeyRow, zh.actionScreenshot)
    await waitFor(() => { expect(mutate).toHaveBeenCalledWith(
      [{ op: 'set', path: ['devicePrefs', 'SN1', 'keyBindings'], value: { 1: 'screenshot' } }]) })
  })

  it('flags the screenshot action as sign-in required while logged out', () => {
    const stored = { ...STORED, devicePrefs: { ...STORED.devicePrefs,
      SN1: { keyBindings: { 1: 'screenshot' } } } }
    const { props } = sectionProps(stored, DEVICES, true, false)
    render(<DeviceSettingsSection {...props} />)
    expect(screen.getByText(zh.mKeyNeedLogin)).toBeDefined()
  })

  it('hides the sign-in note for the screenshot action once signed in', () => {
    const stored = { ...STORED, devicePrefs: { ...STORED.devicePrefs,
      SN1: { keyBindings: { 1: 'screenshot' } } } }
    const { props } = sectionProps(stored)
    render(<DeviceSettingsSection {...props} />)
    expect(screen.queryByText(zh.mKeyNeedLogin)).toBeNull()
  })

  it('shows the Screen Recording note when the darwin verdict denies', () => {
    const stored = { ...STORED, devicePrefs: { ...STORED.devicePrefs,
      SN1: { keyBindings: { 1: 'screenshot' } } } }
    const { props } = sectionProps(stored, DEVICES, true, true, false)
    render(<DeviceSettingsSection {...props} />)
    expect(screen.getByText(zh.mKeyNeedScreenPermission)).toBeDefined()
  })

  it('hides the Screen Recording note while the verdict is absent', () => {
    const stored = { ...STORED, devicePrefs: { ...STORED.devicePrefs,
      SN1: { keyBindings: { 1: 'screenshot' } } } }
    const { props } = sectionProps(stored, DEVICES, true, true, true)
    render(<DeviceSettingsSection {...props} />)
    expect(screen.queryByText(zh.mKeyNeedScreenPermission)).toBeNull()
  })

  it('shows the link URL row only for the link action', () => {
    const plain = sectionProps(STORED)
    render(<DeviceSettingsSection {...plain.props} />)
    expect(screen.queryByLabelText(zh.linkRow)).toBeNull()
  })

  it('shows the word save directory row only for the screenshot action', () => {
    const plain = sectionProps(STORED)
    render(<DeviceSettingsSection {...plain.props} />)
    expect(screen.queryByLabelText(zh.wordDirRow)).toBeNull()
  })

  it('hides the browse button when no desktop picker bridge exists', () => {
    const stored = { ...STORED, keyBindings: { 1: 'screenshot' }, wordSaveDir: 'D:/Documents' }
    const { props } = sectionProps(stored)
    render(<DeviceSettingsSection {...props} />)
    expect(screen.getByLabelText(zh.wordDirRow)).toBeDefined()
    expect(screen.queryByRole('button', { name: zh.wordDirBrowse })).toBeNull()
  })

  it('fills the draft from the desktop directory picker, then commits it', async () => {
    const stored = { ...STORED, keyBindings: { 1: 'screenshot' }, wordSaveDir: 'D:/Documents' }
    const { props, mutate } = sectionProps(stored)
    const holder = globalThis as typeof globalThis & { __DSH_DIRECTORY_PICKER__?: { pick: () => Promise<string | null> } }
    holder.__DSH_DIRECTORY_PICKER__ = { pick: async () => 'E:/Picked Docs' }
    try {
      render(<DeviceSettingsSection {...props} />)
      fireEvent.click(screen.getByRole('button', { name: zh.wordDirBrowse }))
      const input = await waitFor(() => {
        const found = screen.getByLabelText(zh.wordDirRow) as HTMLInputElement
        expect(found.value).toBe('E:/Picked Docs')
        return found
      })
      expect(input.getAttribute('aria-invalid')).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: zh.wordDirConfirm }))
      await waitFor(() => { expect(mutate).toHaveBeenCalledWith(
        [{ op: 'set', path: ['wordSaveDir'], value: 'E:/Picked Docs' }]) })
    } finally {
      delete holder.__DSH_DIRECTORY_PICKER__
    }
  })

  it('leaves the stored directory untouched when the picker cancels', async () => {
    const stored = { ...STORED, keyBindings: { 1: 'screenshot' }, wordSaveDir: 'D:/Documents' }
    const { props, mutate } = sectionProps(stored)
    const holder = globalThis as typeof globalThis & { __DSH_DIRECTORY_PICKER__?: { pick: () => Promise<string | null> } }
    holder.__DSH_DIRECTORY_PICKER__ = { pick: async () => null }
    try {
      render(<DeviceSettingsSection {...props} />)
      fireEvent.click(screen.getByRole('button', { name: zh.wordDirBrowse }))
      await waitFor(() => {
        const settled = screen.getByLabelText(zh.wordDirRow) as HTMLInputElement
        expect(settled.value).toBe('D:/Documents')
      })
      expect(mutate).not.toHaveBeenCalled()
    } finally {
      delete holder.__DSH_DIRECTORY_PICKER__
    }
  })

  it('commits the word save directory on confirm as a global field', async () => {
    const stored = { ...STORED, keyBindings: { 1: 'screenshot' }, wordSaveDir: 'D:/Documents' }
    const { props, mutate } = sectionProps(stored)
    render(<DeviceSettingsSection {...props} />)
    const input = screen.getByLabelText(zh.wordDirRow) as HTMLInputElement
    expect(input.value).toBe('D:/Documents')
    fireEvent.change(input, { target: { value: 'E:/Docs' } })
    expect(mutate).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: zh.wordDirConfirm }))
    await waitFor(() => { expect(mutate).toHaveBeenCalledWith(
      [{ op: 'set', path: ['wordSaveDir'], value: 'E:/Docs' }]) })
  })

  it('rejects a relative word save directory without writing', () => {
    const stored = { ...STORED, keyBindings: { 1: 'screenshot' }, wordSaveDir: 'D:/Documents' }
    const { props, mutate } = sectionProps(stored)
    render(<DeviceSettingsSection {...props} />)
    const input = screen.getByLabelText(zh.wordDirRow) as HTMLInputElement
    fireEvent.change(input, { target: { value: 'relative/path' } })
    fireEvent.click(screen.getByRole('button', { name: zh.wordDirConfirm }))
    expect(mutate).not.toHaveBeenCalled()
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByText(zh.wordDirInvalid)).toBeDefined()
  })

  it('restores the default save location when the draft clears', async () => {
    const stored = { ...STORED, keyBindings: { 1: 'screenshot' }, wordSaveDir: 'D:/Documents' }
    const { props, mutate } = sectionProps(stored)
    render(<DeviceSettingsSection {...props} />)
    fireEvent.change(screen.getByLabelText(zh.wordDirRow), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: zh.wordDirConfirm }))
    await waitFor(() => { expect(mutate).toHaveBeenCalledWith(
      [{ op: 'set', path: ['wordSaveDir'], value: '' }]) })
  })

  it('commits the link URL draft on confirm, not per keystroke', async () => {
    const stored = { ...STORED, devicePrefs: { ...STORED.devicePrefs,
      SN1: { keyBindings: { 1: 'link' }, mKeyLinkTarget: 'https://example.com/' } } }
    const { props, mutate } = sectionProps(stored)
    render(<DeviceSettingsSection {...props} />)
    const input = screen.getByLabelText(zh.linkRow) as HTMLInputElement
    expect(input.value).toBe('https://example.com/')
    expect(input.getAttribute('aria-invalid')).toBeNull()
    fireEvent.change(input, { target: { value: 'https://next.example/' } })
    expect(mutate).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: zh.linkConfirm }))
    await waitFor(() => { expect(mutate).toHaveBeenCalledTimes(1) })
    expect(mutate).toHaveBeenCalledWith(
      [{ op: 'set', path: ['devicePrefs', 'SN1', 'mKeyLinkTarget'], value: 'https://next.example/' }])
  })

  it('rejects an invalid link draft on confirm without writing', () => {
    const stored = { ...STORED, devicePrefs: { ...STORED.devicePrefs,
      SN1: { keyBindings: { 1: 'link' }, mKeyLinkTarget: 'https://example.com/' } } }
    const { props, mutate } = sectionProps(stored)
    render(<DeviceSettingsSection {...props} />)
    const input = screen.getByLabelText(zh.linkRow) as HTMLInputElement
    fireEvent.change(input, { target: { value: 'ftp://nope.example/' } })
    fireEvent.click(screen.getByRole('button', { name: zh.linkConfirm }))
    expect(mutate).not.toHaveBeenCalled()
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByText(zh.linkInvalid)).toBeDefined()
    expect(input.value).toBe('ftp://nope.example/')
    // Typing again clears the rejection flag.
    fireEvent.change(input, { target: { value: 'https://ok.example/' } })
    expect(input.getAttribute('aria-invalid')).toBeNull()
  })

  it('discards the link draft when the carousel switches devices', () => {
    const stored = { ...STORED, devicePrefs: { ...STORED.devicePrefs,
      SN1: { keyBindings: { 1: 'link' }, mKeyLinkTarget: 'https://example.com/' } } }
    const { props } = sectionProps(stored)
    render(<DeviceSettingsSection {...props} />)
    fireEvent.change(screen.getByLabelText(zh.linkRow), { target: { value: 'https://draft.example/' } })
    fireEvent.click(screen.getByRole('button', { name: zh.nextDevice }))
    fireEvent.click(screen.getByRole('button', { name: zh.nextDevice }))
    expect((screen.getByLabelText(zh.linkRow) as HTMLInputElement).value).toBe('https://example.com/')
  })

  it('flags a stored non-http link URL without rewriting it', () => {
    const stored = { ...STORED, devicePrefs: { ...STORED.devicePrefs,
      SN1: { keyBindings: { 1: 'link' }, mKeyLinkTarget: 'ftp://nope.example/' } } }
    const { props } = sectionProps(stored)
    render(<DeviceSettingsSection {...props} />)
    expect(screen.getByLabelText(zh.linkRow).getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByText(zh.linkInvalid)).toBeDefined()
  })

  it('swaps the pair when the source picker takes the target language', async () => {
    const { props, mutate } = sectionProps(STORED)
    render(<DeviceSettingsSection {...props} />)
    fireEvent.click(screen.getByRole('button', { name: zh.sourceLabel }))
    // Taking the other end's language swaps, so every row stays clickable.
    for (const row of screen.getAllByRole('menuitemradio')) {
      expect((row as HTMLButtonElement).disabled).toBe(false)
    }
    fireEvent.click(screen.getByRole('menuitemradio', { name: zh.langEn }))
    await waitFor(() => { expect(mutate).toHaveBeenCalledWith([
      { op: 'set', path: ['devicePrefs', 'SN1', 'translationSource'], value: 'en' },
      { op: 'set', path: ['devicePrefs', 'SN1', 'translationTarget'], value: 'zh' },
    ]) })
  })

  it('swaps the pair when the target picker takes the source language', async () => {
    const { props, mutate } = sectionProps(STORED)
    render(<DeviceSettingsSection {...props} />)
    pick(zh.targetLabel, zh.langZh)
    await waitFor(() => { expect(mutate).toHaveBeenCalledWith([
      { op: 'set', path: ['devicePrefs', 'SN1', 'translationSource'], value: 'en' },
      { op: 'set', path: ['devicePrefs', 'SN1', 'translationTarget'], value: 'zh' },
    ]) })
  })

  it('re-confirming the selected source writes the same single value', async () => {
    const { props, mutate } = sectionProps(STORED)
    render(<DeviceSettingsSection {...props} />)
    pick(zh.sourceLabel, zh.langZh)
    await waitFor(() => { expect(mutate).toHaveBeenCalledWith(
      [{ op: 'set', path: ['devicePrefs', 'SN1', 'translationSource'], value: 'zh' }]) })
  })

  it('heals a stored equal translation pair on display', () => {
    const stored = { ...STORED, devicePrefs: { SN1: { translationSource: 'zh', translationTarget: 'zh' } } }
    const { props } = sectionProps(stored)
    render(<DeviceSettingsSection {...props} />)
    expect(screen.getByLabelText(zh.sourceLabel).textContent).toBe(zh.langZh)
    expect(screen.getByLabelText(zh.targetLabel).textContent).toBe(zh.langEn)
  })

  it('dispatches DPI to the selected device and surfaces failures', async () => {
    const passing = sectionProps(STORED)
    const failing = sectionProps(STORED)
    failing.setDpi.mockImplementation(async () => ({ ok: false, error: new RemoteError('gateway/internal', '写入通道失败', {}) }))
    const first = render(<DeviceSettingsSection {...passing.props} />)
    pick(zh.dpiRow, '1600')
    await waitFor(() =>{  expect(passing.setDpi).toHaveBeenCalledWith('SN1', 1600) })
    first.unmount()
    render(<DeviceSettingsSection {...failing.props} />)
    pick(zh.dpiRow, '1600')
    await screen.findByRole('alert')
    expect(screen.getByRole('alert').textContent).toBe('写入通道失败')
  })

  it('shows the offline guide and no carousel without resolved devices', () => {
    const { props } = sectionProps(STORED, [])
    render(<DeviceSettingsSection {...props} />)
    expect(screen.getByText(zh.offlineGuide)).toBeDefined()
    expect(screen.queryByRole('button', { name: zh.nextDevice })).toBeNull()
    expect(screen.queryByText(zh.snRow)).toBeNull()
  })

  it('follows the hardware-reported DPI and drops the optimistic value when it arrives', async () => {
    const { props, deviceStore } = sectionProps(STORED)
    render(<DeviceSettingsSection {...props} />)
    pick(zh.dpiRow, '800')
    expect(screen.getByLabelText(zh.dpiRow).textContent).toBe('800')
    deviceStore.update((draft) => { const row = draft.devices[0]; if (row !== undefined) row.dpi = 3200 })
    await waitFor(() =>{  expect(screen.getByLabelText(zh.dpiRow).textContent).toBe('3200') })
  })

  it('shows the hardware broadcast over the persisted preference, which only backs a silent device', () => {
    // SN1 carries a hardware broadcast (1600) and a stale preference (800):
    // the broadcast is the device's authoritative state and wins. SN2 has no
    // broadcast, so its preference (800) is the fallback.
    const stored = { ...STORED, devicePrefs: { SN1: { dpi: 800 }, SN2: { dpi: 800 } } }
    const { props } = sectionProps(stored)
    render(<DeviceSettingsSection {...props} />)
    expect(screen.getByLabelText(zh.dpiRow).textContent).toBe('1600')
    fireEvent.click(screen.getByRole('button', { name: zh.nextDevice }))
    expect(screen.getByLabelText(zh.dpiRow).textContent).toBe('800')
  })

  it('disables the fieldset while the document is read-only', () => {
    const { props } = sectionProps(STORED, DEVICES, false)
    render(<DeviceSettingsSection {...props} />)
    expect(screen.getByLabelText(zh.currentSettings).hasAttribute('disabled')).toBe(true)
  })
})
