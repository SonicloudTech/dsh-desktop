import { MAC_TEXT_CONTEXT_BLOCKED_OWNERS } from './mac-input-api.ts'
import { TEXT_CONTEXT_BLOCKED_CLASSES } from './win-input-api.ts'

const blocked = process.platform === 'darwin' ? MAC_TEXT_CONTEXT_BLOCKED_OWNERS : TEXT_CONTEXT_BLOCKED_CLASSES

/**
 * Check the foreground at both gesture edges and immediately before copying.
 * @param name - Windows class or macOS application name, if available.
 * @returns Whether the foreground is outside the platform exclusion list.
 */
export function allowsTextSelection(name: string | null): boolean {
  return name === null || !blocked.includes(name)
}
