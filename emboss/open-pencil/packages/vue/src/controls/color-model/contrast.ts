import { computed, ref, toValue } from 'vue'
import type { MaybeRefOrGetter } from 'vue'

import { layerBackdrop, type BackdropTree } from '@open-pencil/core/lint'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { compositeOver, contrastRatio, convertColor } from '@open-pencil/scene-graph/color'
import type { Color } from '@open-pencil/scene-graph/primitives'

import { useEditor } from '#vue/editor/context'
import { useSceneComputed } from '#vue/internal/scene-computed'

/** WCAG's kinds of content, each with its own thresholds. */
export type ContrastCategory = 'normal' | 'large' | 'graphics'

/** The ratios a category needs; WCAG sets no AAA level for graphics. */
export const CONTRAST_THRESHOLDS: Record<ContrastCategory, { aa: number; aaa: number | null }> = {
  normal: { aa: 4.5, aaa: 7 },
  large: { aa: 3, aaa: 4.5 },
  graphics: { aa: 3, aaa: null }
}

/** Large text is 24px, or 18.66px when bold; a layer that is not text is a graphic. */
export function contrastCategoryOf(
  node: Pick<SceneNode, 'type' | 'fontSize' | 'fontWeight'>
): ContrastCategory {
  if (node.type !== 'TEXT') return 'graphics'
  const large = node.fontSize >= 24 || (node.fontSize >= 18.66 && node.fontWeight >= 700)
  return large ? 'large' : 'normal'
}

function graphTree(graph: SceneGraph): BackdropTree {
  return {
    getParent: (node) => {
      const parentId = graph.getNode(node.id)?.parentId
      return (parentId ? graph.getNode(parentId) : undefined) ?? null
    },
    getChildren: (node) => graph.getChildren(node.id)
  }
}

/**
 * The contrast of a paint on `nodeId` against what is behind the layer, measured in sRGB; null
 * where the background is not one color, such as over a gradient or an image.
 */
export function paintContrast(
  graph: SceneGraph,
  nodeId: string,
  color: Color,
  opacity: number,
  pageColor: Color
): number | null {
  const node = graph.getNode(nodeId)
  if (!node) return null
  const background = layerBackdrop(node, graphTree(graph), pageColor)
  if (!background) return null
  const alpha = color.a * opacity * node.opacity
  const foreground = compositeOver({ ...color, a: 1 }, background, alpha)
  const profile = graph.documentColorSpace
  return contrastRatio(
    convertColor(foreground, profile, 'srgb'),
    convertColor(background, profile, 'srgb')
  )
}

/** The contrast check of the one selected layer's paint; inactive for several layers. */
export function useContrastCheck(
  color: MaybeRefOrGetter<Color>,
  opacity: MaybeRefOrGetter<number>
) {
  const editor = useEditor()
  const node = useSceneComputed(() => {
    const selected = editor.getSelectedNodes()
    return selected.length === 1 ? selected[0] : null
  })
  const ratio = useSceneComputed(() => {
    if (!node.value) return null
    return paintContrast(
      editor.graph,
      node.value.id,
      toValue(color),
      toValue(opacity),
      editor.state.pageColor
    )
  })
  /** The category chosen by hand; null follows the layer. */
  const chosen = ref<ContrastCategory | null>(null)
  const category = computed<ContrastCategory>(
    () => chosen.value ?? (node.value ? contrastCategoryOf(node.value) : 'graphics')
  )
  const thresholds = computed(() => CONTRAST_THRESHOLDS[category.value])

  return {
    active: computed(() => !!node.value),
    ratio,
    category,
    setCategory: (next: ContrastCategory) => (chosen.value = next),
    passesAA: computed(() => (ratio.value ?? 0) >= thresholds.value.aa),
    passesAAA: computed(() => {
      const needed = thresholds.value.aaa
      return needed === null ? null : (ratio.value ?? 0) >= needed
    })
  }
}
