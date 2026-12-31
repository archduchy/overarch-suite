// What follows here from the room's changes once all of one is taken in. What of it comes first
// differs, and the layers it brings can show what a variable was before.
import type * as Y from 'yjs'

import { createCauseKeeper } from '@open-pencil/scene-graph'
import { createOutdatedValues } from '@open-pencil/scene-graph/variables'

import type { AppliedChanges } from './applied'
import { senderOf } from './cause'
import type { CollabEditor } from './editor'
import type { LayerFields } from './followed'

/** How long the components others change are left to go on changing before their instances sync. */
const QUIET_MS = 1000
const LONGEST_MS = 3000
/** How many times as long as a sync took the next one waits, as no guest is charged for them. */
const RESTS_PER_SYNC = 9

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
  const touched = new Set<string>()
  const touchedBy = createCauseKeeper()
  let touchedAt = 0
  let restedAt = 0
  let quiet: ReturnType<typeof setTimeout> | undefined

  /**
   * Syncs the instances of the components others changed. The app of whoever changes a component
   * syncs the instances it knows; those someone else made or changed at the same time are synced
   * here, by the one app that keeps the room, and reach the others through it.
   */
  function syncTouched() {
    if (editor.isReadOnly()) {
      quiet = setTimeout(syncTouched, QUIET_MS)
      return
    }
    const ids = [...touched]
    touched.clear()
    const startedAt = performance.now()
    editor.graph.runOutsideEdits(() => editor.syncPeerComponents(ids), touchedBy.take())
    const endedAt = performance.now()
    restedAt = endedAt + RESTS_PER_SYNC * (endedAt - startedAt)
  }

  function touch(ids: ReadonlySet<string>) {
    const now = performance.now()
    if (touched.size === 0) touchedAt = now
    for (const id of ids) touched.add(id)
    editor.graph.causedBy(senderOf(ydoc), () => touchedBy.add(editor.graph))
    clearTimeout(quiet)
    const wait = Math.max(Math.min(QUIET_MS, touchedAt + LONGEST_MS - now), restedAt - now, 0)
    quiet = setTimeout(syncTouched, wait)
  }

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
      if (keepsRoom && applied.touched.size > 0) touch(applied.touched)
      for (const id of applied.derived) derived.add(id)
    },
    dispose() {
      clearTimeout(quiet)
      ydoc.off('afterTransaction', run)
    }
  }
}
