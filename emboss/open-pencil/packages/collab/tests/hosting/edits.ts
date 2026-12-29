import { TEST_FILE } from '#collab-tests/hosting/boards'
import { createEditGate, type Verdict } from '#collab/hosting/gate/index'
import type { EditRoom } from '#collab/hosting/size/budget'
import * as Y from 'yjs'

import { createDefaultSourceMetadata } from '@open-pencil/scene-graph/node-defaults'

export type Fields = Y.Map<unknown>
export const part = (doc: Y.Doc, name: string) => doc.getMap<Fields>(name)

export function fields(doc: Y.Doc, name: string, id: string): Fields {
  const found = part(doc, name).get(id)
  if (!found) throw new Error(`${name} has no ${id}`)
  return found
}

export function nested(from: Fields, key: string): Fields {
  const found = from.get(key)
  if (!(found instanceof Y.Map)) throw new Error(`${key} is no map`)
  return found
}

export const mapOf = (values: Record<string, unknown>) => new Y.Map(Object.entries(values))

export function thread(id: string, author: string, extra: Record<string, unknown> = {}): Fields {
  const at = '2026-01-01T00:00:00.000Z'
  const map = mapOf({ id, author, text: 'Hello', pageId: 'p', x: 0, y: 0, createdAt: at, ...extra })
  map.set('replies', new Y.Map())
  return map
}

export const interactions = (type: string, url: string) => [
  {
    id: 'x',
    trigger: type === 'AFTER_TIMEOUT' ? { type, delay: 0 } : { type },
    actions: [{ type: 'URL', url }]
  }
]
export const shader = (url: string) => [
  {
    pluginId: 'open-pencil',
    key: 'shader',
    value: JSON.stringify({
      image: 'abc',
      preset: { components: [{ type: 'ImageTexture', props: { deep: [{ url }] } }] }
    })
  }
]

/** What an action the app does not know keeps, spelled as a `.fig` file does. */
export const opensInFile = (connectionURL: string) => ({ connectionType: 'URL', connectionURL })
export const unknownAction = (trigger: Record<string, unknown>, connectionURL: string) => [
  { id: 'x', trigger, actions: [{ type: 'OTHER', kind: 'X', data: opensInFile(connectionURL) }] }
]
export const inFile = (fig: Record<string, unknown>) => {
  const source = createDefaultSourceMetadata()
  return { ...source, format: 'fig', fig: { ...source.fig, ...fig } }
}
export const interactionInFile = (interactionType: string, url: string) => ({
  event: { interactionType },
  actions: [opensInFile(url)]
})

/** Sam's copy of a document, and the gate its edits go through. */
export function guestOf(ydoc: Y.Doc, clientId?: number, personId?: string, room?: EditRoom) {
  const doc = new Y.Doc()
  if (clientId !== undefined) doc.clientID = clientId
  Y.applyUpdateV2(doc, Y.encodeStateAsUpdateV2(ydoc))
  const file = TEST_FILE
  const gate = createEditGate({
    ydoc,
    clientId: doc.clientID,
    personId,
    author: 'Sam',
    file,
    room
  })
  return {
    doc,
    /** The one update `change` makes, as the guest's app sends it. */
    edit(change: (doc: Y.Doc) => void): Uint8Array {
      const updates: Uint8Array[] = []
      const collect = (update: Uint8Array) => updates.push(update)
      doc.on('updateV2', collect)
      doc.transact(() => change(doc))
      doc.off('updateV2', collect)
      return Y.mergeUpdatesV2(updates)
    },
    judge: (update: Uint8Array): Verdict => gate.judge(update)
  }
}
