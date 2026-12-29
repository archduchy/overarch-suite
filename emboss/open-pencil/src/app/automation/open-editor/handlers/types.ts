import type * as v from 'valibot'

import type { APP_TOOLS } from '@open-pencil/core/tools'

import type { ReplyCall } from '@/app/ai/tools/runner'
import type { AutomationTarget } from '@/app/automation/bridge/target'

export type { ReplyCall }

type AppTool = (typeof APP_TOOLS)[number]
export type AppToolName = AppTool['name']
export type AppToolArgs<N extends AppToolName> = v.InferOutput<
  Extract<AppTool, { name: N }>['input']
>

/**
 * Carries out one of the tools the app runs itself; a throw answers the call with its reason.
 * `reply` is the app chat's reply the call belongs to, which what it changes joins.
 */
export type AppToolHandler<N extends AppToolName> = (
  target: AutomationTarget,
  args: AppToolArgs<N>,
  signal?: AbortSignal,
  reply?: ReplyCall | null
) => unknown

/** The argument an action cannot do without. */
export function needed<T>(value: T | undefined, name: string, action: string): T {
  if (value === undefined) throw new Error(`${action} needs ${name}`)
  return value
}
