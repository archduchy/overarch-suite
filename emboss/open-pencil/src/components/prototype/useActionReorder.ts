import { isEqual } from 'es-toolkit/predicate'
import { ref, useId, type ComponentPublicInstance } from 'vue'

import type { ActionPath, PrototypeAction } from '@open-pencil/scene-graph/prototype'
import { useFlatReorderDrag, type FlatReorderOperations } from '@open-pencil/vue/shared/drag'

import { blockActions, canMoveAction, nextPlace, placeAfter } from '@/app/editor/prototype/reorder'

type TemplateElement = Element | ComponentPublicInstance | null

/**
 * Moves the actions of one interaction, by dragging their grips or with the arrow keys on them.
 * Every action is a place to drop beside, and every block one to drop into, at its end.
 */
export function useActionReorder(
  actions: () => readonly PrototypeAction[],
  move: (from: ActionPath, to: ActionPath) => ActionPath | undefined
) {
  const scope = useId()
  /** A path as the drag names what is there: of an action, or of a block, one longer. */
  const idOf = (path: ActionPath) => `${scope}/${path.join('.')}`
  /** The path a name stands for, or null for something of another list. */
  const pathOf = (id: string): ActionPath | null =>
    id.startsWith(`${scope}/`)
      ? id
          .slice(scope.length + 1)
          .split('.')
          .map(Number)
      : null
  const endOf = (block: ActionPath): ActionPath => [
    ...block,
    blockActions(actions(), block)?.length ?? 0
  ]

  function operations(source: string, target: string): FlatReorderOperations {
    const from = pathOf(source)
    const over = pathOf(target)
    if (!from || !over) return {}
    if (over.length % 2 === 0) return { combine: canMoveAction(actions(), from, endOf(over)) }
    return {
      'reorder-before': canMoveAction(actions(), from, over),
      'reorder-after': canMoveAction(actions(), from, placeAfter(over))
    }
  }

  const drag = useFlatReorderDrag({
    items: () => [],
    nested: true,
    dragged: '[data-action-head]',
    handle: '[data-action-grip]',
    operations,
    onPlace: (source, target, side) => {
      const from = pathOf(source)
      const over = pathOf(target)
      if (from && over) move(from, side === 'before' ? over : placeAfter(over))
    },
    onCombine: (source, target) => {
      const from = pathOf(source)
      const block = pathOf(target)
      if (from && block) move(from, endOf(block))
    }
  })

  /** The moved action whose grip takes focus once it shows in its new place. */
  const focused = ref<ActionPath | null>(null)

  return {
    setupAction(element: TemplateElement, path: ActionPath): void {
      drag.setupItem(element instanceof HTMLElement ? element : null, () => ({ id: idOf(path) }))
    },
    setupBlock(element: TemplateElement, path: ActionPath): void {
      const block = element instanceof HTMLElement ? element : null
      drag.setupItem(block, () => ({ id: idOf(path) }), { drags: false })
    },
    isDragging: (path: ActionPath) => drag.draggingId.value === idOf(path),
    /** Where a drop would go: beside the action at `path`, or into the block there. */
    dropAt(path: ActionPath): 'before' | 'after' | 'into' | undefined {
      if (drag.instructionTargetId.value !== idOf(path)) return undefined
      const operation = drag.instruction.value?.operation
      if (operation === 'combine') return 'into'
      return operation === 'reorder-before' ? 'before' : 'after'
    },
    /** Whether the action at `path` has anywhere else to go. */
    moves: (path: ActionPath) => path.length > 1 || actions().length > 1,
    /** Moves an action one place up or down, through the blocks on its way. */
    step(path: ActionPath, by: -1 | 1): void {
      const to = nextPlace(actions(), path, by)
      if (to) focused.value = move(path, to) ?? null
    },
    takesFocus: (path: ActionPath) => isEqual(focused.value, path),
    focusTaken(): void {
      focused.value = null
    }
  }
}

export type ActionReorder = ReturnType<typeof useActionReorder>
