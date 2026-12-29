import { partition } from 'es-toolkit'

import type { BoardPerson } from '@open-pencil/collab/hosting'
import { messageStores } from '@open-pencil/vue/i18n'

import type { HostedBoard } from '@/app/collab/hosting/host'
import { closeVersionHistory } from '@/app/document/versions/history'
import { toast, type ToastAction } from '@/app/shell/ui'

/** From this part of what one person may add on, the host is offered to take it all back. */
const NOTICEABLE_SHARE = 0.01

type Board = Pick<HostedBoard, 'store' | 'host'>

/**
 * Deletes the layers and pages someone added to a board as one undo step, also after they left;
 * false when there are none. Locking a layer does not keep it, as whoever added it could do that.
 */
export function removeTheirLayers({ store, host }: Board, personId: string): boolean {
  // An open history holds the document read-only and puts back what it found.
  closeVersionHistory(store)
  const nodes = host.layersAddedBy(personId).flatMap((id) => store.graph.getNode(id) ?? [])
  if (nodes.length === 0) return false
  const [pages, layers] = partition(nodes, ({ type }) => type === 'CANVAS')
  const label = messageStores['collaboration/hosting'].get().removeTheirLayers
  store.undo.runBatch(label, () => {
    for (const { id, locked } of layers)
      if (locked) store.updateNodeWithUndo(id, { locked: false }, label)
    store.deleteNodes(layers.map(({ id }) => id))
    for (const { id } of pages)
      store.recordEdit({ label, selection: 'keep' }, () => store.deletePage(id))
  })
  store.requestRender()
  return true
}

/** The offer to take back what someone added, where that is worth asking. */
export function removalOffer(board: Board, person: BoardPerson): ToastAction | undefined {
  if (person.share < NOTICEABLE_SHARE) return undefined
  if (board.host.layersAddedBy(person.id).length === 0) return undefined
  const { name } = person
  return {
    label: messageStores['collaboration/hosting'].get().removeTheirLayers,
    run(id) {
      toast.remove(id)
      const isDone = removeTheirLayers(board, person.id)
      const messages = messageStores['collaboration/hosting'].get()
      toast.info(messages[isDone ? 'theirLayersRemoved' : 'nothingOfTheirs']({ name }))
    }
  }
}
