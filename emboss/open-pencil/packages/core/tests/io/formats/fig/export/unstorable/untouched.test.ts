import { expect, setDefaultTimeout, test } from 'bun:test'

import { recordsOf } from '#core-tests/helpers/fig/patch'
import { PROPERTY_CASES } from '#core-tests/helpers/property-cases'

import { exportFigFile } from '@open-pencil/core/io/formats/fig'
import { type NodeType, SceneGraph, type SceneNode } from '@open-pencil/scene-graph'

setDefaultTimeout(60_000)

type FieldsTaking<Empty> = {
  [K in keyof SceneNode]-?: Empty extends SceneNode[K] ? K : never
}[keyof SceneNode]

/** Every field that may be null; a new one is missing here until it is added. */
const NULLABLE: Record<Exclude<FieldsTaking<null>, 'parentId'>, null> = {
  derivedLayout: null,
  fillStyleId: null,
  strokeStyleId: null,
  textStyleId: null,
  effectStyleId: null,
  gridStyleId: null,
  sharedStyleType: null,
  styleOrderKey: null,
  fontStyle: null,
  textLanguage: null,
  textDecorationThickness: null,
  textUnderlineOffset: null,
  lineHeight: null,
  maxLines: null,
  counterAxisSpacing: null,
  vectorNetwork: null,
  arcData: null,
  minWidth: null,
  maxWidth: null,
  minHeight: null,
  maxHeight: null,
  relativeWidth: null,
  relativeHeight: null,
  targetAspectRatio: null,
  connectorStart: null,
  connectorEnd: null,
  connectorCurveHandles: null,
  connectorLabelPosition: null,
  gridPosition: null,
  slide: null,
  animation: null,
  flowStart: null,
  prototypeDevice: null,
  prototypeBackground: null,
  overlaySettings: null,
  timeline: null,
  componentId: null,
  componentKey: null,
  sourceLibraryKey: null,
  publishId: null,
  overrideKey: null,
  sharedSymbolVersion: null,
  publishedVersion: null,
  librarySource: null,
  libraryLayerId: null,
  status: null,
  textPicture: null,
  derivedTextGlyphs: null,
  derivedTextHeight: null,
  textPathData: null,
  textPathBox: null
}

const OPTIONAL: Record<FieldsTaking<undefined>, undefined> = { booleanOperation: undefined }

const TYPES: NodeType[] = [
  'FRAME',
  'GROUP',
  'SECTION',
  'COMPONENT',
  'RECTANGLE',
  'ROUNDED_RECTANGLE',
  'ELLIPSE',
  'LINE',
  'STAR',
  'POLYGON',
  'VECTOR',
  'TEXT',
  'SLICE',
  'STICKY',
  'SHAPE_WITH_TEXT',
  'CONNECTOR'
]

/** A document with every field of a layer: as new, filled, and empty wherever it may be. */
function documentOfEveryField(): SceneGraph {
  const graph = new SceneGraph()
  const [page] = graph.getPages()
  for (const type of TYPES) {
    graph.createNode(type, page.id, { name: `New ${type}` })
    const empty = graph.createNode(type, page.id, { name: `Empty ${type}` })
    Object.assign(empty, NULLABLE, OPTIONAL)
  }
  // Null is the item gap here, where 0 is no gap.
  for (const counterAxisSpacing of [null, 0, 12])
    graph.createNode('FRAME', page.id, {
      name: `Rows ${counterAxisSpacing} apart`,
      layoutMode: 'HORIZONTAL',
      layoutWrap: 'WRAP',
      itemSpacing: 24,
      counterAxisSpacing
    })
  for (const property of PROPERTY_CASES) property.build(graph, page.id)
  return graph
}

/** What a save writes of the layers beside the odd one, and how many values it left out. */
async function savedBesideOdd(graph: SceneGraph) {
  let leftOut = 0
  const bytes = await exportFigFile(graph, { onLeftOut: (values) => (leftOut = values.length) })
  const records = [...recordsOf(bytes).values()].filter(({ name }) => name !== 'Odd')
  return { records, leftOut }
}

test('a repaired save writes every sound layer as a save without repairs does', async () => {
  const graph = documentOfEveryField()
  const odd = graph.createNode('RECTANGLE', graph.getPages()[0].id, { name: 'Odd' })
  const plain = await savedBesideOdd(graph)
  odd.fills = 'red' as never
  const repaired = await savedBesideOdd(graph)

  expect(plain.leftOut).toBe(0)
  expect(repaired.leftOut).toBe(1)
  expect(repaired.records).toHaveLength(plain.records.length)
  for (const [index, record] of plain.records.entries())
    expect(repaired.records[index]).toEqual(record)
})
