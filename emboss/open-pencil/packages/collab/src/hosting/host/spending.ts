import type { BoardRole } from '../types'
import { createAllowance, HOST_LIMITS, type Allowance } from '../wire/limits'

/** What the host still takes from one guest. */
export type Spending = Record<'syncs' | 'refusals' | 'tooLarge', Allowance> & {
  work: Record<BoardRole, Allowance>
}

export const createSpending = (): Spending => ({
  syncs: createAllowance(HOST_LIMITS.burstSyncs, HOST_LIMITS.syncsPerSecond),
  refusals: createAllowance(HOST_LIMITS.burstRefusals, HOST_LIMITS.refusalsPerSecond),
  tooLarge: createAllowance(HOST_LIMITS.burstTooLarge, HOST_LIMITS.tooLargePerSecond),
  work: {
    edit: createAllowance(HOST_LIMITS.burstWorkMs.edit, HOST_LIMITS.workMsPerSecond.edit),
    view: createAllowance(HOST_LIMITS.burstWorkMs.view, HOST_LIMITS.workMsPerSecond.view)
  }
})
