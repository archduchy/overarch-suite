import { compact } from 'es-toolkit/array'

import type { Easing } from '../types'

/**
 * A duration in seconds and an easing, each its own value or, while the variable exists, a TIMING
 * or EASING variable's, as Figma keeps a transition's duration and easing beside the variables
 * they follow.
 */
export interface Motion {
  duration: number
  easing: Easing
  durationVariableId?: string
  easingVariableId?: string
}

/** The variables a motion follows. */
export function motionVariableIds(motion: Motion): string[] {
  return compact([motion.durationVariableId, motion.easingVariableId])
}

/**
 * The motion following other variables, as a copy into another document or a file's own IDs name
 * them; a variable `map` gives nothing for is let go, keeping the value.
 */
export function mapMotionVariables<T extends Motion>(
  motion: T,
  map: (variableId: string) => string | undefined
): T {
  const { durationVariableId, easingVariableId, ...values } = motion
  const mapped = structuredClone(values) as T
  const duration = durationVariableId === undefined ? undefined : map(durationVariableId)
  const easing = easingVariableId === undefined ? undefined : map(easingVariableId)
  if (duration !== undefined) mapped.durationVariableId = duration
  if (easing !== undefined) mapped.easingVariableId = easing
  return mapped
}
