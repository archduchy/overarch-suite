import type { StorageLike } from '@vueuse/core'
import { computed, shallowRef } from 'vue'

import type { SceneGraph } from '@open-pencil/scene-graph'

import { namesNotIn, withNames, type MadeScreen } from './save'
import { screenKey, useKeptNumbers, type KeptNumbers } from './storage'

/** What was typed for each screen, by its layer's id, for as long as its document is open. */
const kept = new WeakMap<SceneGraph, Map<string, KeptNumbers>>()

/**
 * The names and numbers of a screen's pictures as the person has them so far. The numbers are
 * copied one at a time, so they outlive the dialog's step, the dialog itself, and the window.
 */
export function usePastedNumbers(storage?: StorageLike) {
  const stored = useKeptNumbers(storage)
  const text = shallowRef('')
  /** Whether what was typed last lasts only as long as its document is open. */
  const passing = shallowRef(false)
  let keep: ((value: string) => void) | null = null

  /** Shows what was typed for this screen, with a line for each picture that has none yet. */
  function open(graph: SceneGraph, nodeId: string, { screen, roblox }: MadeScreen): void {
    const names = screen.pictures.map(({ name }) => name)
    const screens = kept.get(graph) ?? new Map<string, KeptNumbers>()
    kept.set(graph, screens)
    const key = screenKey(graph, nodeId)
    passing.value = false
    keep = (value) => {
      const { ids, unmatched, missing } = roblox.readPictureIds(value, names)
      const typed = { text: value, missing }
      screens.set(nodeId, typed)
      const numbered = ids.size > 0 || unmatched.length > 0
      passing.value = !stored.keep(key, numbered ? typed : null) && numbered
    }
    const before = screens.get(nodeId) ?? stored.of(key)
    // Names another choice of text or background gave, and that never got a number, only clutter.
    const lines = before?.text.split('\n').filter((line) => {
      const name = line.trim()
      return !before.missing.includes(name) || names.includes(name)
    })
    const typed = lines?.join('\n') ?? ''
    text.value = withNames(typed, namesNotIn(typed, names, roblox.readPictureIds))
  }

  const pasted = computed({
    get: () => text.value,
    set: (value: string) => {
      text.value = value
      keep?.(value)
    }
  })
  return { pasted, passing, open }
}
