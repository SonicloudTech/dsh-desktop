import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { preloadBundledCrt } from '../src/crt'

/** Vendor load order: vcruntime first, then msvcp140 (the latter imports the former). */
const CRT_FILES = [
  'vcruntime140.dll', 'vcruntime140_1.dll',
  'msvcp140.dll', 'msvcp140_1.dll', 'msvcp140_2.dll',
  'msvcp140_atomic_wait.dll', 'msvcp140_codecvt_ids.dll',
] as const

/** Expected absolute paths for one payload directory. */
const crtPaths = (dir: string) => CRT_FILES.map(name => join(dir, name))

function recordingInternals(platform: NodeJS.Platform, present: readonly string[]) {
  const loaded: string[] = []
  return {
    internals: {
      platform,
      exists: (path: string) => present.includes(path),
      load: (path: string) => {
        loaded.push(path)
      },
      warn: () => {},
    },
    loaded,
  }
}

describe('preloadBundledCrt', () => {
  it('loads every present CRT entry in dependency order on win32', () => {
    const { internals, loaded } = recordingInternals('win32', crtPaths('/payload-full'))
    expect(preloadBundledCrt('/payload-full', internals)).toEqual(crtPaths('/payload-full'))
    expect(loaded).toEqual(crtPaths('/payload-full'))
  })

  it('skips missing entries instead of failing', () => {
    const present = crtPaths('/payload-gap').filter(path => !path.endsWith('msvcp140_2.dll'))
    const { internals, loaded } = recordingInternals('win32', present)
    expect(preloadBundledCrt('/payload-gap', internals)).toEqual(present)
    expect(loaded).toEqual(present)
  })

  it('does nothing off win32', () => {
    const { internals, loaded } = recordingInternals('darwin', crtPaths('/payload-darwin'))
    expect(preloadBundledCrt('/payload-darwin', internals)).toEqual([])
    expect(loaded).toEqual([])
  })

  it('falls back to the system runtime when a load throws', () => {
    const warnings: string[] = []
    const result = preloadBundledCrt('/payload-throw', {
      platform: 'win32',
      exists: () => true,
      load: () => {
        throw new Error('boom')
      },
      warn: message => warnings.push(message),
    })
    expect(result).toEqual([])
    expect(warnings[0]).toContain('bundled CRT preload failed')
  })

  it('preloads each directory only once', () => {
    const { internals, loaded } = recordingInternals('win32', crtPaths('/payload-once'))
    preloadBundledCrt('/payload-once', internals)
    preloadBundledCrt('/payload-once', internals)
    expect(loaded).toEqual(crtPaths('/payload-once'))
  })
})
