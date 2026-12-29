import * as awarenessProtocol from 'y-protocols/awareness'
import * as Y from 'yjs'

import {
  drawAgain,
  drawingAllowance,
  limitFollowedDrawing,
  OWN_EDIT
} from '@open-pencil/scene-graph'
import { isAbortError } from '@open-pencil/std/errors'

import { bindAfterChanges, type AfterChanges } from '../after-changes'
import { NO_CHANGES } from '../applied'
import { transactFor } from '../cause'
import { bindDocumentSync, roomDocumentData } from '../document/sync'
import type { CollabEditor } from '../editor'
import { bindCollabGraphEvents } from '../graph-events'
import { createYjsGraphSync } from '../graph-sync'
import type { EditLimits } from '../limits'
import type { YRecords } from '../records'
import { registerYjsObservers } from '../remote-changes'
import { trackRoomSaves, type RoomSaves } from '../saves'
import { createFollower, createSettler } from '../settling'
import {
  readRoomName,
  readRoot,
  TREE_FORMAT,
  writeRoomName,
  type YNodes
} from '../shared-tree/fields'
import { bindVariableSync } from '../variables'
import { connectCollabRoom, type CollabRoomConnection } from './connection'
import type { RoomDraft } from './draft'
import { bindRoomImages, type RoomImageStore } from './images'
import type { JoinCollabRoom } from './transport'

/**
 * What a room needs of the editor that shows its document, beyond what keeps the graph in step:
 * the page it shows, the document's name, and a way to take the room's changes as no edit.
 */
export interface RoomEditor extends CollabEditor {
  /** Applies changes the document already has elsewhere, such as the room's, as no edit. */
  adoptChanges(apply: () => void): void
  /** The page the editor shows now. */
  readonly currentPageId: string
  switchPage(pageId: string): Promise<void>
  /** The document's name, which sharing gives the room. */
  readonly documentName: string
  /** Shows the room's name as the document's. */
  setDocumentName(name: string): void
  /** Calls back with each name the person gives the document; returns the unsubscribe. */
  onDocumentRenamed(handler: (name: string) => void): () => void
}

/** This device's saved copy of a room, so it opens before anyone else is online. */
export interface RoomSavedCopy {
  whenSynced: Promise<unknown>
  destroy(): unknown
}

export interface CollabRoomOptions {
  roomId: string
  editor: RoomEditor
  joinRoom: JoinCollabRoom
  /** This device's saved copy of the room; without one, the room has only what peers send. */
  openSavedCopy?: (roomId: string, ydoc: Y.Doc) => RoomSavedCopy
  /**
   * The editor already shows the room's document, as a stored document opened before its room
   * was: it counts as having the document until the room says it holds another, and what it
   * takes from the room is no edit of its own, since the room says what is unsaved.
   */
  holdsDocument?: boolean
  /** Where the room keeps its images instead of in its document, as a Cloud room does. */
  images?: { store: RoomImageStore; owner: object }
  /** Whether the document's server keeps its comments, as Cloud does, so the room leaves them out. */
  commentsOnServer?: boolean
  /** What this peer may not put into the room, as a guest on someone's board. */
  limits?: EditLimits
  /** The room's document made ahead from the editor's (`draftRoom`), which `shareDocument` completes. */
  draft?: RoomDraft
  /**
   * Whether this peer is present to the others. Off, it publishes no presence at all, as a
   * document shown inside another site's page watches the room without joining the people in it.
   */
  presence?: boolean
  /** Where failures the room recovers from are reported; the console by default. */
  report?: (message: string, error: unknown) => void
}

/**
 * One room's document kept in step with an editor: its layers, variables, document data, and
 * images, over a transport, with this peer's presence. Who the peer is and what else it shares
 * in presence are the host's, through `awareness`.
 */
export interface CollabRoom {
  readonly roomId: string
  readonly ydoc: Y.Doc
  readonly awareness: awarenessProtocol.Awareness
  readonly connection: CollabRoomConnection
  /** What of the room's document its stored revisions hold. */
  readonly saves: RoomSaves
  /** Whether the room's document has reached the editor, from a peer or the saved copy. */
  hasDocument(): boolean
  /** Whether this device's saved copy of the room has loaded; true at once without one. */
  savedCopyLoaded(): boolean
  /** Follow `hasDocument` and `savedCopyLoaded` changing; returns the unsubscribe. */
  onChange(handler: () => void): () => void
  /** Follow everyone's presence changing, peers leaving included; returns the unsubscribe. */
  onPresenceChange(handler: () => void): () => void
  /** Writes the editor's whole document into the room and makes its root the room's. */
  shareDocument(): void
  /** Whether the room holds a document yet, from any peer. */
  roomHasDocument(): boolean
  /** Sends an edit that is held for a moment, as drags are, such as before the page goes. */
  sendUnsent: () => void
  /**
   * Undoes an edit that is still held, for a peer that may no longer make any: its layers are as
   * the room has them again. False when nothing was held.
   */
  takeBackUnsent: () => boolean
  /** Leaves the room and releases its connection, presence, and saved-copy handle. */
  dispose(): void
}

/** What an app may draw by itself for changes others make, in a room without a host. */
const FOLLOWED_DRAWING_BYTES = 256 * 1024 * 1024

const NO_SAVED_COPY: RoomSavedCopy = { whenSynced: Promise.resolve(), destroy: () => undefined }

/**
 * Moves the editor to one of the room's pages when the page it shows is gone, as after a peer
 * deleted it or the editor dropped its file's own pages for the room's.
 */
export function followRoomPages(
  editor: Pick<RoomEditor, 'graph' | 'currentPageId' | 'switchPage'>,
  report: (message: string, error: unknown) => void
): () => void {
  let pending: string | undefined
  return () => {
    const pages = editor.graph.getPages()
    if (pages.length === 0 || pages.some((page) => page.id === editor.currentPageId)) return
    const pageId = pages[0].id
    if (pending === pageId) return
    pending = pageId
    void editor
      .switchPage(pageId)
      .catch((error: unknown) => {
        if (isAbortError(error)) return
        report('Failed to switch to a synced page', error)
      })
      .finally(() => {
        if (pending === pageId) pending = undefined
      })
  }
}

export function openCollabRoom({
  roomId,
  editor,
  joinRoom,
  openSavedCopy,
  holdsDocument = false,
  images,
  commentsOnServer = false,
  limits,
  draft,
  presence = true,
  report = (message, error) => console.error(`[Collab] ${message}:`, error)
}: CollabRoomOptions): CollabRoom {
  const ydoc = draft?.ydoc ?? new Y.Doc()
  const awareness = new awarenessProtocol.Awareness(ydoc)
  const ynodes: YNodes = ydoc.getMap('nodes')
  const yimages = ydoc.getMap<Uint8Array>('images')
  const roomImages = images
    ? bindRoomImages({
        ydoc,
        yimages,
        yrefs: ydoc.getMap<string>('imageRefs'),
        editor,
        owner: images.owner,
        images: images.store,
        report
      })
    : null
  const meta = ydoc.getMap<unknown>('meta')
  const yvariables: YRecords = ydoc.getMap('variables')
  const ycollections: YRecords = ydoc.getMap('collections')
  const documentData = roomDocumentData(ydoc)
  const persistence = openSavedCopy?.(roomId, ydoc) ?? NO_SAVED_COPY
  const saves = trackRoomSaves(ydoc, [
    meta,
    ynodes,
    yimages,
    yvariables,
    ycollections,
    documentData.entries,
    documentData.threads,
    documentData.libraries,
    documentData.settings
  ])
  const documentSync = bindDocumentSync({
    editor,
    ydoc,
    data: documentData,
    meta,
    comments: !commentsOnServer,
    limits
  })
  const adopt = (apply: () => void) => (holdsDocument ? editor.adoptChanges(apply) : apply())

  const changeHandlers = new Set<() => void>()
  const presenceHandlers = new Set<() => void>()
  const changed = () => {
    for (const handler of changeHandlers) handler()
  }
  const presenceChanged = () => {
    for (const handler of presenceHandlers) handler()
  }

  // An editor that holds the document shows it from the start; the room's would replace it.
  let hasDocument = holdsDocument
  let savedCopyLoaded = openSavedCopy === undefined
  let suppressYjsEvents = false
  let suppressGraphSync = false
  /** Whether an editor that holds a stored document has given way to the room's copy of it. */
  let followsRoom = false
  let disposed = false
  let graphEvents: ReturnType<typeof bindCollabGraphEvents> | null = null
  let afterChanges: AfterChanges | null = null

  const sync = createYjsGraphSync({
    getEditor: () => editor,
    getYdoc: () => (disposed ? null : ydoc),
    getYnodes: () => (disposed ? null : ynodes),
    getYimages: () => (disposed ? null : yimages),
    shareImage: roomImages ? (name, bytes) => roomImages.share(name, bytes) : undefined,
    setSuppressYjsEvents: (value) => {
      suppressYjsEvents = value
    },
    unsentOf: (id) => graphEvents?.unsentOf(id),
    isDeleted: (id) => graphEvents?.isDeleted(id) ?? false,
    followedIn: (id) => graphEvents?.followedIn(id),
    settle: (id, fields) => graphEvents?.settle(id, fields) ?? false,
    bringsPicture: limits && ((node, hash, data) => limits.bringsPicture(node, hash, data)),
    tidyEdit: limits
      ? (edit, room) => {
          suppressGraphSync = true
          try {
            // Like a peer's change, it is no part of an edit in progress here, nor a step to undo.
            room.graph.applyPeerChangesDuring(() => limits.tidyEdit(edit, room))
          } finally {
            suppressGraphSync = false
          }
        }
      : undefined,
    onApplied: followRoomPages(editor, report)
  })

  function refreshDocument() {
    if (disposed) return
    const rootId = readRoot(meta)
    const had = hasDocument
    hasDocument = rootId === undefined ? holdsDocument : editor.graph.rootId === rootId
    // The room's document is what a stored document's editor shows once the room holds it.
    if (holdsDocument && hasDocument && rootId !== undefined && !followsRoom) {
      followsRoom = true
      suppressGraphSync = true
      try {
        // What the person drew while the room loaded is theirs; the rest is the file's copy.
        sync.syncHeldBackEdits()
        adopt(sync.dropLayersOutsideRoom)
      } finally {
        suppressGraphSync = false
      }
    }
    if (hasDocument) documentSync.follow()
    // Newcomers wait for someone who has the file, so peers say whether they do.
    if (presence && awareness.getLocalState()?.hasFile !== hasDocument) {
      awareness.setLocalStateField('hasFile', hasDocument)
    }
    const name = readRoomName(meta)
    if (hasDocument && name) editor.setDocumentName(name)
    if (had !== hasDocument) changed()
  }

  const unregisterYjsObservers = registerYjsObservers({
    editor,
    ydoc,
    ynodes,
    yimages,
    hasImageRef: roomImages ? (name) => roomImages.hasRef(name) : undefined,
    getSuppressYjsEvents: () => suppressYjsEvents,
    setSuppressGraphSync: (value) => {
      suppressGraphSync = value
    },
    applyYjsToGraph: (events) => {
      const result = { applied: NO_CHANGES }
      adopt(() => {
        result.applied = sync.applyYjsToGraph(events)
      })
      refreshDocument()
      return result.applied
    },
    onApplied: (applied) => afterChanges?.changeLayers(applied)
  })
  meta.observe(refreshDocument)
  // A rename reaches the room once the editor shows the room's copy; before that the room's name
  // wins, as the room's other document data does when the editor starts following it.
  const stopName = editor.onDocumentRenamed((name) => {
    if (disposed || editor.isReadOnly() || !hasDocument) return
    if (readRoot(meta) !== editor.graph.rootId || name === readRoomName(meta)) return
    transactFor(ydoc, OWN_EDIT, () => writeRoomName(meta, name))
  })
  awareness.on('change', presenceChanged)

  const connection = connectCollabRoom({
    roomId,
    ydoc,
    awareness,
    updatePeersList: presenceChanged,
    joinRoom
  })
  if (presence) awareness.setLocalStateField('treeFormat', TREE_FORMAT)
  else awareness.setLocalState(null)

  void persistence.whenSynced.then(() => {
    if (disposed) return undefined
    savedCopyLoaded = true
    refreshDocument()
    changed()
    return undefined
  })

  const { purse } = connection.room
  const stopDrawingLimit = limitFollowedDrawing(
    editor.graph,
    purse === undefined
      ? drawingAllowance(editor.graph, FOLLOWED_DRAWING_BYTES)
      : {
          ...drawingAllowance(editor.graph, FOLLOWED_DRAWING_BYTES),
          mayDraw(bytes, cause) {
            if (cause === OWN_EDIT) return true
            // Drawn now, it would be on this screen alone.
            if (editor.isReadOnly()) settler?.awaitWriting()
            return !editor.isReadOnly() && (purse?.mayWrite(bytes, cause) ?? false)
          }
        }
  )
  purse?.whenRoomier?.(() => drawAgain(editor.graph))
  const settler = purse
    ? createSettler({
        getGraph: () => editor.graph,
        purse,
        compare: sync.compareField,
        followedIn: (id) => graphEvents?.followedIn(id),
        write: sync.syncLocalEdit,
        isPaused: () => editor.isReadOnly()
      })
    : null
  const follower = purse
    ? null
    : createFollower((fields) => {
        suppressGraphSync = true
        try {
          editor.graph.applyPeerChangesDuring(() => adopt(() => sync.showRoom(fields)))
        } finally {
          suppressGraphSync = false
        }
      })
  const following = bindAfterChanges({ editor, ydoc, keepsRoom: Boolean(purse) })
  afterChanges = following
  const variableSync = bindVariableSync({
    editor,
    ydoc,
    yvariables,
    ycollections,
    afterChanges: following,
    onSend: (ids) => graphEvents?.changeVariables(ids),
    limits
  })
  graphEvents = bindCollabGraphEvents({
    editor,
    getYdoc: () => (disposed ? null : ydoc),
    getYnodes: () => (disposed ? null : ynodes),
    getSuppressGraphSync: () => suppressGraphSync,
    syncLocalEdit: sync.syncLocalEdit,
    heldIn: (id, field) => sync.compareField(id, field)?.held,
    leavesToKeeper: purse === null,
    onFollowed: (id, fields, cause) => {
      if (follower) follower.note(id, fields, cause)
      else if (cause !== OWN_EDIT) settler?.note(id, fields, cause)
    },
    syncFileLoad: (load) => {
      const settled: { outcome: ReturnType<typeof sync.settleLoad> } = { outcome: null }
      suppressGraphSync = true
      try {
        // The room's copy is no edit in progress here, such as an agent's that awaits a call.
        editor.graph.applyPeerChangesDuring(() =>
          adopt(() => {
            settled.outcome = sync.settleLoad(load)
          })
        )
      } finally {
        suppressGraphSync = false
      }
      if (!settled.outcome) return
      sync.syncLoadedInstances(settled.outcome)
      // A read-only peer settles the load for itself and sends none of it.
      if (!editor.isReadOnly()) sync.sendLoad(settled.outcome)
    }
  })

  return {
    roomId,
    ydoc,
    awareness,
    connection,
    saves,
    hasDocument: () => hasDocument,
    savedCopyLoaded: () => savedCopyLoaded,
    onChange(handler) {
      changeHandlers.add(handler)
      return () => changeHandlers.delete(handler)
    },
    onPresenceChange(handler) {
      presenceHandlers.add(handler)
      return () => presenceHandlers.delete(handler)
    },
    shareDocument() {
      // Before the root is claimed, which makes the editor follow the room's document data.
      documentSync.share()
      sync.syncAllNodesToYjs(draft?.finish)
      variableSync.share()
      transactFor(ydoc, OWN_EDIT, () => writeRoomName(meta, editor.documentName))
      refreshDocument()
    },
    roomHasDocument: () => readRoot(meta) !== undefined,
    sendUnsent: () => graphEvents.flush(),
    takeBackUnsent() {
      const edit = disposed ? null : graphEvents.drop()
      if (!edit) return false
      suppressGraphSync = true
      try {
        editor.graph.applyPeerChangesDuring(() => sync.takeBackEdit(edit))
      } finally {
        suppressGraphSync = false
      }
      editor.requestRender()
      return true
    },
    dispose() {
      if (disposed) return
      stopName()
      // Unbinding writes an edit still waiting to be sent, so it runs while the room is open.
      settler?.stop()
      follower?.stop()
      graphEvents.unbind()
      stopDrawingLimit()
      variableSync.dispose()
      following.dispose()
      documentSync.dispose()
      roomImages?.dispose()
      disposed = true
      meta.unobserve(refreshDocument)
      unregisterYjsObservers()
      saves.dispose()
      // Destroying the awareness can emit a last change; nothing here should react to it.
      awareness.off('change', presenceChanged)
      changeHandlers.clear()
      presenceHandlers.clear()
      void connection.room.leave()
      awareness.destroy()
      void persistence.destroy()
      ydoc.destroy()
    }
  }
}
