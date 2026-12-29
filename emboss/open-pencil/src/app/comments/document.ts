import { ref, shallowRef, watch, type Ref } from 'vue'

import { createCauseKeeper, isFollowing, type CommentThread } from '@open-pencil/scene-graph'
import {
  commentAnchor,
  commentPosition,
  commentTimestamp as now,
  editCommentThread,
  hasNewerComments,
  mergeCommentThreads,
  readComments,
  writeComments
} from '@open-pencil/scene-graph/comments'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import type { EditorStore } from '@/app/editor/active-store'

import type { MentionPerson } from './mentions/links'

/**
 * How a server keeps a document's comments, as Cloud does: whether this tab may write them,
 * which threads someone else wrote in since this account read them, and whom it may name.
 */
export type KeptComments = {
  canComment: boolean
  unread: ReadonlySet<string>
  markRead(threadId: string): void
  people(): Promise<readonly MentionPerson[]>
  /** Whether this tab may delete the thread, or one comment of it, as the server allows. */
  canDelete(threadId: string, commentId?: string): boolean
}

/** Documents whose comments a server keeps: its copy is the one to show. */
export const commentsKeptElsewhere = shallowRef<ReadonlyMap<EditorStore, KeptComments>>(new Map())

/**
 * Says a server keeps the document's comments, or no longer does. Its copy then replaces the
 * document's as it arrives, rather than being merged with what this session showed: what the
 * server refused or deleted must not come back.
 */
export function setCommentsKeptElsewhere(store: EditorStore, kept: KeptComments | null): void {
  const next = new Map(commentsKeptElsewhere.value)
  if (kept) next.set(store, kept)
  else next.delete(store)
  commentsKeptElsewhere.value = next
}

/**
 * The comments of whichever document `storeRef` holds: read from it, written to it, and kept in
 * step with collaborators and with the layers pins sit on. `onDocumentChange` runs when another
 * document's comments take their place.
 */
export function followDocumentComments(
  storeRef: Ref<EditorStore | undefined>,
  /**
   * Another document's comments show: `from` is the one left, when another tab came to the front
   * rather than the same tab's document being replaced.
   */
  onDocumentChange: (change: { from: EditorStore | null; to: EditorStore | null }) => void
) {
  const threads = ref<CommentThread[]>([])
  /** The layers that threads are pinned to. */
  let pinned: ReadonlySet<string> = new Set()
  // Where each of those was last, kept as layers change rather than as pins are drawn, so a pin
  // whose layer is deleted, even unseen, stays where the layer was. Kept by layer, not by thread,
  // as thousands can be pinned to the one that moves.
  const lastSeen = new Map<string, Vector>()
  // The spec that a pinned block of one was in, which keeps the pin when the block goes.
  const lastSpec = new Map<string, string>()
  /** Layers changed since the places of the pinned ones inside them were last noted. */
  const changedHolders = new Set<string>()
  /** Layers deleted since threads were last taken off them. */
  const deletedLayers = new Set<string>()
  const deletedBy = createCauseKeeper()
  let bound: EditorStore | null = null
  let unsubscribe: (() => void) | null = null
  let reconcileQueued = false
  /** Whether what changed them came from somebody else, whose room keeps them reply by reply. */
  let cameFromRoom = true

  function rememberLayer(id: string) {
    const layer = bound?.graph.getNode(id)
    if (!bound || !layer) return
    lastSeen.set(id, bound.graph.getAbsolutePosition(id))
    const parent = bound.graph.getNode(layer.parentId ?? '')
    if (parent?.type === 'SPEC') lastSpec.set(id, parent.id)
    else lastSpec.delete(id)
  }

  /** Notes where a pinned layer went at once, and those inside a layer when all have changed. */
  function layerChanged(id: string) {
    if (pinned.has(id)) rememberLayer(id)
    if (pinned.size === 0 || !bound?.graph.getNode(id)?.childIds.length) return
    changedHolders.add(id)
    if (changedHolders.size === 1) queueMicrotask(rememberInside)
  }

  function rememberInside() {
    const holders = new Set(changedHolders)
    changedHolders.clear()
    for (const id of pinned)
      if (bound?.graph.closest(id, (node) => holders.has(node.id))) rememberLayer(id)
  }

  function show(next: CommentThread[]) {
    threads.value = next
    pinned = new Set(next.flatMap(({ deleted, nodeId }) => (nodeId && !deleted ? [nodeId] : [])))
    for (const known of [lastSeen, lastSpec])
      for (const id of known.keys()) if (!pinned.has(id)) known.delete(id)
    for (const id of pinned) rememberLayer(id)
  }

  /**
   * The document's comments changed under this session. A collaborator's save replaces them
   * whole, so when two people comment at once one copy wins; whatever this session had that the
   * winning copy lacks is merged back in and written again.
   */
  function reconcile() {
    if (!bound) return
    const incoming = readComments(bound.graph)
    const isRoomCopy = cameFromRoom || commentsKeptElsewhere.value.has(bound)
    cameFromRoom = true
    // What the room removed stays removed.
    if (isRoomCopy || !hasNewerComments(threads.value, incoming)) {
      show(incoming)
      return
    }
    const merged = mergeCommentThreads(threads.value, incoming)
    writeComments(bound.graph, merged)
    show(merged)
  }

  function queueReconcile(graph: EditorStore['graph']) {
    if (!isFollowing(graph.cause)) cameFromRoom = false
    if (reconcileQueued) return
    reconcileQueued = true
    queueMicrotask(() => {
      reconcileQueued = false
      reconcile()
    })
  }

  /** Change the open document's comments, starting from what it holds now. */
  function mutate(change: (current: CommentThread[]) => CommentThread[]) {
    if (!bound) return
    const next = change(readComments(bound.graph))
    writeComments(bound.graph, next)
    show(next)
  }

  function update(id: string, edit: (thread: CommentThread) => CommentThread) {
    mutate((current) => editCommentThread(current, id, now(), edit))
  }

  function layerDeleted(id: string) {
    if (!bound || !pinned.has(id)) return
    deletedLayers.add(id)
    deletedBy.add(bound.graph)
    if (deletedLayers.size > 1) return
    const { graph } = bound
    queueMicrotask(() => graph.causedBy(deletedBy.take(), detachFromLayers))
  }

  /**
   * The layers these pins followed are gone: each pin stays where it was last seen, on the spec
   * when its layer was one of the spec's blocks, else on the canvas.
   */
  function detachFromLayers() {
    const gone = new Set(deletedLayers)
    deletedLayers.clear()
    if (!bound || gone.size === 0) return
    const { graph } = bound
    // As they were, since what is shown next forgets the layers no pin is on.
    const places = new Map(lastSeen)
    const specs = new Map(lastSpec)
    mutate((current) =>
      current.map((thread) => {
        if (!thread.nodeId || !gone.has(thread.nodeId)) return thread
        const place = places.get(thread.nodeId)
        const at = place
          ? { x: place.x + (thread.offsetX ?? 0), y: place.y + (thread.offsetY ?? 0) }
          : { x: thread.x, y: thread.y }
        const spec = graph.getNode(specs.get(thread.nodeId) ?? '')
        const anchor = spec
          ? commentAnchor(graph, thread.pageId, at, spec)
          : { nodeId: null, x: at.x, y: at.y }
        return { ...thread, ...anchor, updatedAt: now() }
      })
    )
  }

  function replaceDocument(from: EditorStore | null = null) {
    lastSeen.clear()
    lastSpec.clear()
    changedHolders.clear()
    deletedLayers.clear()
    onDocumentChange({ from, to: bound })
    show(bound ? readComments(bound.graph) : [])
  }

  function bind(store: EditorStore | undefined) {
    if ((store ?? null) === bound) return
    unsubscribe?.()
    unsubscribe = null
    const from = bound
    bound = store ?? null
    replaceDocument(from)
    if (!store) return
    const stops = [
      // Comments change on the document node: here, from a collaborator, or by a tool.
      store.onEditorEvent('node:updated', (id) => {
        if (id === store.graph.rootId) queueReconcile(store.graph)
        else layerChanged(id)
      }),
      store.onEditorEvent('node:reparented', layerChanged),
      // A collaboration room can bring its own document node, with its own comments.
      store.onEditorEvent('node:created', (node) => {
        if (node.parentId === null) queueMicrotask(() => show(readComments(store.graph)))
      }),
      store.onEditorEvent('node:deleted', layerDeleted),
      store.onEditorEvent('graph:replaced', () => replaceDocument())
    ]
    unsubscribe = () => {
      for (const stop of stops) stop()
    }
  }

  // Setting the active store retriggers it even when it is the same one, as panes take turns.
  watch(storeRef, bind, { immediate: true, flush: 'sync' })

  return {
    threads,
    /** The document comments are read from and written to now. */
    store: () => bound,
    mutate,
    update,
    pinPosition: (thread: CommentThread): Vector =>
      bound ? commentPosition(bound.graph, thread) : { x: thread.x, y: thread.y }
  }
}
