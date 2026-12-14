import { describe, expect, it, vi } from 'vitest'
import { shutdownVendor, type ShutdownTargets } from '../src/shutdown'

function recordingTargets() {
  const calls: string[] = []
  const targets: ShutdownTargets = {
    umouse: {
      unregisterCallbacks: () => calls.push('umouse.unregister'),
      stop: () => calls.push('umouse.stop'),
    },
    typer: {
      setLogCallback: (cb) => {
        expect(cb).toBeNull()
        calls.push('typer.unlog')
      },
      shutdown: () => calls.push('typer.shutdown'),
    },
  }
  return { calls, targets }
}

describe('shutdownVendor', () => {
  it('runs detach → drain → close in order', async () => {
    const { calls, targets } = recordingTargets()
    await shutdownVendor(targets, { wait: async () => {
      calls.push('drain')
    } })
    expect(calls).toEqual([
      'umouse.unregister', 'typer.unlog',
      'drain',
      'umouse.stop', 'typer.shutdown',
    ])
  })

  it('tolerates a throwing handle and still closes the rest', async () => {
    const { targets } = recordingTargets()
    targets.umouse.unregisterCallbacks = () => {
      throw new Error('already stopped')
    }
    const typerShutdown = vi.spyOn(targets.typer, 'shutdown')
    await expect(shutdownVendor(targets, { wait: async () => {} })).resolves.toBeUndefined()
    expect(typerShutdown).toHaveBeenCalled()
  })
})
