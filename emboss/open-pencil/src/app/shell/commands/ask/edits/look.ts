import type { SceneNode } from '@open-pencil/scene-graph'
import { isGeneratedFrame } from '@open-pencil/scene-graph/generated'
import { createDefaultEffect } from '@open-pencil/vue/controls/effects'

import type { EditorStore } from '@/app/editor/active-store'

import { editPicked, type AskOutcome } from './picked'

/** Half see-through: clearly different, and what is behind still shows. */
const SEE_THROUGH = 0.5

/** Layers whose look can be set freely, as the properties panel offers it. */
function takesLook(node: SceneNode): boolean {
  return !isGeneratedFrame(node) && node.type !== 'SLICE' && node.type !== 'CONNECTOR'
}

/** The layer's effects with a shadow that shows, or null when it has one. */
function withShadow({ effects }: SceneNode): SceneNode['effects'] | null {
  const shadows = effects.filter((effect) => effect.type === 'DROP_SHADOW')
  if (shadows.some((effect) => effect.visible)) return null
  // A shadow that was switched off comes back as it was.
  const hidden = shadows.at(0)
  return hidden
    ? effects.map((effect) => (effect === hidden ? { ...effect, visible: true } : effect))
    : [...effects, createDefaultEffect()]
}

/** Puts a soft shadow on every picked layer that has none, as one undo step. */
export function putShadowOn(store: EditorStore, label: string): AskOutcome {
  const takesShadow = (node: SceneNode) => takesLook(node) && node.type !== 'SECTION'
  return editPicked(store, takesShadow, (nodes) => {
    const changes = nodes.flatMap((node) => {
      const effects = withShadow(node)
      return effects ? [{ id: node.id, effects }] : []
    })
    if (changes.length === 0) return 'already'
    store.editTogether(label, () => {
      for (const { id, effects } of changes) store.updateNodeWithUndo(id, { effects }, label)
    })
    return 'done'
  })
}

/** Makes every picked layer half see-through, as one undo step; one paler than that stays. */
export function makeSeeThrough(store: EditorStore, label: string): AskOutcome {
  const takesOpacity = (node: SceneNode) => takesLook(node) && node.type !== 'SECTION'
  return editPicked(store, takesOpacity, (nodes) => {
    const solid = nodes.filter((node) => node.opacity > SEE_THROUGH)
    if (solid.length === 0) return 'already'
    store.editTogether(label, () => {
      for (const { id } of solid) store.updateNodeWithUndo(id, { opacity: SEE_THROUGH }, label)
    })
    return 'done'
  })
}
