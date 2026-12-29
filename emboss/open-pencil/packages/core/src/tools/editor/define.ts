import type * as v from 'valibot'

import type { DocumentKind } from '@open-pencil/scene-graph'

import type { Editor } from '#core/editor/create'
import {
  parseToolArgs,
  toolChangesDocument,
  type ToolCapability,
  type ToolDef,
  type ToolExecution
} from '#core/tools/schema'

/** What lists a tool, checks its arguments, and times its calls, wherever the tool then runs. */
export type ListedTool = Omit<ToolDef, 'loadFonts' | 'execute'>

type Input<P extends v.ObjectEntries> = v.StrictObjectSchema<P, undefined>

interface ToolListing<P extends v.ObjectEntries> {
  name: string
  description: string
  input: Input<P>
  capabilities?: readonly ToolCapability[]
  documentKinds?: readonly DocumentKind[]
}

/** Where a call works: the page it named, or the one its document shows. */
export interface EditorToolScope {
  pageId: string
}

/**
 * A tool that does what a person does in the editor, through the editor's own actions, so it keeps
 * their rules: locks, read-only documents, instances, and layout. It needs an open editor, which
 * scripts and files read without the app have none of, so `ALL_TOOLS` leaves it out.
 */
export interface EditorToolDef extends ListedTool {
  /** Loads what the call needs, such as fonts; what it gives is handed to `run`. */
  prepare: (editor: Editor, args: Record<string, unknown>) => Promise<unknown>
  /**
   * Makes the whole change at once, so it can be one undo step; it throws to refuse a call, and
   * what it changed by then is taken back.
   */
  run: (
    editor: Editor,
    args: Record<string, unknown>,
    scope: EditorToolScope,
    prepared: unknown
  ) => unknown
}

function listing<P extends v.ObjectEntries>(
  tool: ToolListing<P>,
  execution: ToolExecution
): ListedTool {
  return {
    name: tool.name,
    description: tool.description,
    input: tool.input,
    execution,
    exposure: {},
    inputExposure: {},
    capabilities: tool.capabilities ?? [
      toolChangesDocument({ execution }) ? 'document:write' : 'document:read'
    ],
    availability: 'default',
    documentKinds: tool.documentKinds ?? null,
    mutates: execution.mutation !== 'none'
  }
}

export function defineEditorTool<P extends v.ObjectEntries, T = undefined>(
  tool: ToolListing<P> & {
    prepare?: (editor: Editor, args: v.InferOutput<Input<P>>) => Promise<T>
    run: (
      editor: Editor,
      args: v.InferOutput<Input<P>>,
      scope: EditorToolScope,
      prepared: T
    ) => unknown
  }
): EditorToolDef {
  return {
    ...listing(tool, { kind: 'async', mutation: 'document' }),
    prepare: async (editor, args) =>
      tool.prepare?.(editor, parseToolArgs(tool.name, tool.input, args)),
    run: (editor, args, scope, prepared) =>
      // eslint-disable-next-line typescript/no-unsafe-type-assertion -- What this tool's own `prepare` gave.
      tool.run(editor, parseToolArgs(tool.name, tool.input, args), scope, prepared as T)
  }
}

/**
 * A tool the app itself carries out, such as presenting or the version history, which Core knows
 * nothing of. Only its name and arguments live here, for the MCP server to list; the app holds a
 * handler for each.
 */
export function defineAppTool<const N extends string, P extends v.ObjectEntries>(
  tool: ToolListing<P> & { name: N; execution?: ToolExecution }
): ListedTool & { name: N; input: Input<P> } {
  const execution = tool.execution ?? { kind: 'async', mutation: 'view' }
  return { ...listing(tool, execution), name: tool.name, input: tool.input }
}
