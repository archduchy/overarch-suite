import type * as v from 'valibot'

import { APP_TOOLS, parseToolArgs } from '@open-pencil/core/tools'

import type { AutomationTarget } from '@/app/automation/bridge/target'
import { RUNS_HIDDEN } from '@/app/automation/mcp/local-app'

import { board } from './board'
import { exportFile } from './export'
import { manageLibraries } from './libraries'
import { present } from './present'
import type { AppToolArgs, AppToolHandler, AppToolName, ReplyCall } from './types'
import { versionHistory } from './versions'
import { setView } from './view'
import { NO_WINDOW } from './window'

const HANDLERS: { [N in AppToolName]: AppToolHandler<N> } = {
  present,
  set_view: setView,
  version_history: versionHistory,
  board,
  manage_libraries: manageLibraries,
  export_file: exportFile
}

/** What the person watches or answers in the window, which an editor without one cannot do. */
const FOR_THE_PERSON: Partial<Record<AppToolName, readonly string[]>> = {
  present: ['start', 'next', 'previous', 'go_to', 'restart', 'play_motion'],
  board: ['show_share_panel', 'show_join'],
  manage_libraries: ['show_publish']
}

/** Why a call cannot be carried out without a window, or null when it can. */
export function windowNeeded(
  name: AppToolName,
  action: unknown,
  hidden: boolean = RUNS_HIDDEN
): string | null {
  if (!hidden || !FOR_THE_PERSON[name]?.some((entry) => entry === action)) return null
  return NO_WINDOW
}

/** Checks a call's arguments against the tool's own, then carries it out. */
export function runAppTool(
  name: AppToolName,
  args: Record<string, unknown>,
  target: AutomationTarget,
  signal?: AbortSignal,
  reply?: ReplyCall | null
): unknown {
  const tool = APP_TOOLS.find((entry) => entry.name === name)
  if (!tool) throw new Error(`Unknown tool: ${name}`)
  const refusal = windowNeeded(name, args.action)
  if (refusal) throw new Error(refusal)
  const input: v.GenericSchema = tool.input
  // eslint-disable-next-line typescript/no-unsafe-type-assertion -- The arguments are checked against the input of the tool of this name.
  const handler = HANDLERS[name] as AppToolHandler<AppToolName>
  // eslint-disable-next-line typescript/no-unsafe-type-assertion -- See above.
  return handler(
    target,
    parseToolArgs(name, input, args) as AppToolArgs<AppToolName>,
    signal,
    reply
  )
}
