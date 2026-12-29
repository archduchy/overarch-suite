import { ownText } from '#collab/room/own-memory'
import * as Y from 'yjs'

/**
 * Gives what is left of the texts a change was made in memory of its own. Where Yjs parts a run of
 * characters, each part points into the whole, which would stay in memory with the last of them.
 */
export function releaseTexts({ changed }: Y.Transaction): void {
  for (const type of changed.keys()) {
    if (!(type instanceof Y.Text)) continue
    for (let item = type._start; item; item = item.right) {
      const { content } = item
      if (!item.deleted && content instanceof Y.ContentString) content.str = ownText(content.str)
    }
  }
}
