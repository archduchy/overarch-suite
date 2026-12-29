import { getNodeEditCapability, type Editor } from '@open-pencil/core'
import { stickyTopLevelRow, type LayerRow } from '@open-pencil/vue/primitives/LayerTree'

export type SweptAction = 'lock' | 'visibility'

interface ListScroll {
  scrollTop: number
  rowHeight: number
  /** The height of the list on screen. */
  height: number
}

export interface ReachedRow {
  index: number
  /** The top-level row pinned over the list, whose own place is scrolled out of view. */
  pinned: boolean
}

/** The row `y` pixels below the top of the list; past an end of the list, the last one in view. */
export function rowAt(rows: readonly LayerRow[], y: number, list: ListScroll): ReachedRow | null {
  if (rows.length === 0) return null
  const inside = Math.min(Math.max(y, 0), list.height - 1)
  const sticky = stickyTopLevelRow(rows, list.scrollTop, list.rowHeight)
  if (sticky && inside < sticky.offset + list.rowHeight)
    return { index: sticky.index, pinned: true }
  const index = Math.floor((list.scrollTop + inside) / list.rowHeight)
  return { index: Math.min(index, rows.length - 1), pinned: false }
}

let sweeps = 0

/**
 * Pulling from one layer's eye or lock over the rows beside it: every row passed takes the state
 * the first one changes to, and all of it is one undo step. Nothing changes until a second row is
 * reached, so a press let go on its own button is still its click.
 */
export function createLayerSweep(
  editor: Editor,
  action: SweptAction,
  from: ReachedRow,
  id: string
) {
  const first = editor.graph.getNode(id)
  const on = action === 'lock' ? !first?.locked : !first?.visible
  const key = `layer-sweep:${++sweeps}`
  let last = from
  let moved = false

  function change(layerId: string) {
    const node = editor.graph.getNode(layerId)
    if (!node || !getNodeEditCapability(editor.graph, layerId).editable) return
    if ((action === 'lock' ? node.locked : node.visible) === on) return
    if (action === 'lock') editor.toggleNodeLock(layerId)
    else editor.setNodeVisibility(layerId, on)
  }

  function changeAll(ids: readonly string[]) {
    editor.undo.runBatch(
      action === 'lock' ? 'Lock or unlock layers' : 'Show or hide layers',
      () => ids.forEach(change),
      key
    )
  }

  return {
    /** Whether a second row was reached, so letting go is no click. */
    moved: () => moved,
    reach(rows: readonly LayerRow[], row: ReachedRow) {
      if (row.index === last.index && row.pinned === last.pinned) return
      // A quick pull skips rows between two of its events; the pinned row is beside none of them.
      const step = Math.sign(row.index - last.index)
      const count = row.pinned || last.pinned ? 1 : Math.abs(row.index - last.index)
      const passed = Array.from({ length: count }, (_, i) => rows[row.index - step * i].node.id)
      changeAll(moved ? passed : [id, ...passed])
      moved = true
      last = row
    }
  }
}
