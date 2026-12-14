/**
 * Certum SimplySign code signer for packaging runs: the private key lives in
 * Certum's cloud, reached through the local SimplySign CSP, so every file is
 * one serial cloud round-trip. SHA-256 requires selecting the certificate by
 * thumbprint (`/sha1`); subject-name selection (`/n`) fails in the CSP for
 * SHA-256, and RFC 3161 timestamps require timestamp.certum.pl — time.certum.pl
 * serves only the legacy `/t` protocol. Transient cloud failures are retried;
 * anything else stops the packaging run.
 */

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { inspectWindowsRuntimeSignature } from './windows-runtime-signature.mjs'

const execFileAsync = promisify(execFile)

/** Cloud round-trip failures worth retrying with a growing backoff — the cloud
 * throttles long signing bursts, so the tail delays outlast a rate window. */
const RETRY_DELAYS_MS = [3_000, 7_000, 15_000, 30_000, 60_000, 90_000, 120_000]

/**
 * Files the SimplySign cloud rejects outright: NSIS compiles its uninstaller
 * bootstrap with a placeholder PE header, which the Certum CSP classifies as a
 * bad executable format (0x800700C1) on every signtool generation. The
 * installer itself is signed normally; only the embedded uninstaller loses
 * its signature.
 */
function isCloudUnsignable(path) {
  return /__uninstaller\.exe$/iu.test(path)
}

/**
 * Build a serial SimplySign signer compatible with electron-builder's custom
 * sign hook and the packaging scripts' runtime signing stages.
 * @param {object} options Signer facts.
 * @param {string} options.signTool Absolute SignTool executable path.
 * @param {string} options.thumbprint Certificate thumbprint selecting the EV certificate.
 * @param {string} options.timestampUrl RFC 3161 timestamp endpoint (timestamp.certum.pl).
 * @returns {(configuration: { path: string, hash?: string, isNest?: boolean }) => Promise<void>} The signer.
 */
export function createSimplySignSigner(options) {
  let pending = Promise.resolve()
  return (configuration) => {
    pending = pending.then(async () => {
      if (configuration.hash !== undefined && configuration.hash !== 'sha256') {
        throw new Error(`SimplySign signing requires SHA-256, received ${configuration.hash}`)
      }
      if (configuration.isNest) throw new Error('SimplySign signing does not support appended signatures')
      if (isCloudUnsignable(configuration.path)) return
      // An already-valid signature by the same certificate skips the cloud
      // round-trip, so repeated hooks over one file never rewrite its bytes.
      const signature = await inspectWindowsRuntimeSignature(configuration.path)
      if (signature.status === 'Valid' && signature.thumbprint?.toUpperCase() === options.thumbprint.toUpperCase()) return
      let lastError
      for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
        if (attempt > 0) await new Promise(resolve => { setTimeout(resolve, RETRY_DELAYS_MS[attempt - 1]) })
        try {
          const { stdout, stderr } = await execFileAsync(options.signTool, [
            'sign', '/v', '/fd', 'sha256',
            '/sha1', options.thumbprint,
            '/tr', options.timestampUrl, '/td', 'sha256',
            configuration.path,
          ], { windowsHide: true, timeout: 180_000 })
          if (stdout !== '') process.stdout.write(stdout)
          if (stderr !== '') process.stderr.write(stderr)
          return
        } catch (error) {
          lastError = error
        }
      }
      throw lastError
    })
    return pending
  }
}
