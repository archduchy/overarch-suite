import type { NoteLeftOut } from '@open-pencil/fig'
import { parseGuidOrNull } from '@open-pencil/fig/node-change'
import {
  DOCUMENT_KINDS,
  type NodeType,
  type SceneGraph,
  type SceneNode,
  type SharedStyleType
} from '@open-pencil/scene-graph'
import {
  instanceLayerSource,
  isInstanceLayerId,
  parseInstanceLayerId
} from '@open-pencil/scene-graph/instances'
import { ownsSlotContent } from '@open-pencil/scene-graph/slots'
import { isRecord } from '@open-pencil/std/records'

import { adoptCopies } from './adopted'
import { ComponentUses, shownLayer } from './component-uses'
import { GoneComponents } from './gone-components'
import { savedFieldResolver } from './saved-fields'
import { repairedVariables } from './variables'

/** The types a layer on a page can be written with. */
const LAYER_TYPES: Readonly<Record<Exclude<NodeType, 'CANVAS'>, true>> = {
  FRAME: true,
  RECTANGLE: true,
  ROUNDED_RECTANGLE: true,
  ELLIPSE: true,
  TEXT: true,
  LINE: true,
  STAR: true,
  POLYGON: true,
  VECTOR: true,
  BOOLEAN_OPERATION: true,
  GROUP: true,
  SECTION: true,
  COMPONENT: true,
  COMPONENT_SET: true,
  INSTANCE: true,
  CONNECTOR: true,
  SHAPE_WITH_TEXT: true,
  STICKY: true,
  SLICE: true,
  SLIDE: true,
  SLIDE_ROW: true,
  SLIDE_GRID: true,
  SPEC: true,
  CODE_COMPONENT: true
}

const STYLE_TYPES: Readonly<Record<SharedStyleType, true>> = {
  FILL: true,
  TEXT: true,
  EFFECT: true,
  GRID: true
}

const isLayerType = (type: unknown) => typeof type === 'string' && Object.hasOwn(LAYER_TYPES, type)
const isStyleType = (type: unknown) => typeof type === 'string' && Object.hasOwn(STYLE_TYPES, type)

const isImage = (bytes: unknown) => bytes instanceof Uint8Array

/** Whether what the document holds beside its layers is what no file can hold. */
function hasDocumentFaults(graph: SceneGraph): boolean {
  return (
    !DOCUMENT_KINDS.includes(graph.documentKind) ||
    ![...graph.images.values()].every(isImage) ||
    ![...graph.enabledLibraries.values()].every(isRecord) ||
    repairedVariables(graph) !== null
  )
}

/** The entries of a map of the document's that `isOne` takes; the others go. */
function soundEntries<T>(
  map: ReadonlyMap<string, T>,
  isOne: (value: unknown) => boolean,
  leftOut: () => void
): Map<string, T> {
  return new Map(
    [...map].filter(([, value]) => {
      if (isOne(value)) return true
      leftOut()
      return false
    })
  )
}

function repairDocument(graph: SceneGraph, noteLeftOut: NoteLeftOut): void {
  const without = (field: string) => () => noteLeftOut({ name: '', field })
  if (!DOCUMENT_KINDS.includes(graph.documentKind)) {
    graph.documentKind = 'design'
    without('documentKind')()
  }
  graph.images = soundEntries(graph.images, isImage, without('images'))
  graph.enabledLibraries = soundEntries(
    graph.enabledLibraries,
    isRecord,
    without('enabledLibraries')
  )
  Object.assign(graph, repairedVariables(graph, noteLeftOut))
}

/** The type a file can hold a layer as: its own, or the plain one closest to what it shows. */
function writableType(graph: SceneGraph, node: SceneNode): NodeType {
  if (node.id === graph.rootId)
    return node.type === 'CANVAS' || isLayerType(node.type) ? node.type : 'FRAME'
  if (node.parentId === graph.rootId) return 'CANVAS'
  if (isLayerType(node.type)) return node.type
  if (node.childIds.length > 0) return 'FRAME'
  if (node.text) return 'TEXT'
  return node.vectorNetwork ? 'VECTOR' : 'RECTANGLE'
}

/**
 * Whether `node` is a layer of its own beneath an instance, which shows only copies of its
 * component's layers and what its slots hold.
 */
function isStrayInInstance(graph: SceneGraph, node: SceneNode): boolean {
  const parent = node.parentId ? graph.getNode(node.parentId) : undefined
  if (!parent) return false
  const parentOwner = parseInstanceLayerId(parent.id)?.owner
  if (parent.type !== 'INSTANCE' && !parentOwner) return false
  const owner = parseInstanceLayerId(node.id)?.owner
  if (owner === (parentOwner ?? parent.id)) return false
  const holder = graph.closest(
    parent.id,
    (ancestor) => ancestor.type === 'INSTANCE' || ownsSlotContent(graph, ancestor)
  )
  if (holder?.type !== 'INSTANCE') return false
  return owner !== (parseInstanceLayerId(holder.id)?.owner ?? holder.id)
}

/** Whether a copy of a component's layer sits in what is no instance any more, so none brings it. */
function isCopyOutsideInstance(graph: SceneGraph, node: SceneNode): boolean {
  const owner = parseInstanceLayerId(node.id)?.owner
  return owner !== undefined && graph.getNode(owner)?.type !== 'INSTANCE'
}

/** Whether an instance shows layers that an instance record cannot bring back. */
function losesItsLayers(graph: SceneGraph, instance: SceneNode, uses: ComponentUses): boolean {
  const shown = shownLayer(graph, instance)
  // One without layers may name a library component the file never held.
  if (!shown) return instance.childIds.length > 0
  if (shown.type !== 'COMPONENT') return true
  return !isInstanceLayerId(instance.id) && uses.containsItself(instance, shown.id)
}

/** Whether a layer is marked as one readers and writers leave out, as only styles and pages are. */
function isLeftOut(graph: SceneGraph, node: SceneNode): boolean {
  return (
    node.internalOnly &&
    node.sharedStyleType === null &&
    node.type !== 'CANVAS' &&
    node.id !== graph.rootId &&
    graph.closest(node.id, (ancestor) => ancestor.type === 'CANVAS')?.internalOnly !== true
  )
}

/**
 * Whether a layer on a page says it is a style, which a save would write among the document's
 * styles instead. A style is linked to by its ID, and one from a file is out of view.
 */
function isLayerAsStyle(graph: SceneGraph, node: SceneNode): boolean {
  if (node.sharedStyleType === null) return false
  if (!isStyleType(node.sharedStyleType) || node.type === 'CANVAS') return true
  const { id } = node.source
  if (id && (node.internalOnly || !parseGuidOrNull(id))) return false
  return graph.closest(node.id, (ancestor) => ancestor.type === 'CANVAS')?.internalOnly !== true
}

/**
 * Whether a file would not open, or would open without a layer, were the document written as it
 * is. Edits that were each fine can leave one so when they meet, and a guest's can on purpose:
 * a layer of a type no file has, an instance of what is no component, a link that leads nowhere.
 */
export function hasStructureFaults(graph: SceneGraph): boolean {
  if (hasDocumentFaults(graph)) return true
  const uses = new ComponentUses(graph)
  const resolvedSource = savedFieldResolver(graph)
  for (const node of graph.nodes.values()) {
    if (writableType(graph, node) !== node.type) return true
    if (isLayerAsStyle(graph, node) || isLeftOut(graph, node)) return true
    if (resolvedSource(node) !== node.source) return true
    if (node.type === 'INSTANCE' && losesItsLayers(graph, node, uses)) return true
    if (isStrayInInstance(graph, node) || isCopyOutsideInstance(graph, node)) return true
  }
  return false
}

/** Turns the instances that layers of their own were moved into into frames, which can hold them. */
function detachAroundStrays(graph: SceneGraph, noteLeftOut: NoteLeftOut): void {
  const strays = [...graph.nodes.values()].filter((node) => isStrayInInstance(graph, node))
  for (const stray of strays) {
    if (!isStrayInInstance(graph, stray)) continue
    const holder = graph.closest(stray.id, (node) => node !== stray && node.type === 'INSTANCE')
    if (holder && graph.detachInstance(holder.id))
      noteLeftOut({ name: holder.name, field: 'componentId' })
  }
}

/**
 * The instances, the ones placed by hand first, as nested copies follow those they copy. Of the
 * instances that make components hold each other the first becomes a frame, so their order is that
 * of their ids: every save of a document picks the same one.
 */
function instancesInOrder(graph: SceneGraph): SceneNode[] {
  return [...graph.nodes.values()]
    .filter((node) => node.type === 'INSTANCE')
    .sort(
      (left, right) =>
        Number(isInstanceLayerId(left.id)) - Number(isInstanceLayerId(right.id)) ||
        left.id.localeCompare(right.id, 'en', { numeric: true })
    )
}

function becomeFrame(graph: SceneGraph, instance: SceneNode, noteLeftOut: NoteLeftOut): void {
  // A copy of what is a frame by now is one too, wherever it is shown.
  const isFrameCopy =
    isInstanceLayerId(instance.id) && instanceLayerSource(graph, instance)?.type !== 'INSTANCE'
  if (!isFrameCopy) {
    noteLeftOut({ name: instance.name, field: 'componentId' })
    if (graph.detachInstance(instance.id)) return
  }
  instance.type = 'FRAME'
  instance.componentId = null
}

/**
 * Turns the instances that would lose layers into frames of what they show. The instances nested
 * in one then stand on their own, so they are looked at again until none is left.
 */
function detachLosing(graph: SceneGraph, noteLeftOut: NoteLeftOut): void {
  const gone = new GoneComponents(graph)
  for (;;) {
    const uses = new ComponentUses(graph)
    let detached = 0
    for (const instance of instancesInOrder(graph)) {
      // One detached before may have taken this one along.
      if (instance.type !== 'INSTANCE' || graph.getNode(instance.id) !== instance) continue
      if (!losesItsLayers(graph, instance, uses)) continue
      detached++
      if (gone.revive(instance)) continue
      // Detaching a copy detaches the instance it is in, whose other layers change too.
      const holder = graph.getNode(parseInstanceLayerId(instance.id)?.owner ?? '') ?? instance
      const changed = [holder, ...graph.flattenTree(holder.id).map(({ node }) => node)]
      becomeFrame(graph, instance, noteLeftOut)
      uses.recount(changed)
      gone.add(changed)
    }
    if (detached === 0) return
  }
}

/**
 * Changes `graph`, a copy made for a save, so that a file holds every layer it shows: a layer of
 * no known type becomes the plain one closest to it, an instance that would lose its layers a
 * frame of them, and links that lead nowhere go. `noteLeftOut` is told of what that costs a layer
 * or the document, which a link that led nowhere is no part of.
 */
export function repairStructure(graph: SceneGraph, noteLeftOut: NoteLeftOut): void {
  repairDocument(graph, noteLeftOut)
  for (const node of graph.nodes.values()) {
    // The document's own layers share these, and an edit writes to them.
    node.source = { ...node.source }
    const type = writableType(graph, node)
    if (type !== node.type) {
      noteLeftOut({ name: node.name, field: 'type' })
      if (type !== 'INSTANCE') node.componentId = null
      node.type = type
    }
    if (isLayerAsStyle(graph, node)) node.sharedStyleType = null
    if (isLeftOut(graph, node)) node.internalOnly = false
  }
  adoptCopies(graph)
  detachAroundStrays(graph, noteLeftOut)
  detachLosing(graph, noteLeftOut)
  const resolvedSource = savedFieldResolver(graph)
  for (const node of graph.nodes.values()) node.source = resolvedSource(node)
}
