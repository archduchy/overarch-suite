import { isPlainObject } from 'es-toolkit/predicate'
import * as Y from 'yjs'

/** Everyone who signed a comment or an answer in the document, as the guests' IDs. */
export function commentAuthors(ydoc: Y.Doc): string[] {
  const authors = new Set<unknown>()
  for (const thread of ydoc.getMap('commentThreads').values()) {
    if (!(thread instanceof Y.Map)) continue
    authors.add(thread.get('author'))
    const replies: unknown = thread.get('replies')
    if (!(replies instanceof Y.Map)) continue
    for (const reply of replies.values()) if (isPlainObject(reply)) authors.add(reply.author)
  }
  return Array.from(authors).filter((author) => typeof author === 'string')
}
