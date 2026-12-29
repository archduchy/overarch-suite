import { uniq } from 'es-toolkit'

import {
  APP_TOOLS,
  EDITOR_TOOLS,
  toolFailure,
  type EditorToolDef,
  type ListedTool
} from '@open-pencil/core/tools'
import type { SceneGraph } from '@open-pencil/scene-graph'

import { recordRunBaseline } from '@/app/ai/reply/run'
import type { ReplyCall } from '@/app/ai/tools/runner'
import { touchedNodeIds } from '@/app/automation/agents'
import type { AutomationTarget } from '@/app/automation/bridge/target'
import { DOCUMENT_REPLACED } from '@/app/automation/execution/editor'
import { acquireDocumentEdit } from '@/app/automation/execution/lock'
import {
  HELD_BACK,
  heldBackOnceSent,
  isViewOnlyBoard,
  VIEW_ONLY_BOARD
} from '@/app/collab/hosting/boards'
import { isVersionHistoryOpen } from '@/app/document/versions/history'
import type { EditorStore } from '@/app/editor/active-store'

import { whenPersonIsDone } from './busy'
import { runAppTool } from './handlers'
import { changeForReply, stepLabel } from './reply'

/** Refuses an edit while nothing may change, which tools that write layers themselves pass by. */
function assertWritable(store: EditorStore): void {
  if (isViewOnlyBoard(store)) throw new Error(VIEW_ONLY_BOARD)
  if (!store.state.hostRestrictions.readOnly) return
  throw new Error(
    isVersionHistoryOpen(store)
      ? 'The version history is open, so nothing can be changed; the person has to close it first'
      : 'This document is only for looking at, so nothing can be changed'
  )
}

/**
 * Runs a tool that works through the editor's own actions as one undo step labeled as the
 * agent's, so `undo` reverts it whole, and as part of the chat reply the call belongs to, if any.
 * What it loads comes first, then it waits for its turn at the document and for the person to
 * finish a drag or a text; the change itself is made at once, so nothing of theirs lands in its
 * step. One that fails is taken back. The person's selection stays theirs, whatever layers the
 * action selects.
 */
async function runEditorAction(
  { store, pageId }: AutomationTarget,
  def: EditorToolDef,
  args: Record<string, unknown>,
  signal?: AbortSignal,
  reply?: ReplyCall | null
): Promise<unknown> {
  assertWritable(store)
  const { graph } = store
  const prepared = await def.prepare(store, args)
  let result: unknown
  const release = await acquireDocumentEdit(store, signal)
  try {
    await whenPersonIsDone(store, signal)
    if (store.graph !== graph) throw new Error(DOCUMENT_REPLACED)
    // The version history can have been opened meanwhile.
    assertWritable(store)
    const heldBack = heldBackOnceSent(store)
    const selected = [...store.state.selectedIds]
    try {
      result = await changeForReply(store, def.name, reply, () => {
        // A reply's first edit to a page keeps the whole page, which `changeBaseline` diffs.
        if (reply && !reply.run.baselines.has(pageId)) {
          recordRunBaseline(reply.run, store.snapshotPage(pageId))
        }
        return store.undo.runBatch(stepLabel(def.name, reply), () => {
          const done = def.run(store, args, { pageId }, prepared)
          // Part of it was taken back as the board's host would refuse it, so none of it stays.
          if (heldBackOnceSent(store) !== heldBack) throw new Error(HELD_BACK)
          return done
        })
      })
    } finally {
      store.select(selected.filter((id) => graph.getNode(id)))
    }
  } finally {
    release()
  }
  await loadChangedFonts(store, touchedNodeIds(store, args, result))
  return result
}

/** The text layers in a layer, or the layer itself when it is one. */
function textsIn(graph: SceneGraph, id: string): string[] {
  const node = graph.getNode(id)
  if (!node) return []
  return node.type === 'TEXT' ? [id] : node.childIds.flatMap((child) => textsIn(graph, child))
}

/**
 * Loads the fonts of the text in the layers a call changed, such as an instance's new label,
 * after its step: a font that fails to load leaves the edit standing.
 */
async function loadChangedFonts(store: EditorStore, ids: readonly string[]): Promise<void> {
  const texts = uniq(ids.flatMap((id) => textsIn(store.graph, id)))
  if (texts.length === 0) return
  try {
    await store.loadFontsForNodes(texts)
  } catch (error) {
    console.warn('[Agent fonts]', error)
  }
}

/** The tool of this name that needs an open editor, or undefined. */
export function openEditorTool(name: string): ListedTool | undefined {
  return [...EDITOR_TOOLS, ...APP_TOOLS].find((tool) => tool.name === name)
}

/**
 * Runs a tool that needs an open editor, for the chat reply `reply` when the call belongs to one;
 * a call it refuses answers with the reason.
 */
export async function runOpenEditorTool(
  target: AutomationTarget,
  name: string,
  args: Record<string, unknown>,
  signal?: AbortSignal,
  reply?: ReplyCall | null
): Promise<unknown> {
  try {
    const editorTool = EDITOR_TOOLS.find((tool) => tool.name === name)
    if (editorTool) return await runEditorAction(target, editorTool, args, signal, reply)
    const appTool = APP_TOOLS.find((tool) => tool.name === name)
    if (!appTool) throw new Error(`Unknown tool: ${name}`)
    return await runAppTool(appTool.name, args, target, signal, reply)
  } catch (error) {
    return toolFailure(error)
  }
}
