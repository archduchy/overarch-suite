import { groupBy } from 'es-toolkit/array'
import { omit, pick, pickBy } from 'es-toolkit/object'

import { mapToFigmaType, resolveNodeType } from '@open-pencil/fig/node-change'
import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import { guidToString } from '@open-pencil/kiwi/fig/guid'
import type { SceneGraph, SceneNode, SourceMetadata } from '@open-pencil/scene-graph'
import { OPEN_PENCIL_PLUGIN_DATA, withPluginData } from '@open-pencil/scene-graph/plugin-data'
import { isRecord, type UnknownRecord } from '@open-pencil/std/records'

type SavedFields = Readonly<Record<string, unknown>>

const NO_GUID = '0:0'

function guidOf(value: unknown): string | null {
  if (!isRecord(value)) return null
  const { sessionID, localID } = value
  return typeof sessionID === 'number' && typeof localID === 'number'
    ? guidToString({ sessionID, localID })
    : null
}

/** What the layers of a document are saved under, to follow a GUID a layer kept from its file. */
class SavedIdentities {
  private layers: ReadonlyMap<string, SceneNode> | null = null
  private keyed: ReadonlyMap<string, SceneNode[]> | null = null
  private properties: ReadonlySet<string> | null = null

  constructor(private readonly graph: SceneGraph) {}

  layer(guid: string): SceneNode | undefined {
    this.layers ??= new Map(
      [...this.graph.nodes.values()].map((node) => [node.source.id ?? node.id, node])
    )
    return this.layers.get(guid)
  }

  /** The layers the end of an override's path may name: by its GUID, or by a key several share. */
  addressed(override: UnknownRecord): SceneNode[] {
    const path = isRecord(override.guidPath) ? override.guidPath.guids : undefined
    const guid = Array.isArray(path) ? guidOf(path.at(-1)) : null
    if (guid === null) return []
    this.keyed ??= new Map(
      Object.entries(groupBy([...this.graph.nodes.values()], (node) => node.overrideKey ?? ''))
    )
    const named = this.layer(guid)
    return [...(this.keyed.get(guid) ?? []), ...(named ? [named] : [])]
  }

  /** Whether any component, set or variant's copy defines the property `guid`. */
  definesProperty(guid: string): boolean {
    this.properties ??= new Set(
      [...this.graph.nodes.values()].flatMap((node) => {
        const saved = node.source.fig.rawNodeFields.componentPropDefs
        return [
          ...node.componentPropertyDefinitions.map((definition) => definition.id),
          ...(Array.isArray(saved) ? saved.flatMap((item) => guidOf(item?.id) ?? []) : [])
        ]
      })
    )
    return this.properties.has(guid)
  }
}

/** Whether a saved link names a layer that is there and is no component. */
function namesNoComponent(identities: SavedIdentities, value: unknown): boolean {
  const guid = guidOf(value)
  if (guid === null) return false
  const named = identities.layer(guid)
  return guid === NO_GUID || (named !== undefined && named.type !== 'COMPONENT')
}

/** Definitions without the link to a property nothing defines. */
function resolvedDefinitions(identities: SavedIdentities, definitions: unknown): unknown {
  if (!Array.isArray(definitions)) return definitions
  const dangling = (item: unknown) => {
    const parent = isRecord(item) ? guidOf(item.parentPropDefId) : null
    return parent !== null && !identities.definesProperty(parent)
  }
  if (!definitions.some(dangling)) return definitions
  // A definition that only links to its set's says nothing without it.
  return definitions
    .filter((item) => !dangling(item) || typeof item.type === 'string')
    .map((item) => {
      if (!dangling(item)) return item
      const { parentPropDefId: _dangling, ...definition } = item
      return definition
    })
}

function isOnInternalPage(graph: SceneGraph, node: SceneNode): boolean {
  return graph.closest(node.id, (ancestor) => ancestor.type === 'CANVAS')?.internalOnly === true
}

/** What the document's own record would say of its place among the records, if not that it is one. */
function documentPlaceFields(raw: SavedFields): string[] {
  const own = { type: 'DOCUMENT', phase: 'CREATED' }
  const guid = raw.guid === undefined ? NO_GUID : guidOf(raw.guid)
  return [
    ...Object.entries(own).flatMap(([field, value]) =>
      raw[field] === undefined || raw[field] === value ? [] : [field]
    ),
    ...(guid === NO_GUID ? [] : ['guid']),
    ...(raw.parentIndex === undefined ? [] : ['parentIndex'])
  ]
}

function resolvedRawFields(
  graph: SceneGraph,
  node: SceneNode,
  identities: SavedIdentities
): SavedFields {
  const raw = node.source.fig.rawNodeFields
  const dropped = new Set(node.id === graph.rootId ? documentPlaceFields(raw) : [])
  // Which component an instance shows is the layer's to say; a file's own may stand for one the
  // document does not hold.
  if (
    raw.symbolData !== undefined &&
    (node.type !== 'INSTANCE' ||
      !isRecord(raw.symbolData) ||
      namesNoComponent(identities, raw.symbolData.symbolID))
  )
    dropped.add('symbolData')
  // Slot content is a record of the internal canvas, which readers hide.
  if (raw.isSlotContent === true && !isOnInternalPage(graph, node)) dropped.add('isSlotContent')
  const definitions = resolvedDefinitions(identities, raw.componentPropDefs)
  if (dropped.size === 0 && definitions === raw.componentPropDefs) return raw
  const kept = Object.fromEntries(Object.entries(raw).filter(([field]) => !dropped.has(field)))
  return definitions === raw.componentPropDefs ? kept : { ...kept, componentPropDefs: definitions }
}

/** The fields of a record that make its layer one of another type. */
const TYPE_FIELDS = ['type', 'resizeToFit', 'stackMode', 'componentPropDefs', 'pluginData'] as const
const LIST_FIELDS: ReadonlySet<string> = new Set(['componentPropDefs', 'pluginData'])

/** Whether a layer like `target` with the fields of `override` would read as another type. */
function retypes(target: SceneNode, override: UnknownRecord): boolean {
  const own = {
    type: mapToFigmaType(target.type),
    resizeToFit: target.type === 'GROUP' || target.source.fig.rawNodeFields.resizeToFit === true,
    stackMode: target.layoutMode === 'NONE' ? 'NONE' : 'HORIZONTAL',
    pluginData: withPluginData([], OPEN_PENCIL_PLUGIN_DATA.nodeType, target.type)
  }
  const readable = pickBy(
    pick(override, TYPE_FIELDS),
    (value, field) => !LIST_FIELDS.has(field) || (Array.isArray(value) && value.every(isRecord))
  )
  return resolveNodeType({ ...own, ...readable } as NodeChange) !== target.type
}

/**
 * Overrides without the swaps of layers that are no instances or to what is no component, and
 * without what would make the layer they are for one of another type.
 */
function resolvedOverrides(identities: SavedIdentities, overrides: unknown[]): unknown[] {
  const swapsNothing = (item: UnknownRecord) => {
    if (item.overriddenSymbolID === undefined) return false
    const targets = identities.addressed(item)
    return (
      (targets.length > 0 && targets.every(({ type }) => type !== 'INSTANCE')) ||
      namesNoComponent(identities, item.overriddenSymbolID)
    )
  }
  const typeFields = (item: UnknownRecord) => {
    const fields = TYPE_FIELDS.filter((field) => item[field] !== undefined)
    if (fields.length === 0) return []
    const targets = identities.addressed(item)
    return targets.length > 0 && targets.every((target) => retypes(target, item)) ? fields : []
  }
  const resolved = overrides.map((item) => {
    if (!isRecord(item)) return item
    const dropped = [...(swapsNothing(item) ? ['overriddenSymbolID'] : []), ...typeFields(item)]
    return dropped.length > 0 ? omit(item, dropped) : item
  })
  return resolved.some((item, index) => item !== overrides[index]) ? resolved : overrides
}

/**
 * Gives what layers keep of their files without the parts that name nothing they could: a reader
 * follows those, and leaves out the layer or refuses the file where one leads nowhere.
 */
export function savedFieldResolver(graph: SceneGraph): (node: SceneNode) => SourceMetadata {
  const identities = new SavedIdentities(graph)
  return (node) => {
    const { source } = node
    const { fig } = source
    if (Object.keys(fig.rawNodeFields).length === 0 && fig.symbolOverrides.length === 0)
      return source
    const rawNodeFields = resolvedRawFields(graph, node, identities)
    const symbolOverrides = resolvedOverrides(identities, fig.symbolOverrides)
    if (rawNodeFields === fig.rawNodeFields && symbolOverrides === fig.symbolOverrides)
      return source
    return { ...source, fig: { ...fig, rawNodeFields, symbolOverrides } }
  }
}
