/**
 * Build a serial SimplySign signer compatible with electron-builder's custom
 * sign hook and the packaging scripts' runtime signing stages.
 *
 * @param options Signer facts.
 * @param options.signTool Absolute SignTool executable path.
 * @param options.thumbprint Certificate thumbprint selecting the EV certificate.
 * @param options.timestampUrl RFC 3161 timestamp endpoint (timestamp.certum.pl).
 * @returns The signer.
 */
export function createSimplySignSigner(options: {
  signTool: string
  thumbprint: string
  timestampUrl: string
}): (configuration: { path: string, hash?: string, isNest?: boolean }) => Promise<void>
