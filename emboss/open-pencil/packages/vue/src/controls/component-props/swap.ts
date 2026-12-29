import { computed, toValue } from 'vue'
import type { MaybeRefOrGetter } from 'vue'

import type { SceneNode } from '@open-pencil/scene-graph'

import {
  instanceSwapOptions,
  mergedComponentPropertyValue
} from '#vue/controls/component-props/model'
import { useEditor } from '#vue/editor/context'
import { useSceneComputed } from '#vue/internal/scene-computed'

const NO_DEFINITION = {
  id: '',
  name: '',
  type: 'INSTANCE_SWAP' as const,
  defaultValue: ''
}

/**
 * The components the given instances can be swapped for, and the swap itself. Options are read
 * only while `listing` holds, as listing walks the whole document.
 */
export function useInstanceSwap(
  instanceIds: MaybeRefOrGetter<readonly string[]>,
  listing: MaybeRefOrGetter<boolean> = true
) {
  const editor = useEditor()
  const instances = useSceneComputed(() =>
    toValue(instanceIds)
      .map((id) => editor.graph.getNode(id))
      .filter((node): node is SceneNode => node?.type === 'INSTANCE')
  )
  const current = computed(() => {
    const value = mergedComponentPropertyValue(
      instances.value.map((instance) => instance.componentId ?? '')
    )
    return typeof value === 'string' ? value : ''
  })
  const components = useSceneComputed(() =>
    toValue(listing)
      ? [...editor.graph.getAllNodes()].filter((node) => node.type === 'COMPONENT')
      : []
  )
  const options = computed(() =>
    toValue(listing)
      ? instanceSwapOptions(
          editor.graph,
          components.value,
          NO_DEFINITION,
          current.value,
          instances.value.flatMap((instance) => (instance.parentId ? [instance.parentId] : []))
        )
      : []
  )
  function swap(componentId: string) {
    editor.swapInstances(
      instances.value.map((instance) => instance.id),
      componentId
    )
  }
  return { current, options, swap }
}
