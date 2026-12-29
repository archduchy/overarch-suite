// What follows here from the room's changes once all of one is taken in. What of it comes first
// differs, and the layers it brings can show what a variable was before.
import type * as Y from 'yjs'

import { createOutdatedValues } from '@open-pencil/scene-graph/variables'

import type { AppliedChanges } from './applied'
import { senderOf } from './cause'
import type { CollabEditor } from './editor'
import type { LayerFields } from './followed'

interface AfterChangesOptions {
  editor: CollabEditor
  ydoc: Y.Doc
  /**
   * Whether this app keeps the room for the others, and so works out what the room should hold.
   * The others only show at once what they know of, and then what the room holds.
   */
  keepsRoom: boolean
}

export type AfterChanges = ReturnType<typeof bindAfterChanges>

export function bindAfterChanges({ editor, ydoc, keepsRoom }: AfterChangesOptions) {
  const outdated = createOutdatedValues()
  const variables = new Set<string>()
  let told: LayerFields = new Map()
  let rebound: LayerFields = new Map()
  let derived = new Set<string>()

  function run() {
    const [changed, keep, layers, places] = [[...variables], told, rebound, [...derived]]
    variables.clear()
    told = new Map()
    rebound = new Map()
    derived = new Set()
    if (changed.length + layers.size + places.length === 0) return
    const { graph } = editor
    graph.runOutsideEdits(() => {
      // A value that came with the variable's is what the layer has with it, by hand as it may be.
      if (changed.length > 0) editor.refreshVariables({ variables: changed, keep })
      if (!keepsRoom) return
      const bindings = outdated.among(graph, layers)
      if (bindings.size > 0) editor.refreshVariables({ bindings })
      // Where a peer had a layer can be older than what it is laid out beside here.
      if (places.length > 0) editor.layOutPeerChanges(places)
    }, senderOf(ydoc))
  }

  ydoc.on('afterTransaction', run)
  return {
    /** Has the layers that show these variables worked out again. */
    changeVariables(ids: Iterable<string>) {
      for (const id of ids) variables.add(id)
    },
    /** Hears what a variable was before a change. */
    remember: keepsRoom ? outdated.remember : () => undefined,
    changeLayers(applied: AppliedChanges) {
      told = applied.told
      rebound = applied.rebound
      for (const id of applied.derived) derived.add(id)
    },
    dispose: () => ydoc.off('afterTransaction', run)
  }
}
