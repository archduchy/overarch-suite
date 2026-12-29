// This peer's edits on their way from the graph to the room.
import type * as Y from 'yjs'

import {
  isFollowing,
  OWN_EDIT,
  type SceneGraph,
  type SceneNode,
  type WriteCause
} from '@open-pencil/scene-graph'
import { fieldsGivenBy, variablesResolvingThrough } from '@open-pencil/scene-graph/variables'

import type { CollabEditor } from './editor'
import { createFileLoad, isFileLoadEmpty, type FileLoad } from './file-pages'
import {
  changesRules,
  createFieldRecord,
  layersWithin,
  noLongerBound,
  type LayerFields
} from './followed'
import { BYTES_PER_LAYER, createPace, type Pace } from './pace'
import type { YNodes } from './shared-tree/fields'
import { createLocalEdit, isLocalEditEmpty, type LocalEdit } from './shared-tree/sync'

/** What of an edit's layers the room is told. */
export interface EditScope {
  /** Why they changed. */
  readonly cause: WriteCause
  /** Of layers the room holds, the only fields to write; all that differ if it names none. */
  readonly only?: LayerFields
  /** Fields the room is not told of. */
  readonly except?: (layerId: string) => ReadonlySet<string> | undefined
}

/** An edit nobody made by hand, for as long as it takes to send it. */
interface Reaction {
  readonly cause: WriteCause
  readonly edit: LocalEdit
  /** The fields that changed in each layer of it. */
  readonly fields: Map<string, Set<string>>
}

type GraphBindingOptions = {
  editor: CollabEditor
  getYdoc: () => Y.Doc | null
  getYnodes: () => YNodes | null
  getSuppressGraphSync: () => boolean
  syncLocalEdit: (edit: LocalEdit, scope?: EditScope) => void
  /** What the room holds in a field of a layer. */
  heldIn?: (layerId: string, field: string) => unknown
  /**
   * Whether somebody else's app keeps the room for everyone. What follows from a variable that the
   * person here changes comes from there then, as only what is given by hand is sent from here.
   */
  leavesToKeeper?: boolean
  /** Hears of fields that this app shows as it worked them out, where the room may hold others. */
  onFollowed?: (layerId: string, fields: Iterable<string>, cause: WriteCause) => void
  /**
   * Settles what a load from the editor's file added with the room, once the load ends. Without
   * it, a load reaches the room as any edit does.
   */
  syncFileLoad?: (load: FileLoad) => void
  /** For edits that only go on with changing layers. */
  pace?: Pace
}

/**
 * Changes that place layers, and text that merges by the character, reach the room at once. So does
 * the text of a layer, which is typed a few times a second, unless it is a long one.
 */
const AT_ONCE = ['childIds', 'parentId', 'pluginData'] as const
const LONG_TEXT = 10_000
const mayWait = (changes: Partial<SceneNode>) =>
  AT_ONCE.every((field) => !(field in changes)) &&
  (changes.text === undefined || changes.text.length > LONG_TEXT)

/** How long values that every app works out alike wait to be sent, while more of them come. */
const WORKED_OUT_PAUSE_MS = 1000

const reactionKey = (cause: WriteCause) =>
  cause === OWN_EDIT ? '' : JSON.stringify([...cause].toSorted())

/**
 * Collects the graph events of one edit and syncs them once, after the edit, in one Yjs
 * transaction, so a move writes its parent entry and order key against the final layer order. Of an
 * edit that goes on, such as a drag, it sends some of the steps.
 *
 * Only what the person here does is sent like that. What follows from somebody else's edit is that
 * person's app's to send, or that of whoever keeps the room. What each app works out alike from a
 * variable goes once, as the edit ends, from whoever keeps the room, or from here if nobody does.
 * Layers this app draws for all, as a spec's are, go at once, for whoever is behind them.
 */
export function bindCollabGraphEvents({
  editor,
  getYdoc,
  getYnodes,
  getSuppressGraphSync,
  syncLocalEdit,
  heldIn,
  leavesToKeeper = false,
  onFollowed,
  syncFileLoad,
  pace = createPace()
}: GraphBindingOptions) {
  let edit = createLocalEdit()
  /** The fields that changed in each layer of it. */
  let unsent = new Map<string, Set<string>>()
  const reactions = new Map<string, Reaction>()
  /** Fields the room may hold another value for than this peer shows. */
  const followed = createFieldRecord()
  /** The same for those that the person here is behind, which are still to be sent. */
  const workedOut = createFieldRecord()
  /** Layers that ever had either. What a peer sends of them can cross what they come from. */
  const derived = new Set<string>()
  let workedOutTimer: ReturnType<typeof setTimeout> | undefined
  let workedOutSentAt = -Infinity
  let load = createFileLoad()
  /** Page loads in progress; one may arrive in several batches, settled once it ends. */
  let loading = 0
  let bound = true
  let isQueued = false
  /** What the steps of the last edit undo as, if it goes on. */
  let run: string | undefined
  let timer: ReturnType<typeof setTimeout> | undefined

  function record(
    update: (pending: LocalEdit) => void,
    { createdId, canWait = false }: { createdId?: string; canWait?: boolean } = {}
  ) {
    if (getSuppressGraphSync() || !getYdoc() || !getYnodes()) return
    // Layers loaded from the file are settled with the room even on a read-only document, whose
    // room may hold them already.
    if (editor.graph.isApplyingImportedState) {
      if (isFileLoadEmpty(load) && loading === 0) queueMicrotask(flushLoad)
      update(load.edit)
      if (createdId !== undefined) load.created.add(createdId)
      return
    }
    // A read-only document makes no edits of its own; what changes it is the room's.
    if (editor.isReadOnly()) return
    const { cause } = editor.graph
    if (cause !== OWN_EDIT) {
      update(reactionTo(cause).edit)
      flushSoon()
      return
    }
    update(edit)
    const pause = canWait && !isQueued ? pace.pause() : 0
    if (pause > 0) timer ??= setTimeout(flushStep, pause)
    else flushSoon()
  }

  function reactionTo(cause: WriteCause): Reaction {
    const key = reactionKey(cause)
    const found = reactions.get(key) ?? { cause, edit: createLocalEdit(), fields: new Map() }
    reactions.set(key, found)
    return found
  }

  /** Whether the room is not told of a change to a layer's fields, or not yet. */
  function keepsBack(graph: SceneGraph, id: string, changes: Partial<SceneNode>): boolean {
    if (getSuppressGraphSync() || graph.isApplyingImportedState || graph.isDrawingForAll)
      return false
    const fields = Object.keys(changes)
    const { cause } = graph
    if (isFollowing(cause)) {
      follow(id, fields, cause)
      return true
    }
    // Showing a page lays it out here as it does for everyone else who shows it.
    if (graph.isApplyingDerivedLayout) {
      followed.add(id, fields)
      return true
    }
    if (!graph.isWorkingOut) return false
    if (leavesToKeeper || editor.isReadOnly()) {
      follow(id, fields, cause)
      return true
    }
    derived.add(id)
    sendLater(id, fields)
    return true
  }

  /** Takes what this app gave these fields by itself, which the room is not told of from here. */
  function follow(id: string, fields: readonly string[], cause: WriteCause) {
    derived.add(id)
    // What the person here is behind too waits to go, and shows by then what came last.
    const waiting = workedOut.of(id)
    const kept = waiting ? fields.filter((field) => !waiting.has(field)) : fields
    if (kept.length === 0) return
    followed.add(id, kept)
    onFollowed?.(id, kept, cause)
  }

  function sendLater(id: string, fields: readonly string[]) {
    followed.drop(id, fields)
    workedOut.add(id, fields)
    clearTimeout(workedOutTimer)
    workedOutTimer = setTimeout(flush, WORKED_OUT_PAUSE_MS)
  }

  /**
   * Has the room told what was worked out in these layers and those in them, once an edit here may
   * have ended what it was worked out from.
   */
  function release(roots: Iterable<string>) {
    for (const id of layersWithin(editor.graph, roots, followed)) {
      followed.drop(id)
      edit.changed.add(id)
    }
  }

  function changeOwn(id: string, fields: readonly string[]) {
    if (editor.graph.cause !== OWN_EDIT) return
    followed.drop(id, fields)
    workedOut.drop(id, fields)
    if (!changesRules(fields)) return
    if (leavesToKeeper) releaseUnbound(id)
    else release([id])
  }

  /** The same for what a layer has from no variable any more: whoever keeps the room does the rest. */
  function releaseUnbound(id: string) {
    const node = editor.graph.getNode(id)
    const fields = followed.of(id)
    if (!node || !fields) return
    if (followed.drop(id, noLongerBound(node, fields)).length > 0) edit.changed.add(id)
  }

  function placeOwn(id: string) {
    if (editor.graph.cause === OWN_EDIT && !leavesToKeeper) release([id])
  }

  /** Sends what the person here has every app work out, once their edit is done. */
  function takeWorkedOut(): Reaction | null {
    clearTimeout(workedOutTimer)
    workedOutTimer = undefined
    if (workedOut.all.size === 0) return null
    workedOutSentAt = performance.now()
    const taken: Reaction = { cause: OWN_EDIT, edit: createLocalEdit(), fields: new Map() }
    for (const [id, fields] of workedOut.take()) {
      if (!editor.graph.getNode(id)) continue
      taken.edit.changed.add(id)
      taken.fields.set(id, new Set(fields))
    }
    return taken
  }

  /** Sends what there is once whatever makes the edit is done with it. */
  function flushSoon() {
    if (isQueued || (isLocalEditEmpty(edit) && reactions.size === 0)) return
    isQueued = true
    queueMicrotask(flushStep)
  }

  /** Those the person here changed since the last edit was sent. */
  const changedVariables = new Set<string>()

  const isOpen = () => bound && getYdoc() !== null && getYnodes() !== null

  function sendReactions() {
    const pending = [...reactions.values()]
    reactions.clear()
    if (!isOpen()) return
    for (const { cause, edit, fields } of pending) syncLocalEdit(edit, { cause, only: fields })
  }

  /** Sends what has not been sent yet. */
  function flush() {
    sendReactions()
    sendEdit()
    const last = takeWorkedOut()
    if (last && isOpen()) syncLocalEdit(last.edit, { cause: OWN_EDIT, only: last.fields })
  }

  /**
   * Leaves the values of these variables to whoever keeps the room, where the edit gives them to
   * layers itself, as an undo does. They would pass for some given by hand there.
   */
  function leaveValuesOf(variables: Iterable<string>, fieldsOf: typeof unsent) {
    const { graph } = editor
    const changed = variablesResolvingThrough(graph, variables)
    for (const [id, fields] of fieldsOf) {
      const node = graph.getNode(id)
      if (!node || fields.has('boundVariables')) continue
      const given = fieldsGivenBy(graph, node, changed, (list) => heldIn?.(id, list))
      const left = [...given].filter((field) => fields.has(field))
      if (left.length > 0) follow(id, left, OWN_EDIT)
    }
  }

  /** Sends what the person here changed by hand. */
  function sendEdit() {
    isQueued = false
    clearTimeout(timer)
    timer = undefined
    const ydoc = getYdoc()
    if (isLocalEditEmpty(edit)) return
    const pending = edit
    if (leavesToKeeper && changedVariables.size > 0) leaveValuesOf(changedVariables, unsent)
    changedVariables.clear()
    edit = createLocalEdit()
    unsent = new Map()
    if (!ydoc || !isOpen()) return
    let sent = 0
    const count = (update: Uint8Array) => (sent += update.byteLength)
    ydoc.on('updateV2', count)
    try {
      syncLocalEdit(pending, { cause: OWN_EDIT, except: untoldOf })
    } finally {
      ydoc.off('updateV2', count)
    }
    pace.spend(sent + pending.changed.size * BYTES_PER_LAYER, sent)
  }

  /** The fields of a layer the room is not told of as something else in it changes. */
  function untoldOf(id: string): ReadonlySet<string> | undefined {
    const [kept, waiting] = [followed.of(id), workedOut.of(id)]
    return kept && waiting ? new Set([...kept, ...waiting]) : (kept ?? waiting)
  }

  /** Sends what came in the course of one edit, whose worked out values wait for its end. */
  function flushStep() {
    sendReactions()
    sendEdit()
  }

  /**
   * Sends all there is as an edit ends. Of edits in quick succession, as a tool makes, the values
   * worked out wait for the last: each time they go, they can cross one given by hand elsewhere,
   * and of two that cross the room keeps either.
   */
  function finishEdit() {
    const goesOn = performance.now() - workedOutSentAt < WORKED_OUT_PAUSE_MS
    if (workedOut.all.size === 0 || goesOn) flushSoon()
    else if (!isQueued) queueMicrotask(flush)
  }

  function flushLoad() {
    if (loading > 0) return
    // The load is settled with what the room holds, which is to include this peer's own edits.
    flush()
    const pending = load
    load = createFileLoad()
    if (!bound || !getYdoc() || !getYnodes() || isFileLoadEmpty(pending)) return
    if (syncFileLoad) syncFileLoad(pending)
    else if (!editor.isReadOnly()) syncLocalEdit(pending.edit)
  }

  const unbinds = [
    editor.onEditorEvent('node:updated', (id, changes) => {
      const changed = Object.keys(changes)
      if (keepsBack(editor.graph, id, changes)) return
      record(
        (pending) => {
          // A direct parentId write, as a checkpoint restore makes, syncs as a move when it
          // differs from the shared tree; a childIds write re-keys the children out of order.
          pending.changed.add(id)
          if ('childIds' in changes) pending.reordered.add(id)
          if (pending === load.edit) return
          const byLayer = pending === edit ? unsent : reactionTo(editor.graph.cause).fields
          const fields = byLayer.get(id) ?? new Set()
          for (const field of changed) fields.add(field)
          byLayer.set(id, fields)
          if (pending === edit) changeOwn(id, changed)
        },
        { canWait: mayWait(changes) }
      )
    }),
    editor.onEditorEvent('node:created', (node) =>
      record(
        (pending) => {
          pending.changed.add(node.id)
          pending.placed.add(node.id)
        },
        { createdId: node.id }
      )
    ),
    editor.onEditorEvent('node:reparented', (nodeId, oldParentId) =>
      record((pending) => {
        pending.changed.add(nodeId)
        pending.placed.add(nodeId)
        placeOwn(nodeId)
        if (oldParentId) pending.previousParents.add(oldParentId)
      })
    ),
    editor.onEditorEvent('node:reordered', (nodeId, _parentId, _index, previousParentId) =>
      record((pending) => {
        pending.placed.add(nodeId)
        if (previousParentId) placeOwn(nodeId)
        if (previousParentId) pending.previousParents.add(previousParentId)
      })
    ),
    editor.onEditorEvent('node:deleted', (id) => {
      derived.delete(id)
      followed.drop(id)
      workedOut.drop(id)
      record((pending) => {
        pending.deleted.add(id)
        // An instance keeps what it shows once its component is gone.
        if (pending === edit && followed.all.size > 0)
          release(editor.graph.getInstances(id).map((instance) => instance.id))
      })
    }),
    // The end of an edit goes at once, where the steps on the way wait for each other.
    editor.onEditorEvent('history:changed', (change, step) => {
      // The steps of one drag in a color picker each end an edit, but share what they undo as.
      if (change === 'join') return
      const key = change === 'record' ? step?.coalesceKey : undefined
      const goesOn = key !== undefined && key === run
      run = key
      if (goesOn) flushSoon()
      else finishEdit()
    }),
    editor.onEditorEvent('edit:discarded', finishEdit),
    editor.onEditorEvent('edit:unrecorded', finishEdit),
    editor.onEditorEvent('page:loading', () => {
      loading++
    }),
    editor.onEditorEvent('page:loaded', (pageId) => {
      loading = Math.max(0, loading - 1)
      // A load that was cancelled or rolled back leaves the page in the file, and the room must
      // not take it for one whose layers it holds.
      if (editor.isPagePending?.(pageId) !== true) load.pages.add(pageId)
      if (loading === 0) queueMicrotask(flushLoad)
    })
  ]
  return {
    flush,
    /** Hears which variables an edit here changed, before the layers of that edit are sent. */
    changeVariables(ids: Iterable<string>) {
      for (const id of ids) changedVariables.add(id)
    },
    /** Forgets what has not been sent yet, which it returns, or null when all was. */
    drop(): LocalEdit | null {
      clearTimeout(workedOutTimer)
      for (const [id, fields] of workedOut.take()) {
        followed.add(id, fields)
        onFollowed?.(id, fields, OWN_EDIT)
      }
      reactions.clear()
      if (isLocalEditEmpty(edit)) return null
      clearTimeout(timer)
      timer = undefined
      const dropped = edit
      edit = createLocalEdit()
      unsent = new Map()
      return dropped
    },
    /**
     * The fields of a layer given by hand here that wait to be sent; what goes at once does not
     * wait. What this app worked out gives way to anything a peer sends.
     */
    unsentOf: (id: string): ReadonlySet<string> | undefined =>
      isQueued ? undefined : unsent.get(id),
    /** Whether a layer was deleted here, which the room has not been told yet. */
    isDeleted: (id: string): boolean =>
      edit.deleted.has(id) || [...reactions.values()].some((one) => one.edit.deleted.has(id)),
    /** The fields of a layer the room may hold another value for. */
    followedIn: untoldOf,
    /**
     * Hears that the room and this peer have the same in these fields of a layer, or in all, and
     * tells whether this app works values of that layer out.
     */
    settle(id: string, fields?: Iterable<string>): boolean {
      const settled = fields && [...fields]
      followed.drop(id, settled)
      workedOut.drop(id, settled)
      return derived.has(id)
    },
    unbind() {
      // An edit made just before leaving still reaches the room.
      flush()
      // A page still loading is the file's to finish: the part that arrived would tell the room
      // its layers end there.
      if (loading === 0 && !isFileLoadEmpty(load)) flushLoad()
      loading = 0
      bound = false
      clearTimeout(workedOutTimer)
      for (const unbind of unbinds) unbind()
    }
  }
}
