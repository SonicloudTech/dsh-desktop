import { describe, expect, it } from 'vitest'
import { loadAsr, loadScreentool, loadTyper, loadUmouse } from '../src/index'

const noPrepare = (): void => {}
const fakeBinding = (): { marker: true } => ({ marker: true })

describe('loaders', () => {
  it('reject unsupported platforms with an explicit message', () => {
    for (const platform of ['linux', 'freebsd'] as const) {
      const internals = { platform, prepare: noPrepare }
      expect(() => loadUmouse(internals)).toThrow(/win32 and darwin only/u)
      expect(() => loadAsr(internals)).toThrow(/win32 and darwin only/u)
      expect(() => loadTyper(internals)).toThrow(/win32 and darwin only/u)
    }
  })

  it('fail loud with the payload path when the DLL is missing', () => {
    const internals = { platform: 'win32' as const, exists: () => false, prepare: noPrepare }
    expect(() => loadUmouse(internals)).toThrow(/missing: .*uMouseSdk\.dll/u)
    expect(() => loadAsr(internals)).toThrow(/missing: .*AsrTools\.dll/u)
    expect(() => loadTyper(internals)).toThrow(/missing: .*typer\.dll/u)
    expect(() => loadScreentool(internals)).toThrow(/missing: .*screentool[\\/]win32[\\/]screentool\.dll/u)
  })

  it('guard the darwin payload names on darwin', () => {
    const internals = { platform: 'darwin' as const, exists: () => false, prepare: noPrepare }
    expect(() => loadUmouse(internals)).toThrow(/missing: .*libuMouseSdk\.dylib/u)
    expect(() => loadTyper(internals)).toThrow(/missing: .*libtyper\.dylib/u)
  })

  it('gate the ScreenTool payload by the platform table', () => {
    const missing = { platform: 'darwin' as const, exists: () => false, prepare: noPrepare }
    expect(() => loadScreentool(missing)).toThrow(/missing: .*screentool[\\/]darwin[\\/]libscreentool\.dylib/u)
    const unsupported = { platform: 'linux' as const, prepare: noPrepare }
    expect(() => loadScreentool(unsupported)).toThrow(/does not ship for linux/u)
  })

  it('return the resolved binding module after the guard passes', () => {
    const internals = {
      platform: 'win32' as const,
      exists: () => true,
      prepare: noPrepare,
      resolveBinding: fakeBinding,
    }
    expect(loadUmouse(internals)).toEqual({ marker: true })
    expect(loadAsr(internals)).toEqual({ marker: true })
    expect(loadTyper(internals)).toEqual({ marker: true })
    expect(loadScreentool(internals)).toEqual({ marker: true })
  })

  it('run the real preparation hook when no override is given', () => {
    const prepared: string[] = []
    const internals = {
      platform: 'win32' as const,
      exists: () => true,
      prepare: () => prepared.push('ran'),
      resolveBinding: fakeBinding,
    }
    loadUmouse(internals)
    expect(prepared).toEqual(['ran'])
  })
})
