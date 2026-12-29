import { isNil } from 'es-toolkit/predicate'

import type { NoteLeftOut } from '@open-pencil/fig'
import {
  FigBlobTable,
  sceneNodeToKiwi,
  type FigNodeChangeExportRuntime
} from '@open-pencil/fig/node-change'
import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { isInstanceLayerId } from '@open-pencil/scene-graph/instances'
import { createDefaultNode } from '@open-pencil/scene-graph/node-defaults'
import { isMemoryShortage } from '@open-pencil/std/errors'

import {
  figExportRecordOptions,
  prepareFigExport,
  writePageMeasurements,
  type FigExportSetup
} from '#core/io/formats/fig/export/setup'

import { ValueSearch, type FieldValues } from './search'
import { misshapenFields } from './shapes'

/** What a layer keeps before anything else, when values of it cannot be written together. */
const FIRST_FIELDS: ReadonlySet<string> = new Set([
  'name',
  'text',
  'componentId',
  'x',
  'y',
  'width',
  'height',
  'rotation',
  'visible',
  'opacity',
  'fills',
  'fontFamily',
  'fontSize'
])

type Writes = (node: SceneNode) => boolean | Promise<boolean>

/**
 * Whether `write` gets through, keeping the error of one that does not. A shortage of memory is
 * thrown on, as it says nothing about the value being written.
 */
class Attempts {
  error: unknown = null

  run(write: () => unknown): boolean {
    try {
      write()
      return true
    } catch (error) {
      if (isMemoryShortage(error)) throw error
      this.error = error
      return false
    }
  }

  async wait(write: () => Promise<unknown>): Promise<boolean> {
    try {
      await write()
      return true
    } catch (error) {
      if (isMemoryShortage(error)) throw error
      this.error = error
      return false
    }
  }
}

function bareNode(node: SceneNode): SceneNode {
  const bare = createDefaultNode(() => node.id, node.type)
  const { parentId, childIds, internalOnly } = node
  return Object.assign(bare, { parentId, childIds, internalOnly })
}

/** Leaves out of `node` what makes writing it throw. False when it throws without any value too. */
async function leaveOutFaults(
  node: SceneNode,
  writes: Writes,
  error: unknown,
  noteLeftOut: NoteLeftOut
): Promise<boolean> {
  const bare = bareNode(node)
  if (!(await writes(bare))) return false
  const own = Object.entries(node).filter(
    ([field, value]) => value !== bare[field as keyof SceneNode]
  )
  const search = new ValueSearch((fields: FieldValues) => writes({ ...bare, ...fields }))
  const fields = await search.fields([
    ...own.filter(([field]) => FIRST_FIELDS.has(field)),
    ...own.filter(([field]) => !FIRST_FIELDS.has(field))
  ])
  console.warn(`[.fig] Saving "${node.name}" without ${search.leftOut.join(', ')}:`, error)
  for (const field of search.leftOut) noteLeftOut({ name: node.name, field })
  Object.assign(node, bare, fields)
  return true
}

/** A document of one page, or of one page with `node` on it. */
function aloneWith(graph: SceneGraph, node: SceneNode): SceneGraph {
  const alone = new SceneGraph()
  const root = graph.getNode(graph.rootId)
  if (!root) return alone
  const isRoot = node.id === root.id
  const page =
    isRoot || node.type === 'CANVAS' ? undefined : createDefaultNode(() => 'page', 'CANVAS')
  const place = page ?? node
  alone.rootId = root.id
  alone.nodes = new Map([
    [root.id, isRoot ? { ...node, childIds: [] } : { ...bareNode(root), childIds: [place.id] }]
  ])
  if (page) alone.nodes.set(page.id, { ...page, parentId: root.id, childIds: [node.id] })
  if (!isRoot) alone.nodes.set(node.id, { ...node, parentId: page?.id ?? root.id, childIds: [] })
  alone.variables = graph.variables
  alone.variableCollections = graph.variableCollections
  return alone
}

/** Leaves out what a save reads of a page or a layer before it writes any record. */
async function repairSetupValues(
  graph: SceneGraph,
  runtime: FigNodeChangeExportRuntime,
  nodes: readonly SceneNode[],
  noteLeftOut: NoteLeftOut
): Promise<boolean> {
  let repaired = false
  const attempts = new Attempts()
  const writes = (node: SceneNode) =>
    attempts.wait(async () =>
      writePageMeasurements(await prepareFigExport(aloneWith(graph, node), runtime))
    )
  for (const node of nodes) {
    if (await writes(node)) continue
    if (!(await leaveOutFaults(node, writes, attempts.error, noteLeftOut))) throw attempts.error
    repaired = true
  }
  return repaired
}

/** Leaves out what makes a layer's own record, or what an instance claims of its layers, throw. */
async function repairRecordValues(
  setup: FigExportSetup,
  nodes: readonly SceneNode[],
  noteLeftOut: NoteLeftOut
): Promise<boolean> {
  const { graph } = setup
  const attempts = new Attempts()
  const options = figExportRecordOptions(setup)
  const writeRecord = (node: SceneNode) =>
    sceneNodeToKiwi(node, setup.docGuid, 0, setup.localIdCounter, graph, new FigBlobTable(), {
      ...options,
      writeChildren: false,
      slotContentRecords: [],
      keyframeRecords: []
    })
  const writes = (node: SceneNode): boolean => {
    const own = graph.getNode(node.id)
    // Instances and connectors read the layers they name from the document.
    graph.nodes.set(node.id, node)
    try {
      return attempts.run(() => writeRecord(node))
    } finally {
      if (own) graph.nodes.set(node.id, own)
    }
  }
  // An instance writes what its layers hold, so it is written once they can be.
  const order = (node: SceneNode) => {
    if (node.type !== 'INSTANCE') return 0
    return isInstanceLayerId(node.id) ? 1 : 2
  }
  const faulty = nodes.filter(
    (node) => node.id !== graph.rootId && node.type !== 'CANVAS' && !writes(node)
  )
  for (const node of faulty.toSorted((left, right) => order(left) - order(right))) {
    // Another layer's value may have been at fault, which is left out by now.
    if (writes(node) || (await leaveOutFaults(node, writes, attempts.error, noteLeftOut))) continue
    const { error } = attempts
    if (node.type !== 'INSTANCE' || !graph.detachInstance(node.id)) throw error
    noteLeftOut({ name: node.name, field: 'componentId' })
    if (!writes(node) && !(await leaveOutFaults(node, writes, attempts.error, noteLeftOut)))
      throw error
  }
  return faulty.length > 0
}

/** Throws what writing a plain text throws, which is then no fault of the document's. */
async function checkWriter(runtime: FigNodeChangeExportRuntime): Promise<void> {
  const graph = new SceneGraph()
  const [page] = graph.getPages()
  const text = graph.createNode('TEXT', page.id, { text: 'Text', width: 100, height: 20 })
  const setup = await prepareFigExport(graph, runtime)
  sceneNodeToKiwi(
    text,
    setup.docGuid,
    0,
    setup.localIdCounter,
    graph,
    setup.blobs,
    figExportRecordOptions(setup)
  )
}

/** Gives every field of a layer the kind of value a layer has there. Whether any had another. */
export function repairShapes(graph: SceneGraph, noteLeftOut: NoteLeftOut): boolean {
  let repaired = false
  for (const node of graph.nodes.values()) {
    const fields = misshapenFields(node)
    const misshapen = Object.keys(fields)
    if (misshapen.length === 0) continue
    // An empty field held nothing that could be lost.
    for (const field of misshapen)
      if (!isNil(node[field as keyof SceneNode])) noteLeftOut({ name: node.name, field })
    Object.assign(node, fields)
    repaired = true
  }
  return repaired
}

/**
 * Leaves out of `graph`, a copy made for a save, the values that make writing it throw, as one
 * from someone else's edit can, and keeps the rest of their layers. An error that no value of
 * the document's is at fault for is thrown on. Whether any value was left out. Only layers `isOne`
 * accepts are looked at. `noteLeftOut` is told of each value left out.
 */
export async function repairValues(
  graph: SceneGraph,
  runtime: FigNodeChangeExportRuntime,
  noteLeftOut: NoteLeftOut,
  isOne: (node: SceneNode) => boolean = () => true
): Promise<boolean> {
  await checkWriter(runtime)
  const nodes = [...graph.nodes.values()].filter(isOne)
  const isPage = (node: SceneNode) => node.id === graph.rootId || node.type === 'CANVAS'
  let repaired = await repairSetupValues(graph, runtime, nodes.filter(isPage), noteLeftOut)
  let setup = await prepareFigExport(graph, runtime).catch((error: unknown) => {
    if (isMemoryShortage(error)) throw error
    return null
  })
  if (!setup) {
    const layers = nodes.filter((node) => !isPage(node))
    repaired = (await repairSetupValues(graph, runtime, layers, noteLeftOut)) || repaired
    setup = await prepareFigExport(graph, runtime)
  }
  return (await repairRecordValues(setup, nodes, noteLeftOut)) || repaired
}
