import { delimiter, sep } from 'node:path'
import { describe, expect, it } from 'vitest'
import { bindingsDir, libDir, prependPath, unpackedPath } from '../src/paths'

describe('payload paths', () => {
  it('resolve bindings and lib inside the package deps tree', () => {
    expect(bindingsDir()).toMatch(/[\\/]deps[\\/]bindings$/u)
    expect(libDir()).toMatch(/[\\/]deps[\\/]lib$/u)
  })
})

describe('unpackedPath', () => {
  it('rewrites an in-archive path to its physical unpacked twin', () => {
    const archive = `C:${sep}app${sep}resources${sep}app.asar${sep}dsh${sep}node_modules${sep}lib`
    const unpacked = `C:${sep}app${sep}resources${sep}app.asar.unpacked${sep}dsh${sep}node_modules${sep}lib`
    expect(unpackedPath(archive)).toBe(unpacked)
  })

  it('targets the last archive segment when a path crosses several', () => {
    const archive = `C:${sep}outer.asar${sep}x${sep}inner.asar${sep}y`
    expect(unpackedPath(archive)).toBe(`C:${sep}outer.asar${sep}x${sep}inner.asar.unpacked${sep}y`)
  })

  it('passes non-archive paths through unchanged', () => {
    const physical = `C:${sep}app${sep}resources${sep}app.asar.unpacked${sep}dsh${sep}lib`
    expect(unpackedPath(physical)).toBe(physical)
    expect(unpackedPath(`C:${sep}plain${sep}deps${sep}lib`)).toBe(`C:${sep}plain${sep}deps${sep}lib`)
  })
})

describe('prependPath', () => {
  it('prepends the payload directory', () => {
    const env: { PATH?: string } = { PATH: `/usr/bin${delimiter}/bin` }
    prependPath('/payload', env)
    expect(env.PATH).toBe(`/payload${delimiter}/usr/bin${delimiter}/bin`)
  })

  it('is idempotent when the directory already leads PATH', () => {
    const env: { PATH?: string } = { PATH: `/payload${delimiter}/usr/bin` }
    prependPath('/payload', env)
    expect(env.PATH).toBe(`/payload${delimiter}/usr/bin`)
  })

  it('handles an unset PATH', () => {
    const env: { PATH?: string } = {}
    prependPath('/payload', env)
    expect(env.PATH).toBe(`/payload${delimiter}`)
  })
})
