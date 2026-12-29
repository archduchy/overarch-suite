import { detectPlatform } from '@tanstack/hotkeys'
import { useEventListener } from '@vueuse/core'

import { gridNudge, resolveEditorProfile } from '@open-pencil/core'
import type { Editor } from '@open-pencil/core'
import type { Vector } from '@open-pencil/scene-graph/primitives'
import { randomHex } from '@open-pencil/std/random'

import type { OpenOverlays } from '#vue/lifecycle/overlays'
import { resizeSelectionBy } from '#vue/shared/input/resize/step'

import { focusedIsland, isEditing } from './focus'
import { overlayHoldsKeys } from './overlays'
import { isReservedModShortcut } from './reserved'

const NUDGE_DELTAS: Partial<Record<string, [number, number]>> = {
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0]
}

/** The top-left corner on the canvas of the selected layers a nudge moves: the unlocked ones. */
function selectionOrigin(store: Editor): Vector {
  let x = Infinity
  let y = Infinity
  for (const id of store.state.selectedIds) {
    if (store.graph.getNode(id)?.locked) continue
    const position = store.graph.getAbsolutePosition(id)
    x = Math.min(x, position.x)
    y = Math.min(y, position.y)
  }
  return { x, y }
}

/** How long the resizing arrows may pause and still make one undo step, as nudges do. */
const RESIZE_RUN_PAUSE = 300

/**
 * Names the undo step an arrow key resizes in: a held key and keys close together share one, while
 * the selection stays the same. The first repeat of a held key comes later than the pause allows,
 * so a repeat always goes on with the step its press began.
 */
function createResizeRuns() {
  let run = { key: '', selection: '', at: -Infinity }
  return (e: KeyboardEvent, store: Editor): string => {
    const at = performance.now()
    const selection = [...store.state.selectedIds].join(',')
    const goesOn = run.selection === selection && (e.repeat || at - run.at <= RESIZE_RUN_PAUSE)
    run = { key: goesOn ? run.key : `resize:${randomHex(8)}`, selection, at }
    return run.key
  }
}

/** Mod held alone or with Shift: Command on a Mac, Control elsewhere. */
function resizesByArrows(e: KeyboardEvent): boolean {
  if (e.altKey) return false
  return detectPlatform() === 'mac' ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey
}

/**
 * Mod+arrow makes the selection larger to the right or down and smaller to the left or up, by the
 * nudge amounts. A control that took the key, such as a focused slider, keeps it, and so do the
 * points of a path being edited.
 */
function resizeByArrow(
  e: KeyboardEvent,
  store: Editor,
  [x, y]: readonly [number, number],
  runKey: ReturnType<typeof createResizeRuns>
) {
  if (e.defaultPrevented || store.state.nodeEditState || store.state.penState) return
  e.preventDefault()
  if (resolveEditorProfile(store.state).layerEdits !== 'all') {
    store.reportRefusedEdit()
    return
  }
  const { small, big } = store.state.nudgeAmounts
  const step = e.shiftKey ? big : small
  resizeSelectionBy(store, { x: x * step, y: y * step }, runKey(e, store))
}

/**
 * Arrow keys move the selection: by the small nudge, the big one with Shift, or onto the profile's snap grid.
 * With Mod they resize it instead.
 * `heldBack` says when the host keeps the keys, as for another editor on the page.
 */
export function bindNudgeKeys(
  store: Editor,
  overlays: OpenOverlays | undefined,
  heldBack: (event: KeyboardEvent) => boolean = () => false
) {
  const resizeRun = createResizeRuns()
  useEventListener(window, 'keydown', (e: KeyboardEvent) => {
    if (isEditing(e) || store.state.editingTextId || heldBack(e)) return
    // The browser's own action for a key the editor reserves stays stopped, a preview's included.
    if (isReservedModShortcut(e)) e.preventDefault()
    // A preview runs the design; only the keys that leave it work there. Layers that may not
    // change, as in a read-only document, stay where they are.
    const profile = resolveEditorProfile(store.state)
    if (profile.shortcuts === 'view') return
    const resizes = resizesByArrows(e)
    if ((!resizes && (e.metaKey || e.ctrlKey || e.altKey)) || focusedIsland()) return

    const delta = NUDGE_DELTAS[e.code]
    if (!delta || store.state.selectedIds.size === 0) return
    if (overlayHoldsKeys(e, overlays)) return
    if (resizes) {
      resizeByArrow(e, store, delta, resizeRun)
      return
    }
    if (profile.layerEdits === 'none') {
      store.reportRefusedEdit()
      return
    }

    const [x, y] = delta
    if (e.shiftKey && profile.snapGrid > 1) {
      const nudge = gridNudge(selectionOrigin(store), { x, y }, profile.snapGrid)
      store.nudgeSelected(nudge.x, nudge.y)
    } else {
      const { small, big } = store.state.nudgeAmounts
      const step = e.shiftKey ? big : small
      store.nudgeSelected(x * step, y * step)
    }
    e.preventDefault()
  })
}
