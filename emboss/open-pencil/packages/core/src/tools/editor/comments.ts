import * as v from 'valibot'

import {
  deleteCommentReply,
  deleteCommentThread,
  readComments,
  writeComments
} from '@open-pencil/scene-graph/comments'

import { defineEditorTool } from './define'

export const deleteComment = defineEditorTool({
  name: 'delete_comment',
  description:
    'Delete a comment thread for everyone, or one reply in it. Undo does not bring it back, so ' +
    'ask before deleting what someone wrote; resolve_comment closes a thread and keeps it.',
  input: v.strictObject({
    id: v.pipe(v.string(), v.description('Comment thread ID from list_comments')),
    reply: v.optional(v.pipe(v.string(), v.description('Only this reply, by its ID')))
  }),
  run(editor, { id, reply }) {
    const threads = readComments(editor.graph)
    const thread = threads.find((entry) => entry.id === id && !entry.deleted)
    if (!thread) throw new Error(`No comment ${id}; list_comments gives the IDs`)
    if (
      reply !== undefined &&
      !thread.replies.some((entry) => entry.id === reply && !entry.deleted)
    )
      throw new Error(`No reply ${reply} in this thread`)
    const next =
      reply === undefined ? deleteCommentThread(thread) : deleteCommentReply(thread, reply)
    // Comments are outside the undo history, as people write them while others edit.
    writeComments(
      editor.graph,
      threads.map((entry) => (entry.id === id ? next : entry))
    )
    return { deleted: reply ?? id }
  }
})
