import { Awareness } from 'y-protocols/awareness'
import * as Y from 'yjs'

import { connectCollabRoom } from '@open-pencil/collab'
import { computeImageHash } from '@open-pencil/scene-graph/images'
import { createMeshPaint, uniformMesh, withMeshPaints } from '@open-pencil/scene-graph/mesh'
import { expectDefined } from '@open-pencil/test-support/assert'

import { createHostedBoards } from './hosted-boards'
import { until } from './until'

const MB = 1024 * 1024
/** Small, as few layers have to come to something beside it. */
const GUEST_LIMIT = 24 * MB
/** How many layers show what one of them, a variable or a style says. */
export const SHOWN = 12
/**
 * How long the host's app writes nothing before all it does by itself is taken to be done: what
 * follows from a guest's change it writes a second after the last one.
 */
const QUIET_MS = 1300
/** By when the host has to be done: it writes three seconds after a change at the latest. */
const SILENT_MS = 3000 + 2 * QUIET_MS
/** What the host tells of a person's share is as old as this at most. */
const TOLD_MS = 700

type Values = Record<string, unknown>
type Layer = [type: string, parent: string, extra?: Values]
const mapOf = (values: Values) => new Y.Map(Object.entries(values))
const layers = (doc: Y.Doc) => doc.getMap<Y.Map<unknown>>('nodes')
const SIZE = { width: 50, height: 20 }
export const BLACK = { r: 0, g: 0, b: 0, a: 1 }
export const FILL = { type: 'SOLID', color: BLACK, opacity: 1, visible: true }

/** What a guest writes, straight into the shared document as no app of ours would. */
export function pen(doc: Y.Doc, page: string) {
  return {
    page,
    add(id: string, [type, parent, extra]: Layer) {
      const layer = mapOf({ id, type, name: id, orderKey: 'a', page, ...SIZE, ...extra })
      layer.set('parents', mapOf({ [parent]: 1 }))
      layers(doc).set(id, layer)
    },
    set: (id: string, field: string, value: unknown) => layers(doc).get(id)?.set(field, value),
    remove: (id: string) => layers(doc).delete(id),
    override: (id: string, field: string, value: unknown) =>
      layers(doc)
        .get(id)
        ?.set('instanceOverrides', mapOf({ [field]: { defined: true, value } })),
    variable(id: string, type: string, values: Values) {
      const record = { id, name: id, type, collectionId: 'coll', hiddenFromPublishing: false }
      const variable = mapOf({ ...record, description: '' })
      variable.set('valuesByMode', mapOf(values))
      doc.getMap('variables').set(id, variable)
    },
    setValue(id: string, mode: string, value: unknown) {
      const values = doc.getMap<Y.Map<unknown>>('variables').get(id)?.get('valuesByMode')
      if (values instanceof Y.Map) values.set(mode, value)
    },
    collection: (field: string, value: unknown) =>
      doc.getMap<Y.Map<unknown>>('collections').get('coll')?.set(field, value),
    comment(text: string, nodeId = 'leaf') {
      const at = '2026-01-01T00:00:00.000Z'
      const place = { pageId: page, nodeId, x: 0, y: 0 }
      const thread = mapOf({ id: 'thread', author: 'Ana', text, createdAt: at, ...place })
      thread.set('replies', new Y.Map())
      doc.getMap('commentThreads').set('thread', thread)
    },
    image(bytes: Uint8Array): string {
      const name = computeImageHash(bytes)
      doc.getMap('images').set(name, bytes)
      return name
    }
  }
}
export type Pen = ReturnType<typeof pen>

/** The fields of a layer with a mesh gradient whose still picture is `image`. */
export function meshFields(image: string): Values {
  const { paint, mesh } = createMeshPaint(
    uniformMesh(8, 8, (column, row) => ({
      r: column % 2,
      g: row % 2,
      b: (column * row) % 2,
      a: 0.5
    }))
  )
  const fills = [{ ...paint, imageHash: image }]
  return { fills, pluginData: withMeshPaints({ pluginData: [] }, fills, [{ ...mesh, image }]) }
}

/** A connector with what the app draws one from, without which it has no route. */
function addConnector({ page, add }: Pen, id: string, ends: Values) {
  add(id, ['CONNECTOR', page, { connectorLineType: 'STRAIGHT', ...ends }])
  const strokes = [{ ...FILL, weight: 4, align: 'CENTER' }]
  const vectorNetwork = { vertices: [], segments: [], regions: [] }
  add(`${id}-1`, ['VECTOR', id, { orderKey: 'a', vectorNetwork, strokes, strokeWeight: 4 }])
  add(`${id}-2`, ['RECTANGLE', id, { orderKey: 'b', visible: false }])
  add(`${id}-3`, ['TEXT', id, { orderKey: 'c', text: '', visible: false }])
}

/** One of each: a component with instances, a set with variants, styles, variables, a spec. */
function furnish(put: Pen, doc: Y.Doc) {
  const { page, add, variable } = put
  const modes = [
    { modeId: 'one', name: 'One' },
    { modeId: 'two', name: 'Two' }
  ]
  const variableIds = ['small', 'alias', 'color', 'font', 'long']
  doc
    .getMap('collections')
    .set('coll', mapOf({ id: 'coll', name: 'Coll', modes, defaultModeId: 'one', variableIds }))
  variable('small', 'STRING', { one: 'a', two: 'b' })
  variable('alias', 'STRING', { one: { aliasId: 'small' }, two: 'b' })
  variable('color', 'COLOR', { one: BLACK, two: { ...BLACK, r: 1 } })
  variable('font', 'STRING', { one: 'Inter', two: 'Inter' })
  const hidden = { internalOnly: true }
  const inter = { fontFamily: 'Inter', boundVariables: { fontFamily: 'font' } }
  add('text-style', ['TEXT', 'root', { ...hidden, ...inter, sharedStyleType: 'TEXT', text: 'Ag' }])
  add('fill-style', ['RECTANGLE', 'root', { ...hidden, sharedStyleType: 'FILL', fills: [FILL] }])
  add('effect-style', ['RECTANGLE', 'root', { ...hidden, sharedStyleType: 'EFFECT' }])
  const says = { id: 'says', name: 'Says', type: 'TEXT', defaultValue: 'a' }
  add('card', ['COMPONENT', page, { layoutMode: 'VERTICAL', componentPropertyDefinitions: [says] }])
  const refersTo = [{ propertyId: 'says', field: 'TEXT' }]
  add('leaf', ['TEXT', 'card', { ...inter, text: 'a', componentPropertyReferences: refersTo }])
  add('box', ['RECTANGLE', 'card', { fills: [FILL], boundVariables: { 'fills/0/color': 'color' } }])
  add('other', ['COMPONENT', page])
  add('other-text', ['TEXT', 'other', { text: 'b' }])
  const variantOptions = ['one', 'two']
  const state = { id: 'state', name: 'State', type: 'VARIANT', defaultValue: 'one', variantOptions }
  add('set', ['COMPONENT_SET', page, { componentPropertyDefinitions: [state] }])
  for (const option of variantOptions) {
    const componentPropertyValues = { State: option }
    add(option, ['COMPONENT', 'set', { name: `State=${option}`, componentPropertyValues }])
    add(`${option}-text`, ['TEXT', option, { text: option }])
  }
  add('list', ['FRAME', page, { layoutMode: 'VERTICAL' }])
  const end = (nodeId: string) => ({ nodeId, magnet: 'AUTO', position: { x: 0, y: 0 } })
  for (let at = 0; at < SHOWN; at++) {
    add(`card-${at}`, ['INSTANCE', page, { componentId: 'card' }])
    add(`variant-${at}`, ['INSTANCE', page, { componentId: 'one' }])
    add(`bound-${at}`, ['TEXT', page, { text: 'a', boundVariables: { text: 'small' } }])
    add(`aliased-${at}`, ['TEXT', page, { text: 'a', boundVariables: { text: 'alias' } }])
    add(`styled-${at}`, ['TEXT', page, { text: 'a', textStyleId: 'text-style' }])
    const styles = { fillStyleId: 'fill-style', effectStyleId: 'effect-style', fills: [FILL] }
    add(`filled-${at}`, ['RECTANGLE', page, styles])
    add(`row-${at}`, ['TEXT', 'list', { text: 'a', autoRename: false }])
    const ends = { connectorStart: end('leaf'), connectorEnd: end(`bound-${at}`) }
    addConnector(put, `line-${at}`, ends)
  }
}

/** What an edit had the host write by itself, and what the guest was charged for it, in bytes. */
export interface OwnWrites {
  wrote: number
  charged: number
  /** The text a layer has in the host's document then. */
  textOf(id: string): string | undefined
}

/** What follows an edit, each step once the host is done with the one before. */
export interface MoreEdits {
  readonly count: number
  readonly edit: (put: Pen, index: number) => void
  /** Milliseconds from one to the next, where they do not wait for the host. */
  readonly pace?: number
}

/**
 * A hosted board that holds one of each kind of thing, with a variable that holds `long`, and a
 * guest whose app only writes what it is told to: what follows from that is left to the others.
 */
export async function furnishedBoard(boards: ReturnType<typeof createHostedBoards>, long: string) {
  const { store, card, board } = await boards.hostCard('edit', {
    guest: GUEST_LIMIT,
    guests: 512 * MB
  })
  const { guest } = await boards.letIn(board, 'Ana')
  const doc = new Y.Doc()
  let written = 0
  let last = performance.now()
  doc.on('updateV2', (update: Uint8Array, _origin: unknown, _doc: Y.Doc, change: Y.Transaction) => {
    if (change.local) return
    written += update.length
    last = performance.now()
  })
  connectCollabRoom({
    roomId: guest.roomId,
    ydoc: doc,
    awareness: new Awareness(doc),
    updatePeersList: () => undefined,
    joinRoom: guest.joinRoom
  })
  await until(() => layers(doc).has(card.id))
  let refused = false
  guest.onReload(() => (refused = true))
  const isRefused = () => refused
  const quiet = async () => {
    last = performance.now()
    await until(() => performance.now() - last > QUIET_MS, SILENT_MS)
  }
  const put = pen(doc, store.state.currentPageId)
  doc.transact(() => {
    furnish(put, doc)
    put.variable('long', 'STRING', { one: long, two: 'b' })
  })
  await quiet()
  // The host's first touch has it write the layers instances lack.
  store.updateNode('leaf', { opacity: 0.9 })
  store.updateNode('one-text', { opacity: 0.9 })
  await quiet()
  if (refused || !store.graph.getNode('line-0')) throw new Error('The board was not furnished')
  return {
    store,
    board,
    doc,
    put,
    quiet,
    isRefused,
    /** How many bytes others have written so far. */
    written: () => written,
    /** How many bytes of the board count for the guest. */
    charge() {
      // The host says so anew once it is a hundredth more or less, or something else changes.
      board.host.setDoor(board.host.state().door)
      return expectDefined(board.host.state().people[0], 'Ana').share * GUEST_LIMIT
    }
  }
}

/**
 * Has a guest make `edit` on a furnished board, then `more` edits, then the host touch a few
 * layers. With `more`, only what those bring counts. Null when the host refuses one of them.
 */
export async function writesAfter(
  long: string,
  edit: (put: Pen) => void,
  more?: MoreEdits
): Promise<OwnWrites | null> {
  const boards = createHostedBoards()
  try {
    const { store, doc, put, quiet, isRefused, written, charge } = await furnishedBoard(
      boards,
      long
    )
    let before = { written: written(), charge: charge() }
    doc.transact(() => edit(put))
    await quiet()
    if (more) {
      await Bun.sleep(TOLD_MS)
      before = { written: written(), charge: charge() }
    }
    const {
      count,
      edit: again,
      pace
    } = more ?? { count: 0, edit: () => undefined, pace: undefined }
    for (let index = 0; index < count && !isRefused(); index++) {
      doc.transact(() => again(put, index))
      await (pace === undefined ? quiet() : Bun.sleep(pace))
    }
    if (pace !== undefined) await quiet()
    if (isRefused()) return null
    const texts = new Map(Array.from(store.graph.getAllNodes(), ({ id, text }) => [id, text]))
    let charged = charge() - before.charge
    for (const id of ['leaf', 'one-text', 'other-text', 'card-0', 'row-0', 'filled-0'])
      if (store.graph.getNode(id)) store.updateNode(id, { opacity: 0.5 })
    await quiet()
    charged = Math.max(charged, charge() - before.charge)
    return { wrote: written() - before.written, charged, textOf: (id) => texts.get(id) }
  } finally {
    await boards.close()
  }
}
