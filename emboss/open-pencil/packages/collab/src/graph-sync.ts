import { isEmptyObject, isEqual, omit, pickBy } from 'es-toolkit'
import * as Y from 'yjs'

import { OWN_EDIT, type SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { siblingOrderKeys } from '@open-pencil/scene-graph/order-keys'

import { NO_CHANGES, withParents, type AppliedChanges, type ApplyOptions } from './applied'
import { transactFor } from './cause'
import type { CollabEditor } from './editor'
import {
  createHeldBackLayers,
  loadedInstancesToSync,
  markRoomPages,
  settleFileLoad,
  type FileLoad,
  type FileLoadOutcome,
  type SettledLoad
} from './file-pages'
import { changesRules, newlyBound, noLongerBound, type LayerFields } from './followed'
import type { EditScope } from './graph-events'
import { asRoomHasIt, hasLegacyInstanceLayers, migrateRoomInstanceLayers } from './instance-layers'
import type { EditLimits } from './limits'
import {
  decodeFieldsFromYjs,
  decodeNodeFromYjs,
  DOCUMENT_NODE_FIELDS,
  encodeNodeForYjs,
  syncEncodedNodeToYMap
} from './node/codec'
import { createUnreadPictures, withRoomNames } from './node/painted'
import { PAINTED_FIELDS, writePictures, type PictureOptions } from './node/pictures'
import type { YImages } from './remote-changes'
import { fieldsByLayer, readRoomChanges, subtreesOf } from './room/changes'
import { FILE_LOAD_ORIGIN } from './saves'
import {
  claimRoot,
  markTreeFormat,
  readOrderKey,
  readPage,
  readParentEntries,
  readRoot,
  writeOrderKey,
  writePage,
  writeParentEntry,
  writeRootEntries,
  type YNodes
} from './shared-tree/fields'
import {
  applySharedTree,
  createLocalEdit,
  createSharedTree,
  isLocalEditEmpty,
  keepSharedLayers,
  mergeLocalEdit,
  pageOf,
  recordLocalLayers,
  writeLocalPlacement,
  type LocalEdit,
  type SharedTree
} from './shared-tree/sync'
import { logCollabSyncError } from './sync-errors'
import { overridesBefore, withoutUnsent } from './unsent'

const NO_FIELDS: ReadonlySet<string> = new Set()

type YjsGraphSyncOptions = PictureOptions & {
  getEditor: () => CollabEditor
  getYdoc: () => Y.Doc | null
  getYnodes: () => YNodes | null
  getYimages: () => YImages | null
  setSuppressYjsEvents: (value: boolean) => void
  /** The fields of a layer this peer changed that the room has not been sent yet. */
  unsentOf?: (nodeId: string) => ReadonlySet<string> | undefined
  /** Whether a layer was deleted here, which the room has not been told yet. */
  isDeleted?: (nodeId: string) => boolean
  /** The fields of a layer the room may hold another value for, as this app works them out. */
  followedIn?: (nodeId: string) => ReadonlySet<string> | undefined
  /** Hears that the room and this peer have the same in fields of a layer; returns those kept. */
  settle?: (nodeId: string, fields?: Iterable<string>) => boolean
  /** Takes what this peer may not send out of an edit and its layers, before it is written. */
  tidyEdit?: EditLimits['tidyEdit']
  /**
   * Called after the room's layers reach the graph, which may have removed some, such as the page
   * the editor shows.
   */
  onApplied?: () => void
}

export function createYjsGraphSync({
  getEditor,
  getYdoc,
  getYnodes,
  getYimages,
  shareImage,
  setSuppressYjsEvents,
  unsentOf,
  isDeleted,
  followedIn,
  settle,
  tidyEdit,
  bringsPicture,
  onApplied
}: YjsGraphSyncOptions) {
  let shared: SharedTree | null = null
  /** Edits made before this peer knew the room's root, which the room did not take. */
  let heldBack = createLocalEdit()
  /** The room's layers on pages this peer has not loaded from its file yet. */
  const waiting = createHeldBackLayers()
  const isPagePending = (pageId: string | undefined) =>
    pageId !== undefined && getEditor().isPagePending?.(pageId) === true

  const sendOnceRead = createUnreadPictures((graph, only) => {
    if (getEditor().graph !== graph) return
    const edit = createLocalEdit()
    for (const id of only.keys()) edit.changed.add(id)
    syncLocalEdit(edit, { cause: OWN_EDIT, only })
  })

  function sharedTreeOf(ydoc: Y.Doc): SharedTree {
    if (shared?.ydoc !== ydoc) {
      shared = createSharedTree(ydoc, () => getEditor().graph, getYnodes)
    }
    return shared
  }

  function writeNode(
    graph: SceneGraph,
    ynodes: YNodes,
    nodeId: string,
    { cause, only, except }: Partial<EditScope> = {}
  ): void {
    const node = graph.getNode(nodeId)
    if (!node) return
    let ynode = ynodes.get(nodeId)
    const isNew = !ynode
    if (!ynode) {
      ynode = new Y.Map()
      ynodes.set(nodeId, ynode)
    }
    const omitted: ReadonlySet<string> = new Set(
      nodeId === graph.rootId ? DOCUMENT_NODE_FIELDS : []
    )
    const named = isNew || !only ? undefined : (only.get(nodeId) ?? NO_FIELDS)
    const untold = isNew ? undefined : except?.(nodeId)
    const isAsked = (field: string) =>
      !omitted.has(field) && !untold?.has(field) && (!named || named.has(field))
    const { node: shown, unread } = withRoomNames(graph, asRoomHasIt(graph, node, ynode), isAsked)
    const isMeant = (field: string) => isAsked(field) && !unread.has(field)
    sendOnceRead(graph, nodeId, unread)
    syncEncodedNodeToYMap(shown, ynode, isMeant)
    // What an edit leaves out goes on differing.
    if ((isNew || !except) && unread.size === 0) settle?.(nodeId, named)
    if (PAINTED_FIELDS.some(isMeant))
      writePictures(getYimages(), graph, shown, cause, { shareImage, bringsPicture })
  }

  /** What this peer and the room have in a field of a layer, as the room would keep it. */
  function compareField(nodeId: string, field: string): { now: unknown; held: unknown } | null {
    const { graph } = getEditor()
    const node = graph.getNode(nodeId)
    const ynode = getYnodes()?.get(nodeId)
    // Outlines are kept apart, and each app has them from the text.
    if (!node || !ynode || field === 'derivedTextGlyphs') return null
    const { node: shown } = withRoomNames(graph, asRoomHasIt(graph, node, ynode))
    const now = encodeNodeForYjs(shown, undefined, (name) => name === field)
    return { now: now[field], held: ynode.get(field) }
  }

  /** Writes one local edit: changed layers' fields, deletions, and where layers now sit. */
  function syncLocalEdit(edit: LocalEdit, scope: EditScope = { cause: OWN_EDIT }) {
    const graph = getEditor().graph
    const ydoc = getYdoc()
    const ynodes = getYnodes()
    if (!ydoc || !ynodes) return
    const tree = sharedTreeOf(ydoc)
    if (tree.rootId === null) mergeLocalEdit(heldBack, edit)
    else tidyEdit?.(edit, { graph, ydoc })
    setSuppressYjsEvents(true)
    try {
      transactFor(ydoc, scope.cause, () => {
        for (const id of edit.deleted) {
          if (graph.getNode(id)) {
            // Deleted and restored within the edit, as an undo can.
            edit.changed.add(id)
            edit.placed.add(id)
            continue
          }
          ynodes.delete(id)
          tree.tree.deleteLayer(id)
        }
        keepSharedLayers(tree, graph, edit)
        for (const id of edit.changed) {
          // What follows from an edit does not bring back a layer that a peer has just deleted.
          const isGone = scope.only && !edit.placed.has(id) && !ynodes.has(id)
          if (!isGone) writeNode(graph, ynodes, id, scope)
        }
        for (const id of edit.placed) if (!ynodes.has(id)) writeNode(graph, ynodes, id)
        writeLocalPlacement(tree, graph, ynodes, ydoc.getMap('meta'), edit)
      })
    } catch (error) {
      logCollabSyncError('Failed to sync local edit', error)
    } finally {
      setSuppressYjsEvents(false)
    }
  }

  /** Puts the layers of an edit the room was never sent back as the room has them. */
  function takeBackEdit(edit: LocalEdit) {
    const { graph } = getEditor()
    const ydoc = getYdoc()
    const ynodes = getYnodes()
    if (!ydoc || !ynodes) return
    const tree = sharedTreeOf(ydoc)
    if (tree.rootId === null) return
    keepSharedLayers(tree, graph, edit)
    const held = new Set<string>()
    const added: string[] = []
    for (const id of new Set([...edit.deleted, ...edit.changed, ...edit.placed])) {
      const ynode = ynodes.get(id)
      if (!ynode) {
        added.push(id)
        continue
      }
      const isGone = !graph.getNode(id)
      applyYnodeToGraph(graph, id, ynode, tree.rootId, { wait: false, except: followedIn?.(id) })
      // The tree never heard of the edit; told of the layer anew, it puts it back in its place.
      if (isGone || edit.placed.has(id)) tree.tree.deleteLayer(id)
      held.add(id)
    }
    applySharedTree(tree, graph, ynodes, ydoc.getMap('meta'), held, [])
    for (const id of added) if (graph.getNode(id)) graph.deleteNode(id)
    onApplied?.()
  }

  /** Has these fields show what the room holds, in place of what this app worked out. */
  function showRoom(fields: LayerFields) {
    const { graph } = getEditor()
    const ydoc = getYdoc()
    const ynodes = getYnodes()
    if (!ydoc || !ynodes) return
    const roomRoot = readRoot(ydoc.getMap('meta'))
    for (const [id, noted] of fields) {
      const ynode = ynodes.get(id)
      const kept = followedIn?.(id)
      if (!ynode || !kept || !graph.getNode(id)) continue
      const only = new Set([...noted].filter((field) => kept.has(field)))
      settle?.(id, only)
      applyYnodeToGraph(graph, id, ynode, roomRoot, { wait: false, only })
    }
    getEditor().requestRender()
  }

  function syncNodeToYjs(nodeId: string) {
    const edit = createLocalEdit()
    edit.changed.add(nodeId)
    syncLocalEdit(edit)
  }

  /** Writes a layer's page, and its place to each layer in it, as no one moved them yet. */
  function writeFirstPlaces(graph: SceneGraph, ynodes: YNodes, node: SceneNode) {
    const ynode = ynodes.get(node.id)
    if (!ynode) return
    if (node.parentId === null) writeRootEntries(ynode)
    const pageId = pageOf(graph, node.id)
    if (pageId !== undefined) writePage(ynode, pageId)
    const children = node.childIds.filter((id) => graph.getNode(id)?.parentId === node.id)
    const keys = siblingOrderKeys(children.map(() => undefined))
    children.forEach((childId, index) => {
      const child = ynodes.get(childId)
      if (!child) return
      writeParentEntry(child, node.id, 0)
      writeOrderKey(child, keys[index])
    })
  }

  /**
   * Writes layers of a document that `syncAllNodesToYjs` shares later, or once all are written
   * where they sit.
   */
  function syncNodesAhead(nodes: Iterable<SceneNode>, what: 'layers' | 'places') {
    const { graph } = getEditor()
    const ydoc = getYdoc()
    const ynodes = getYnodes()
    if (!ydoc || !ynodes) return
    transactFor(ydoc, OWN_EDIT, () => {
      for (const node of nodes) {
        if (what === 'layers') writeNode(graph, ynodes, node.id)
        else writeFirstPlaces(graph, ynodes, node)
      }
    })
  }

  /**
   * Shares this peer's whole document, as Share does: every layer, its parent with counter 0, its
   * order, and its page, with its root as the room's. `finishDraft` gives the layers the room
   * already holds as they are now, and takes out the others written ahead.
   */
  function syncAllNodesToYjs(finishDraft?: () => ReadonlySet<string>) {
    const graph = getEditor().graph
    const ydoc = getYdoc()
    const ynodes = getYnodes()
    if (!ydoc || !ynodes) return
    setSuppressYjsEvents(true)
    try {
      transactFor(ydoc, OWN_EDIT, () => {
        // In here, where what it takes out of the room stays in the document.
        const ahead = finishDraft?.()
        for (const { id } of graph.getAllNodes()) if (!ahead?.has(id)) writeNode(graph, ynodes, id)
        const pages = graph.getPages(true).filter(({ id }) => !isPagePending(id))
        markRoomPages(
          ydoc,
          pages.map(({ id }) => id)
        )
        for (const node of graph.getAllNodes()) writeFirstPlaces(graph, ynodes, node)
        claimRoot(ydoc.getMap('meta'), graph.rootId)
        markTreeFormat(ydoc.getMap('meta'))
      })
      heldBack = createLocalEdit()
      recordLocalLayers(sharedTreeOf(ydoc), ynodes, ydoc.getMap('meta'), ynodes.keys())
    } catch (error) {
      logCollabSyncError('Failed to sync document', error)
    } finally {
      setSuppressYjsEvents(false)
    }
  }

  /** Applies the room's changes. */
  function applyYjsToGraph(events: Y.YEvent<Y.Map<unknown>>[]): AppliedChanges {
    const editor = getEditor()
    const ydoc = getYdoc()
    const ynodes = getYnodes()
    if (!ydoc || !ynodes) return NO_CHANGES
    const derived = new Set<string>()
    const rebound = new Map<string, ReadonlySet<string>>()
    const { changed, whole, fields, gone } = readRoomChanges(ynodes, events)

    const roomRoot = readRoot(ydoc.getMap('meta'))
    // Those are gone here, which the room is about to be told.
    for (const nodeId of changed)
      if (isDeleted?.(nodeId) && !editor.graph.getNode(nodeId)) changed.delete(nodeId)
    for (const nodeId of changed) {
      const ynode = ynodes.get(nodeId)
      if (!ynode) continue
      try {
        const named = whole.has(nodeId) ? undefined : fields.get(nodeId)
        applyLayer(nodeId, ynode, { named, events, roomRoot, derived, rebound })
      } catch (error) {
        // Whoever follows the graph failed. The others are still placed, as a save drops those not.
        logCollabSyncError('Failed to apply a shared layer', error)
      }
    }
    for (const nodeId of gone) waiting.release(nodeId)
    const touched = withParents(editor.graph, [...changed, ...gone])
    // Moves go first, so a layer moved out of a deleted parent survives the deletion.
    applySharedTree(sharedTreeOf(ydoc), editor.graph, ynodes, ydoc.getMap('meta'), changed, gone)
    for (const nodeId of gone) editor.graph.deleteNode(nodeId)
    onApplied?.()
    for (const id of subtreesOf(editor.graph, fields))
      if (!rebound.has(id)) rebound.set(id, NO_FIELDS)
    return {
      isLegacy: hasLegacyInstanceLayers(editor.graph, changed),
      derived: [...derived],
      told: fieldsByLayer(editor.graph, ynodes, { changed, whole, fields }),
      touched,
      rebound
    }
  }

  /**
   * Applies what the room changed of a layer: `named` of its fields, or all of them. It joins
   * `derived` where some of it is to be worked out here, and `rebound` where that is a binding.
   */
  function applyLayer(
    nodeId: string,
    ynode: Y.Map<unknown>,
    {
      named,
      events,
      roomRoot,
      derived,
      rebound
    }: {
      named: ReadonlySet<string> | undefined
      events: readonly Y.YEvent<Y.Map<unknown>>[]
      roomRoot: string | undefined
      derived: Set<string>
      rebound: Map<string, ReadonlySet<string>>
    }
  ): void {
    const { graph } = getEditor()
    const unsent = unsentOf?.(nodeId)
    const bindings = graph.getNode(nodeId)?.boundVariables
    const keep = unsent && { fields: unsent, overrides: overridesBefore(events, nodeId) }
    if (settle?.(nodeId, named)) derived.add(nodeId)
    applyYnodeToGraph(graph, nodeId, ynode, roomRoot, { keep, only: named })
    const node = graph.getNode(nodeId)
    if (node && !named) rebound.set(nodeId, NO_FIELDS)
    else if (node && named?.has('boundVariables'))
      rebound.set(nodeId, newlyBound(node, bindings ?? {}, named))
    const freed = named && freedBy(nodeId, named)
    if (!freed) return
    settle?.(nodeId, freed)
    applyYnodeToGraph(graph, nodeId, ynode, roomRoot, { keep, only: freed })
  }

  /** The fields of a layer that a peer's change to these has it take from the room again. */
  function freedBy(nodeId: string, named: ReadonlySet<string>): ReadonlySet<string> | null {
    const node = getEditor().graph.getNode(nodeId)
    const followed = followedIn?.(nodeId)
    if (!node || !followed || !changesRules(named)) return null
    const freed = noLongerBound(node, followed)
    return freed.size > 0 ? freed : null
  }

  /**
   * Applies a layer's own fields; `applySharedTree` places it in the tree afterwards. A new layer
   * on a page not loaded from its file yet waits for it, so the file's copy is never built beside
   * it; the room's tree still places it where concurrent moves and deletions leave it.
   */
  function applyYnodeToGraph(
    graph: SceneGraph,
    nodeId: string,
    ynode: Y.Map<unknown>,
    roomRoot: string | undefined,
    { wait = true, keep, only, except }: ApplyOptions = {}
  ): boolean {
    const node = graph.getNode(nodeId)
    const decoded = node && only ? decodeFieldsFromYjs(ynode, only) : decodeNodeFromYjs(ynode)
    // The document node's plugin data arrives entry by entry (`document/sync.ts`).
    const props: ReturnType<typeof decodeNodeFromYjs> =
      nodeId === roomRoot || nodeId === graph.rootId ? omit(decoded, DOCUMENT_NODE_FIELDS) : decoded
    if (node) {
      // Only what differs: joining a room replays every layer, and a layer that already reads the
      // same is no change, so it neither marks the document unsaved nor costs a redraw. The text
      // picture is a cache the decoder clears, so it goes along only with a real change.
      const { textPicture, ...taken } = keep ? withoutUnsent(props, keep, node) : props
      const changes = pickBy(
        taken,
        (value, key) => !except?.has(key) && !isEqual(Reflect.get(node, key), value)
      )
      if (isEmptyObject(changes)) return false
      graph.updateNode(nodeId, { ...changes, textPicture })
      return true
    }
    if (wait && isPagePending(readPage(ynode))) {
      waiting.hold(nodeId)
      const ydoc = getYdoc()
      const entries = readParentEntries(ynode)
      if (ydoc && entries) sharedTreeOf(ydoc).tree.setLayer(nodeId, entries, readOrderKey(ynode))
      return false
    }
    waiting.release(nodeId)
    const type = props.type
    if (!type) return false
    graph.createNodeWithId(nodeId, type, null, { ...props, childIds: [] })
    return true
  }

  /**
   * Settles a load from this peer's file with the room: the loaded layers the room holds take
   * its copy, those it holds otherwise give way, and the room's layers that waited for the load
   * join the graph. Returns what of the load to send to the room.
   */
  function settleLoad(load: FileLoad): SettledLoad | null {
    const graph = getEditor().graph
    const ydoc = getYdoc()
    const ynodes = getYnodes()
    if (!ydoc || !ynodes) return null
    // Before this peer follows the room's root, a load is an edit like any other.
    if (sharedTreeOf(ydoc).rootId === null) {
      return {
        fromRoom: [],
        dropped: [],
        newInstances: [],
        send: load.edit,
        sentPages: [],
        legacy: false
      }
    }
    const outcome = settleFileLoad(graph, ydoc, ynodes, load)
    /** Layers whose room copy differs from the file's, whose components instances must follow. */
    const touched = new Set<string>()
    for (const id of outcome.dropped) {
      const parentId = graph.getNode(id)?.parentId
      if (parentId) touched.add(parentId)
      if (graph.getNode(id)) graph.deleteNode(id)
    }
    const roomRoot = readRoot(ydoc.getMap('meta'))
    const changed = new Set(outcome.fromRoom)
    for (const id of outcome.fromRoom) {
      const ynode = ynodes.get(id)
      if (ynode && graph.getNode(id) && applyYnodeToGraph(graph, id, ynode, roomRoot))
        touched.add(id)
    }
    const shared = sharedTreeOf(ydoc)
    const built = new Set(outcome.fromRoom)
    const parentOf = (id: string) => shared.tree.parentOf(id)
    for (const id of waiting.takeReady(graph, ynodes, { parentOf, isPagePending, built })) {
      const ynode = ynodes.get(id)
      if (!ynode) continue
      applyYnodeToGraph(graph, id, ynode, roomRoot, { wait: false })
      // The tree placed it while it waited; placed again, it moves into the graph's parent.
      shared.tree.deleteLayer(id)
      changed.add(id)
      touched.add(id)
    }
    applySharedTree(shared, graph, ynodes, ydoc.getMap('meta'), changed, [])
    onApplied?.()
    return {
      ...outcome,
      newInstances: loadedInstancesToSync(graph, outcome.newInstances, touched),
      legacy: hasLegacyInstanceLayers(graph, changed)
    }
  }

  /**
   * Converts the room's layers a load brought in that are in the shape earlier rooms shared, as
   * a collaborator's change does, and syncs the load's new instances whose components the room
   * changed, so they show the room's components rather than the file's. What either changes is
   * an edit of this peer's like any other, and reaches the room as one.
   */
  function syncLoadedInstances(outcome: SettledLoad) {
    const graph = getEditor().graph
    if (outcome.legacy) migrateRoomInstanceLayers(graph)
    for (const id of outcome.newInstances) if (graph.getNode(id)) graph.syncInstance(id)
  }

  /**
   * Sends what of a load the room does not hold, and marks the pages it completes. Layers that
   * syncing the load's instances removed since are left out.
   */
  function sendLoad(outcome: FileLoadOutcome) {
    const ydoc = getYdoc()
    if (!ydoc) return
    const graph = getEditor().graph
    const send = createLocalEdit()
    for (const key of ['changed', 'placed', 'reordered', 'previousParents'] as const) {
      for (const id of outcome.send[key]) if (graph.getNode(id)) send[key].add(id)
    }
    const write = () => {
      syncLocalEdit(send)
      markRoomPages(ydoc, outcome.sentPages)
    }
    transactFor(ydoc, OWN_EDIT, write, FILE_LOAD_ORIGIN)
  }

  /**
   * Writes the edits made before the room's root was known, once this peer's document follows
   * that root, as a stored document's tab does: what was drawn while the room loaded joins it.
   */
  function syncHeldBackEdits() {
    const ydoc = getYdoc()
    const rootId = ydoc ? readRoot(ydoc.getMap('meta')) : undefined
    if (!ydoc || rootId === undefined || isLocalEditEmpty(heldBack)) return
    const tree = sharedTreeOf(ydoc)
    if (tree.rootId === null) tree.setRoot(rootId)
    const edit = heldBack
    heldBack = createLocalEdit()
    syncLocalEdit(edit)
  }

  /**
   * Removes the layers under the document's root that the room does not hold. A stored document
   * opened in several tabs numbers its layers afresh each time, so its copies of layers the room
   * already has would otherwise sit beside the room's own.
   */
  function dropLayersOutsideRoom() {
    const graph = getEditor().graph
    const ynodes = getYnodes()
    if (!ynodes) return
    const outside: string[] = []
    const visit = (id: string) => {
      for (const childId of graph.getNode(id)?.childIds ?? []) {
        if (ynodes.has(childId)) visit(childId)
        else outside.push(childId)
      }
    }
    visit(graph.rootId)
    for (const id of outside) graph.deleteNode(id)
    // The page the tab was on may have been the file's own; it moves to one of the room's.
    if (outside.length > 0) onApplied?.()
  }

  return {
    compareField,
    syncNodeToYjs,
    syncLocalEdit,
    takeBackEdit,
    showRoom,
    syncAllNodesToYjs,
    syncNodesAhead,
    applyYjsToGraph,
    syncHeldBackEdits,
    dropLayersOutsideRoom,
    settleLoad,
    syncLoadedInstances,
    sendLoad
  }
}
