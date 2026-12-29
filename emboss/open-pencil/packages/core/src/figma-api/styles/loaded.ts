import { pick } from 'es-toolkit/object'
import { isEqual } from 'es-toolkit/predicate'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { referencedStyleIds, SHARED_STYLE_FIELDS } from '@open-pencil/scene-graph/shared-styles'

import { applyLayerChanges } from '#core/figma-api/accessors/utils'
import { archiveBaseline } from '#core/kiwi/fig/session/archive/changes'
import { layOutChangedLayers } from '#core/layout/variables'

import { releaseUsers, restyleUsers, type LayerUpdate } from './apply'

/** What a style gives the layers that use it; its name and place are its own. */
const VALUE_FIELDS = Object.values(SHARED_STYLE_FIELDS).flat()

/** The styles of an opened file whose values an edit changed since, and the ones it deleted. */
interface StyleEdits {
  changed: SceneNode[]
  deleted: SceneNode[]
}

function valuesOf(style: SceneNode): Partial<SceneNode> {
  return pick(style, [...VALUE_FIELDS, 'boundVariables'])
}

function styleEditsSinceOpened(graph: SceneGraph): StyleEdits {
  const edits: StyleEdits = { changed: [], deleted: [] }
  for (const [id, before] of archiveBaseline(graph)?.before ?? []) {
    if (before.sharedStyleType === null) continue
    const style = graph.getNode(id)
    if (!style) edits.deleted.push(before)
    else if (!isEqual(valuesOf(before), valuesOf(style))) edits.changed.push(style)
  }
  return edits
}

/** Brings `nodes` of `graph` up to the edited styles they use, and off the deleted ones. */
function follow(graph: SceneGraph, edits: StyleEdits, nodes: readonly SceneNode[]): void {
  const texts = new Set<string>()
  const update: LayerUpdate = (node, changes, inInstance) => {
    const same = Object.entries(changes).every(([key, value]) =>
      isEqual(Reflect.get(node, key), value)
    )
    if (same) return
    applyLayerChanges(graph, node.id, changes, {}, !inInstance)
    if (node.type === 'TEXT') texts.add(node.id)
  }
  for (const style of edits.changed) {
    const { sharedStyleType: type } = style
    const current = type && graph.getSharedStyleNode(style.source.id ?? '', type)
    if (current) restyleUsers(graph, current, update, nodes)
  }
  for (const style of edits.deleted) releaseUsers(graph, style, update, nodes)
  if (texts.size > 0) graph.withLayoutMutations(() => layOutChangedLayers(graph, texts))
}

/** A layer loaded after a style edit: the values its file saved, and the ones the edit gave it. */
interface FollowedLayer {
  saved: Partial<SceneNode>
  given: Partial<SceneNode>
}

interface FollowState {
  /** The styles' values the layers were last brought up to. */
  values: unknown
  /** The loaded layers looked at, and those of them that use an edited style. */
  seen: Set<string>
  layers: Map<string, FollowedLayer>
}

const states = new WeakMap<SceneGraph, FollowState>()

/**
 * Brings layers a page loaded from the opened file after its styles were edited up to those
 * styles, as the file still gives them the values and styles it saved. No undo step holds them,
 * as they were not there when the style changed, so an undo or redo that moves the styles calls
 * this again and they follow it back.
 */
export function followStyleEdits(graph: SceneGraph): void {
  const loaded = archiveBaseline(graph)?.loadedAfterEdits
  if (!loaded || loaded.size === 0) return
  const edits = styleEditsSinceOpened(graph)
  const styles = [...edits.changed, ...edits.deleted]
  let state = states.get(graph)
  if (styles.length === 0 && !state) return
  const values = [
    edits.changed.map((style) => [style.id, structuredClone(valuesOf(style))]),
    edits.deleted.map((style) => style.id)
  ]
  state ??= { values: [[], []], seen: new Set(), layers: new Map() }
  states.set(graph, state)
  const { seen, layers } = state
  const moved = !isEqual(values, state.values)
  state.values = values
  graph.runOutsideEdits(() => {
    if (moved) restoreFollowed(graph, layers)
    const edited = new Set(styles.map((style) => style.source.id))
    const before = new Map<string, SceneNode>()
    for (const id of loaded) {
      if (layers.has(id) || (!moved && seen.has(id))) continue
      seen.add(id)
      const node = graph.getNode(id)
      if (node && referencedStyleIds(node).some((styleId) => edited.has(styleId)))
        before.set(id, structuredClone(node))
    }
    if (before.size === 0) return
    follow(
      graph,
      edits,
      [...before.keys()].flatMap((id) => graph.getNode(id) ?? [])
    )
    for (const [id, saved] of before) {
      const node = graph.getNode(id)
      if (!node) continue
      const keys = keysOf(saved).filter(
        (key) => key !== 'source' && !isEqual(saved[key], node[key])
      )
      if (keys.length === 0) continue
      layers.set(id, { saved: pick(saved, keys), given: structuredClone(pick(node, keys)) })
    }
  }, graph.cause)
}

/** Gives followed layers their file's values back; one changed since they were given keeps those. */
function restoreFollowed(graph: SceneGraph, layers: Map<string, FollowedLayer>): void {
  for (const [id, { saved, given }] of layers) {
    const node = graph.getNode(id)
    if (!node || !isEqual(pick(node, keysOf(given)), given)) continue
    graph.updateNode(id, structuredClone(saved))
    layers.delete(id)
  }
}

function keysOf(fields: Partial<SceneNode>): (keyof SceneNode)[] {
  return Object.keys(fields) as (keyof SceneNode)[]
}

/** `followStyleEdits` for `target`, a copy of `source` a save read the pages not loaded into. */
export function followStyleEditsInCopy(source: SceneGraph, target: SceneGraph): void {
  const edits = styleEditsSinceOpened(source)
  if (edits.changed.length === 0 && edits.deleted.length === 0) return
  for (const style of edits.deleted) if (target.getNode(style.id)) target.deleteNode(style.id)
  follow(
    target,
    edits,
    [...target.getAllNodes()].filter((node) => !source.getNode(node.id))
  )
}
