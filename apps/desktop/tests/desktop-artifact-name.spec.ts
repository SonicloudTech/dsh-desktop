/**
 * Desktop artifact naming: one module decides the installer name for the
 * builder template and for every script that looks the artifact up, including
 * the per-channel product name and marker.
 */
import { describe, expect, it } from 'vitest'
import {
  desktopArtifactBase, desktopArtifactBrand, desktopArtifactName, desktopArtifactNameTemplate,
  desktopArtifactVersionPattern,
} from '../scripts/desktop-artifact-name.mjs'
import { DEFAULT_DESKTOP_CHANNEL, desktopChannel, resolveDesktopChannel } from '../../../scripts/channels.mjs'

/** Expand an electron-builder template the way the builder does. */
function expand(template: string, values: Record<string, string>): string {
  return template.replace(/\$\{(\w+)\}/gu, (_match, key: string) => values[key] ?? '')
}

describe('desktop artifact names', () => {
  it('names signed production installers on both platforms', () => {
    expect(desktopArtifactName('0.2.1-alpha.1', 'win', 'x64', 'exe', {}, false)).toBe('DSH Mouse-0.2.1-alpha.1-win-x64-ch1002.exe')
    expect(desktopArtifactName('0.2.1-alpha.1', 'mac', 'arm64', 'dmg', {}, false)).toBe('DSH Mouse-0.2.1-alpha.1-mac-arm64-ch1002.dmg')
  })

  it('appends the Shengyun test marker and then the unsigned marker', () => {
    expect(desktopArtifactName('1.2.3', 'win', 'x64', 'exe', { DSH_SHENGYUN_ENV: 'test' }, false))
      .toBe('DSH Mouse-1.2.3-win-x64-test-ch1002.exe')
    expect(desktopArtifactName('1.2.3', 'win', 'x64', 'exe', { DSH_SHENGYUN_ENV: 'test' }, true))
      .toBe('DSH Mouse-1.2.3-win-x64-test-ch1002-unsigned.exe')
  })

  it('names explicit MaoHao-channel installers with their brand and no channel marker', () => {
    const channel = { DSH_CHANNEL: '1015' }
    expect(desktopArtifactName('0.2.1-alpha.1', 'win', 'x64', 'exe', channel, false))
      .toBe('贸号Harness-0.2.1-alpha.1-win-x64.exe')
    expect(desktopArtifactName('1.2.3', 'win', 'x64', 'exe', { ...channel, DSH_SHENGYUN_ENV: 'test' }, true))
      .toBe('贸号Harness-1.2.3-win-x64-test-unsigned.exe')
  })

  it('expands the builder template to the names the scripts look up', () => {
    const environments = [{}, { DSH_SHENGYUN_ENV: 'test' }, { DSH_CHANNEL: '1015' }]
    for (const environment of environments) {
      for (const unsigned of [false, true]) {
        const expanded = expand(desktopArtifactNameTemplate(environment, unsigned),
          { version: '1.2.3', os: 'mac', arch: 'arm64', ext: 'zip' })
        expect(expanded).toBe(desktopArtifactName('1.2.3', 'mac', 'arm64', 'zip', environment, unsigned))
      }
    }
  })

  it('starts every name with the base the release listings are filtered by', () => {
    expect(desktopArtifactBase('1.2.3', 'win', 'x64', {}, false))
      .toBe(`${desktopArtifactBrand({})}-1.2.3-win-x64-ch1002`)
    expect(desktopArtifactBrand({})).toBe(desktopChannel(DEFAULT_DESKTOP_CHANNEL).brand.zh)
    expect(desktopArtifactBrand({ DSH_CHANNEL: '1015' })).toBe('贸号Harness')
  })

  it('matches its own names with the discovery pattern and no others', () => {
    const environments = [{}, { DSH_SHENGYUN_ENV: 'test' }, { DSH_CHANNEL: '1015' }]
    for (const environment of environments) {
      const pattern = desktopArtifactVersionPattern(environment)
      for (const unsigned of [false, true]) {
        const name = `dir/${desktopArtifactName('0.2.1+build.7', 'win', 'x64', 'exe', environment, unsigned)}`
        expect(pattern.exec(name)?.groups?.version).toBe('0.2.1+build.7')
      }
    }
    expect(desktopArtifactVersionPattern({}).exec('贸号Harness-0.2.1-win-x64.exe')).toBeNull()
    expect(desktopArtifactVersionPattern({ DSH_CHANNEL: '1015' }).exec('DSH Mouse-0.2.1-win-x64-ch1002.exe')).toBeNull()
  })
})

describe('resolveDesktopChannel', () => {
  it('treats an unset or empty variable as the default channel', () => {
    expect(resolveDesktopChannel({})).toBe(DEFAULT_DESKTOP_CHANNEL)
    expect(resolveDesktopChannel({ DSH_CHANNEL: '' })).toBe(DEFAULT_DESKTOP_CHANNEL)
  })

  it('fails loud on an unknown channel', () => {
    expect(() => resolveDesktopChannel({ DSH_CHANNEL: '9999' })).toThrow(/DSH_CHANNEL/)
  })
})
