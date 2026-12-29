import { fields, guestOf, mapOf, nested, part } from '#collab-tests/hosting/edits'
import * as Y from 'yjs'

/** A layer of a document: its type, what it is in, and its other fields. */
export type LayerSpec = [type: string, parent: string, extra?: Record<string, unknown>]

export function addLayer(doc: Y.Doc, id: string, [type, parent, extra]: LayerSpec, counter = 1) {
  const map = mapOf({ id, type, name: id, orderKey: 'a', page: 'page', ...extra })
  map.set('parents', mapOf({ [parent]: counter }))
  part(doc, 'nodes').set(id, map)
}

export const setField = (doc: Y.Doc, id: string, field: string, value: unknown) =>
  fields(doc, 'nodes', id).set(field, value)
export const clearField = (doc: Y.Doc, id: string, field: string) =>
  fields(doc, 'nodes', id).delete(field)
export const removeLayer = (doc: Y.Doc, id: string) => part(doc, 'nodes').delete(id)
export const move = (doc: Y.Doc, id: string, parent: string, counter = 100) =>
  nested(fields(doc, 'nodes', id), 'parents').set(parent, counter)

/** The host's document with these layers on or under its one page, `page`. */
export function documentOf(layers: Record<string, LayerSpec>): Y.Doc {
  const doc = new Y.Doc()
  doc.transact(() => {
    doc.getMap('meta').set('root', 'root')
    part(doc, 'nodes').set('root', mapOf({ id: 'root', type: 'FRAME', name: 'root' }))
    addLayer(doc, 'page', ['CANVAS', 'root'])
    for (const [id, layer] of Object.entries(layers)) addLayer(doc, id, layer)
  })
  return doc
}

/** A guest whose every edit the host's document takes, or who is told why not. */
export function editorOf(ydoc: Y.Doc, clientId?: number, personId?: string) {
  const guest = guestOf(ydoc, clientId, personId)
  return {
    ...guest,
    /** Makes an edit and has the host judge it: null where it is taken, else why not. */
    send(change: (doc: Y.Doc) => void): string | null {
      return this.arrive(guest.edit(change))
    },
    arrive(update: Uint8Array): string | null {
      const verdict = guest.judge(update)
      if (verdict.kind === 'refused') return verdict.why
      if (verdict.kind !== 'taken') throw new Error(verdict.kind)
      Y.applyUpdateV2(ydoc, verdict.update)
      return null
    },
    /** Has the guest hear of what the host and others did. */
    hear: () => Y.applyUpdateV2(guest.doc, Y.encodeStateAsUpdateV2(ydoc))
  }
}
