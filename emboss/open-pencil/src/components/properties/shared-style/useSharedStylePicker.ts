import { computed } from 'vue'

import { styleLeafName } from '@open-pencil/core'
import type { SceneNode, SharedStyleKind } from '@open-pencil/scene-graph'
import { MIXED } from '@open-pencil/vue/controls/node-props'
import { useSharedStyleBinding } from '@open-pencil/vue/controls/shared-style'
import { useMessages } from '@open-pencil/vue/i18n'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { useEditorStore } from '@/app/editor/active-store'
import { stylePickerItems } from '@/app/editor/styles/picker-items'

export function useSharedStylePicker(kind: SharedStyleKind) {
  const panels = useMessages('panels')
  const store = useEditorStore()
  const binding = useSharedStyleBinding(kind)
  const { active, styleId, styles, libraryStyles, canCreate } = binding
  const visible = computed(
    () =>
      active.value &&
      (canCreate.value ||
        styles.value.length > 0 ||
        libraryStyles.value.length > 0 ||
        styleId.value !== null)
  )
  const libraryIds = computed(() => new Set(libraryStyles.value.map((style) => style.id)))
  const hasStyle = computed(() => styleId.value !== null)
  const selected = computed(() => (typeof styleId.value === 'string' ? styleId.value : undefined))
  /** The file's styles as they are now, by ID, for their previews. */
  const nodes = useSceneComputed(() => {
    void store.state.sceneVersion
    const result = new Map<string, SceneNode>()
    for (const style of styles.value) {
      const node = store.graph.getNode(style.nodeId)
      // The graph changes its layers in place, so a preview gets a copy that differs once it does.
      if (node) result.set(style.id, { ...node })
    }
    return result
  })
  const items = computed(() => stylePickerItems(styles.value, libraryStyles.value))
  /** The style in use, by the last part of its name; null while the selection has none. */
  const current = computed(() => {
    if (styleId.value === null) return null
    if (styleId.value === MIXED) return { name: panels.value.mixed, fullName: panels.value.mixed }
    const id = styleId.value
    const style = styles.value.find((entry) => entry.id === id)
    if (!style) {
      const missing = panels.value.missingStyle({ id })
      return { name: missing, fullName: missing }
    }
    return { name: styleLeafName(style.name), fullName: style.name, node: nodes.value.get(id) }
  })
  function apply(next: string) {
    if (libraryIds.value.has(next)) binding.bindLibrary(next)
    else binding.bind(next)
  }
  return {
    visible,
    hasStyle,
    selected,
    current,
    nodes,
    items,
    apply,
    detach: binding.unbind,
    canCreate,
    create: binding.create
  }
}
