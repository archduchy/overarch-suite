import { omit } from 'es-toolkit'
import { isEqual } from 'es-toolkit/predicate'
import * as v from 'valibot'
import type * as Y from 'yjs'

import { OWN_EDIT, type Variable, type VariableCollection } from '@open-pencil/scene-graph'
import {
  everyVariableIdOf,
  variableCollectionSchema,
  variableSchema
} from '@open-pencil/scene-graph/variables'

import type { AfterChanges } from './after-changes'
import { senderOf, transactFor } from './cause'
import type { CollabEditor } from './editor'
import type { EditLimits } from './limits'
import { changedIds, takeChanges, writeChanges, type YRecords } from './records'

/** A variable's values are a map of their own by mode. */
const BY_MODE = new Set(['valuesByMode'])

type VariableSyncOptions = {
  editor: CollabEditor
  ydoc: Y.Doc
  yvariables: YRecords
  ycollections: YRecords
  /** Hears which variables have other values, before the room does. */
  onSend?: (ids: readonly string[]) => void
  /** Works out what follows from a peer's change. */
  afterChanges: Pick<AfterChanges, 'changeVariables' | 'remember'>
  /** What this peer may not put into the room, taken out of its document first. */
  limits?: EditLimits
}

function isVariable(value: unknown): value is Variable {
  return v.is(variableSchema, value)
}

function isCollection(value: unknown): value is VariableCollection {
  return v.is(variableCollectionSchema, value)
}

/**
 * Keeps the document's variables and collections in step with the room's. Local edits reach the
 * room after every change to the history, which every variable edit, undo, and redo makes;
 * peers' edits are applied without one, and the layers bound to them are laid out again.
 * Which mode a collection shows is each viewer's own, and stays out of the room.
 */
export function bindVariableSync({
  editor,
  ydoc,
  yvariables,
  ycollections,
  afterChanges,
  onSend,
  limits
}: VariableSyncOptions) {
  const graph = () => editor.graph
  // What the room holds as this peer last wrote or read it, so only what changed since is sent.
  let sentVariables = structuredClone(graph().variables)
  let sentCollections = structuredClone(graph().variableCollections)

  function send() {
    const { variables, variableCollections } = graph()
    if (isEqual(sentVariables, variables) && isEqual(sentCollections, variableCollections)) return
    // An undo brings a list back as it was before others added to it.
    const relisted = [...sentCollections.values()].filter(
      ({ id, variableIds }) => !isEqual(variableIds, variableCollections.get(id)?.variableIds)
    )
    if (relisted.length > 0) {
      const ids = relisted.map(({ id }) => id)
      graph().runOutsideEdits(() => keepCollectionListsLive(ids, false))
    }
    limits?.tidyVariables(graph(), {
      variables: sentVariables,
      variableCollections: sentCollections
    })
    const changed: string[] = []
    for (const [id, { valuesByMode }] of sentVariables) {
      if (isEqual(valuesByMode, variables.get(id)?.valuesByMode)) continue
      afterChanges.remember(id, valuesByMode)
      changed.push(id)
    }
    if (changed.length > 0) onSend?.(changed)
    transactFor(ydoc, OWN_EDIT, () => {
      writeChanges(ycollections, variableCollections, sentCollections)
      writeChanges(yvariables, variables, sentVariables, { nested: BY_MODE })
    })
    sentVariables = structuredClone(variables)
    sentCollections = structuredClone(variableCollections)
  }

  /** Writes every variable and collection, as Share does with the layers. */
  function share() {
    sentVariables = new Map()
    sentCollections = new Map()
    send()
  }

  function deletedInRoom(id: string): boolean {
    const record = yvariables.get(id)
    if (record?.get('deleted') !== true) {
      return false
    }
    return isVariable(record.toJSON())
  }

  function deletedHereUnsent(id: string): boolean {
    return graph().variables.get(id)?.deleted === true && sentVariables.get(id)?.deleted !== true
  }

  function deletedHereOverMalformedRecord(id: string): boolean {
    return graph().variables.get(id)?.deleted === true && !isVariable(yvariables.get(id)?.toJSON())
  }

  /** One whose making was undone while an older list still named it. */
  const isGone = (id: string) => !graph().variables.has(id) && !yvariables.has(id)

  /**
   * The order a collection is listed in: the room's, unless this peer has changed it and not said
   * so yet. A variable dropped from a list and brought back stands where the room has it, not at
   * the end of the list of whoever saw it go.
   */
  function orderOf({ id, variableIds }: VariableCollection): readonly string[] {
    if (!isEqual(variableIds, sentCollections.get(id)?.variableIds)) return variableIds
    const record: unknown = ycollections.get(id)?.toJSON()
    return isCollection(record) ? record.variableIds : variableIds
  }

  /**
   * A collection lists its live variables in order. Two peers editing the list at once each write
   * their own, and the room keeps one, so a deleted variable is dropped and a live one missing is
   * added at the end, in the same order on every peer.
   */
  function keepCollectionListsLive(collectionIds: Iterable<string>, isTold = true) {
    const { variables, variableCollections } = graph()
    for (const id of collectionIds) {
      const collection = variableCollections.get(id)
      if (!collection) {
        continue
      }
      const order = isTold ? orderOf(collection) : collection.variableIds
      const kept = order.filter(
        (variableId) =>
          !isGone(variableId) &&
          !deletedInRoom(variableId) &&
          !deletedHereUnsent(variableId) &&
          !deletedHereOverMalformedRecord(variableId)
      )
      const listed = new Set(kept)
      const missing = [...variables.values()]
        .filter(
          (variable) =>
            variable.collectionId === id &&
            !variable.deleted &&
            !deletedInRoom(variable.id) &&
            !listed.has(variable.id)
        )
        .map((variable) => variable.id)
        .toSorted()
      const listedNow = [...kept, ...missing]
      if (isEqual(listedNow, collection.variableIds)) continue
      graph().willChangeCollection(id)
      collection.variableIds = listedNow
      // Every peer keeps the list alike, so the room need not be told.
      const known = isTold ? sentCollections.get(id) : undefined
      if (known) known.variableIds = [...collection.variableIds]
    }
  }

  /**
   * Applies a peer's records; one that is not well formed is left as this peer has it. What this
   * peer changed and has not sent stays, as an agent's edit in progress, and what came is taken as
   * sent, so that the rest still goes out with the next change.
   */
  function receive<T extends object>(
    records: YRecords,
    target: Map<string, T>,
    sent: Map<string, T>,
    isValid: (value: unknown) => value is T,
    events: Y.YEvent<Y.Map<unknown>>[],
    willChange: (id: string) => void
  ): Set<string> {
    const ids = changedIds(records, events)
    for (const id of ids) {
      const value: unknown = records.get(id)?.toJSON()
      willChange(id)
      if (value === undefined) {
        target.delete(id)
        sent.delete(id)
      } else if (isValid(value)) takeChanges(target, sent, id, value, BY_MODE)
    }
    return ids
  }

  /**
   * Has what the received records reach laid out: layers bound to these variables, or to any of
   * `remade`, collections with other modes. A layer that shows a size given by hand over that of
   * its variable keeps it as other variables change, as it does for whoever changed them.
   */
  function settle(
    variableIds: Set<string>,
    collectionIds: Set<string>,
    remade: Iterable<string> = []
  ) {
    const { variables } = graph()
    const collections = new Set(collectionIds)
    for (const id of variableIds) {
      const collectionId = variables.get(id)?.collectionId
      if (collectionId) collections.add(collectionId)
    }
    keepCollectionListsLive(collections)
    afterChanges.changeVariables(variableIds)
    for (const id of remade) afterChanges.changeVariables(everyVariableIdOf(graph(), id))
  }

  // This peer's own writes are already in its graph.
  function onVariables(events: Y.YEvent<Y.Map<unknown>>[], transaction: Y.Transaction) {
    if (transaction.local) return
    // A collaborator's change is never an edit in progress here, such as an agent's.
    graph().runOutsideEdits(() => {
      const { variables } = graph()
      // A variable whose making was undone is gone from the room, and is still listed here.
      const listing = new Set<string>()
      const ids = receive(yvariables, variables, sentVariables, isVariable, events, (id) => {
        const before = variables.get(id)
        if (before) afterChanges.remember(id, before.valuesByMode)
        if (before) listing.add(before.collectionId)
        graph().willChangeVariable(id)
      })
      if (ids.size > 0) settle(ids, listing)
    }, senderOf(ydoc))
  }

  function onCollections(events: Y.YEvent<Y.Map<unknown>>[], transaction: Y.Transaction) {
    if (transaction.local) return
    graph().runOutsideEdits(() => {
      const modesOf = (id: string) => {
        const collection = graph().variableCollections.get(id)
        return collection && omit(collection, ['name', 'variableIds'])
      }
      const before = new Map<string, unknown>()
      const willChange = (id: string) => {
        before.set(id, structuredClone(modesOf(id)))
        graph().willChangeCollection(id)
      }
      const { variableCollections } = graph()
      const ids = receive(
        ycollections,
        variableCollections,
        sentCollections,
        isCollection,
        events,
        willChange
      )
      const remade = [...ids].filter((id) => !isEqual(before.get(id), modesOf(id)))
      if (ids.size > 0) settle(new Set(), ids, remade)
    }, senderOf(ydoc))
  }

  yvariables.observeDeep(onVariables)
  ycollections.observeDeep(onCollections)
  const stopHistory = editor.onEditorEvent('history:changed', send)
  // An edit rolled back may have sent its values with an earlier change; send what it restored.
  const stopDiscard = editor.onEditorEvent('edit:discarded', send)
  // An edit that kept its changes with no step to send them by, as one whose layers were renamed
  // while it waited, sends them as it ends.
  const stopUnrecorded = editor.onEditorEvent('edit:unrecorded', send)

  return {
    share,
    dispose() {
      // An edit made just before leaving still reaches the room.
      send()
      stopHistory()
      stopDiscard()
      stopUnrecorded()
      yvariables.unobserveDeep(onVariables)
      ycollections.unobserveDeep(onCollections)
    }
  }
}
