import { aiUndoLabel } from '@/app/ai/reply/run'
import { recordReplyStep, STOPPED_BEFORE_CALL, type ReplyCall } from '@/app/ai/tools/runner'
import { automationUndoLabel } from '@/app/automation/execution/editor'
import type { EditorStore } from '@/app/editor/active-store'

/** What a tool's undo step is called: the chat reply's own when the call belongs to one. */
export function stepLabel(tool: string, reply: ReplyCall | null | undefined): string {
  return reply ? aiUndoLabel(tool) : automationUndoLabel(tool)
}

/**
 * Makes a call's change once it has its turn at the document. For a call that belongs to a chat
 * reply, a stopped reply changes nothing more, stopping waits for a change under way, and the
 * step joins the reply, so the reply can be reverted with it.
 */
export async function changeForReply<T>(
  store: EditorStore,
  tool: string,
  reply: ReplyCall | null | undefined,
  change: () => T | Promise<T>
): Promise<T> {
  if (!reply) return change()
  if (!reply.run.active) throw new Error(STOPPED_BEFORE_CALL)
  reply.run.beginTool()
  try {
    const before = store.undo.peekUndo()
    const result = await change()
    const step = store.undo.peekUndo()
    if (step && step.id !== before?.id) {
      // One call is one step; what it changed last is what the document shows.
      const last = step.changes.findLast((entry) => entry.kind === 'document')
      recordReplyStep(store, reply, tool, last?.change ?? null, before)
    }
    return result
  } finally {
    reply.run.endTool()
  }
}
