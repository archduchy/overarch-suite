import type { FigmaAPI } from '@open-pencil/core/figma-api'
import {
  ALL_TOOLS,
  registerComponentCatalog,
  isToolExposed,
  type ListedTool
} from '@open-pencil/core/tools'
import type { JSONObject } from '@open-pencil/std/json'

import { agentReplyRun } from '@/app/ai/reply/run'
import { isToolError, runEditorTool, type ReplyCall } from '@/app/ai/tools/runner'
import {
  agentFinished,
  agentStarted,
  readAgentSession,
  touchedNodeIds,
  withSubagent,
  type AgentSession
} from '@/app/automation/agents'
import { limitToSelection } from '@/app/automation/bridge/selection-scope'
import type { AutomationTarget } from '@/app/automation/bridge/target'
import { openEditorTool, runOpenEditorTool } from '@/app/automation/open-editor/run'
import { useLibraryService } from '@/app/libraries'
import { documentCatalog } from '@/app/libraries/catalog/document'
import { showPageForAgent } from '@/app/presence/registry'

type FigmaFactory = (
  store: AutomationTarget['store'],
  pageId?: string,
  signal?: AbortSignal
) => FigmaAPI

export function createAutomationToolHandler(makeFigma: FigmaFactory) {
  return async function handleTool(
    target: AutomationTarget,
    args: unknown,
    signal?: AbortSignal
  ): Promise<unknown> {
    const toolName = (args as { name?: string }).name
    const requestedArgs = (args as { args?: Record<string, unknown> }).args ?? {}
    if (!toolName) throw new Error('Missing "name" in args')
    // An MCP server that shares only the selection marks its calls, and they stay inside it.
    const toolArgs =
      (args as { scope?: unknown }).scope === 'selection'
        ? limitToSelection(target.store, toolName, requestedArgs)
        : requestedArgs

    // A call from an MCP session shows as that session's agent, or for a call of a coding agent's
    // subagent as the subagent's, working where the call works.
    const read = readAgentSession((args as { agent?: unknown }).agent)
    const session = read && withSubagent(read)
    const reply = session ? agentStarted(target.store, session, target.pageId) : 0
    const response = await runTool(target, toolName, toolArgs, session, signal)
    if (session) {
      // A refused call worked on none of the layers it names, so the view stays where it is.
      const refused = isToolError(response.result)
      agentFinished(target.store, session, {
        reply,
        pageId: target.pageId,
        nodeIds: refused ? [] : touchedNodeIds(target.store, toolArgs, response.result),
        edited: response.edited && !refused
      })
    }
    return { ok: true, result: response.result }
  }

  /**
   * An ACP chat's call during its reply belongs to the reply, as the built-in chat's calls do,
   * so the reply can revert it and the transcript marks it under the agent's own call id.
   */
  function replyOf(target: AutomationTarget, session: AgentSession | null): ReplyCall | null {
    if (session?.kind !== 'acp' || !session.call) return null
    const run = agentReplyRun(target.store, session.chat)
    return run ? { run, toolCallId: session.call } : null
  }

  async function runTool(
    target: AutomationTarget,
    toolName: string,
    toolArgs: Record<string, unknown>,
    session: AgentSession | null,
    signal?: AbortSignal
  ): Promise<{ result: unknown; edited: boolean }> {
    const store = target.store
    const openEditor = openEditorTool(toolName)
    if (openEditor) {
      refuseOtherKinds(openEditor, store)
      const reply = replyOf(target, session)
      const result = await runOpenEditorTool(target, toolName, toolArgs, signal, reply)
      if (openEditor.mutates) {
        store.requestRender()
        store.flashNodes(extractNodeIds(result).filter((id) => store.graph.getNode(id)))
      }
      return { result, edited: openEditor.mutates }
    }
    const def = ALL_TOOLS.find((t) => t.name === toolName && isToolExposed(t, 'mcp'))
    if (!def) throw new Error(`Unknown tool: ${toolName}`)
    refuseOtherKinds(def, store)
    const libraryService = useLibraryService()
    libraryService.bindEditor(store)
    registerComponentCatalog(store.graph, documentCatalog(libraryService, store))
    const figma = makeFigma(store, target.pageId, signal)
    const reply = replyOf(target, session)
    const result = await runEditorTool({ store, figma, def, args: toolArgs, reply, signal })
    // `switch_page` shows the page, which later calls that name none then work on; a reply's own
    // call has moved the view already.
    const { currentPageId } = figma
    const switched = def.name === 'switch_page' && !reply
    if (switched && store.state.currentPageId !== currentPageId) {
      await showPageForAgent(store, currentPageId)
    }
    if (def.mutates) {
      store.requestRender()
      store.flashNodes(extractNodeIds(result))
    }
    return { result, edited: def.mutates }
  }
}

/** A server that lists the tools of every kind can be asked for one this document has no use for. */
function refuseOtherKinds(def: ListedTool, { state }: AutomationTarget['store']): void {
  if (!def.documentKinds || def.documentKinds.includes(state.documentKind)) return
  throw new Error(
    `${def.name} works on ${def.documentKinds.join(' and ')} documents; this one is a ${state.documentKind} document`
  )
}

function extractNodeIds(result: unknown): string[] {
  if (!result || typeof result !== 'object') return []
  const obj = result as JSONObject
  if (typeof obj.deleted === 'string') return []
  const ids: string[] = []
  if (typeof obj.id === 'string') ids.push(obj.id)
  if (Array.isArray(obj.results)) {
    for (const item of obj.results) {
      if (item && typeof item === 'object' && typeof (item as JSONObject).id === 'string')
        ids.push((item as JSONObject).id as string)
    }
  }
  return ids
}
