/** Shared presentation and actions for the Host-owned Subagent settings card. */

import type { SubagentLimitsCardFace } from './subagent-limits-card-controller.ts'

/** The form source and the actions exposed by one Subagent card. */
export interface SubagentCardFace {
  hooks: SubagentLimitsCardFace['hooks']
  editLimit: SubagentLimitsCardFace['edit']
  resetLimit: SubagentLimitsCardFace['resetField']
  /** Save valid drafts through the owning namespace controller. */
  save: () => void
  /** Discard drafts without changing persisted settings. */
  discard: () => void
}

/**
 * Compose one card from the limits form; writes retain the namespace revision fence.
 * @param limits - Limit form source and actions.
 * @returns Framework-bound sources and shared save/discard actions.
 */
export function subagentCardFace(limits: SubagentLimitsCardFace): SubagentCardFace {
  return {
    hooks: { ...limits.hooks },
    editLimit: limits.edit,
    resetLimit: limits.resetField,
    save: () => {
      const state = limits.hooks.subagentLimitsCard.getSnapshot()
      if (!state.available || !state.writable || !state.dirty || state.invalid || state.saving) return
      limits.save()
    },
    discard: () => {
      if (limits.hooks.subagentLimitsCard.getSnapshot().saving) return
      limits.discard()
    },
  }
}
