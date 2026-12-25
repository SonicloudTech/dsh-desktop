/**
 * Client-namespace projection of token-meter's browser-safe contracts and folds.
 *
 * @module @deepseek-ai/dsh-token-meter/client
 */

export type * from './projection.ts'
export { deriveTurnAccounting, deriveTurnTokenUsage } from './turn-usage.ts'
export type { TurnAccounting, TurnTokenUsage, TurnTokenUsageRoute } from './turn-usage.ts'
