import { computed } from 'vue'

import type { SharedStyleKind } from '@open-pencil/scene-graph'
import {
  getSharedStyles,
  sharedStyleRefKey,
  supportsSharedStyle
} from '@open-pencil/scene-graph/shared-styles'

import { useLibraryAssetSource } from '#vue/controls/library-assets/context'
import { useNodeProps } from '#vue/controls/node-props/use'
import { useSceneComputed } from '#vue/internal/scene-computed/use'

/** The list of values a style of each kind keeps; a text always has the values of its style. */
const VALUE_LISTS = {
  fill: 'fills',
  stroke: 'strokes',
  effect: 'effects',
  grid: 'layoutGrids'
} as const

export function useSharedStyleBinding(kind: SharedStyleKind) {
  const { store, nodes, merged, isArrayMixed } = useNodeProps()
  const refKey = sharedStyleRefKey(kind)
  const active = computed(
    () => nodes.value.length > 0 && nodes.value.every((node) => supportsSharedStyle(node, kind))
  )
  const styleId = computed(() => merged(refKey))
  const styles = useSceneComputed(() => {
    void store.state.sceneVersion
    return getSharedStyles(store.graph, kind)
  })
  const library = useLibraryAssetSource()
  /** Styles of the file's libraries it does not hold yet, which applying brings in. */
  const libraryStyles = useSceneComputed(() => {
    void store.state.sceneVersion
    return library?.styles(kind) ?? []
  })
  /** Whether the selection has values to make a style of: the same ones on every layer. */
  const canCreate = computed(() => {
    if (!active.value) return false
    if (kind === 'text') return true
    const list = VALUE_LISTS[kind]
    return nodes.value[0][list].length > 0 && !isArrayMixed(list)
  })
  const nodeIds = () => nodes.value.map((node) => node.id)

  function bind(nextStyleId: string) {
    if (active.value) store.applyStyle(kind, nodeIds(), nextStyleId)
  }

  /**
   * Brings a library style in and applies it. Bringing it in is no step of its own: undoing the
   * style leaves the library's style in the file, as a component placed from it leaves its own.
   */
  function bindLibrary(optionId: string) {
    if (!active.value) return
    const styleId = library?.importStyle(optionId)
    if (styleId) bind(styleId)
  }

  function unbind() {
    if (active.value) store.detachStyle(kind, nodeIds())
  }

  /**
   * Makes a local style of the selection's values and applies it to every selected layer, as one
   * undo step. Returns its ID, or null when `name` is empty or there is nothing to make it of.
   */
  function create(name: string, description = ''): string | null {
    if (!canCreate.value) return null
    const ids = nodeIds()
    return store.createStyle({ kind, name, description, fromNodeId: ids[0], applyTo: ids })
  }

  return {
    kind,
    active,
    styleId,
    styles,
    libraryStyles,
    canCreate,
    bind,
    bindLibrary,
    unbind,
    create
  }
}
