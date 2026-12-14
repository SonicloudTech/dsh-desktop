import { clientBundle } from '../../client/tsdown.client.ts'

export default clientBundle(
  '@deepseek-ai/dsh-experimental-api-voice-mouse',
  ['lib/types/index.js'],
  { hostPhase: true },
)
