import { onWatcherCleanup, shallowRef, watch, type ShallowRef } from 'vue'

import { pictureStoreOf } from '@open-pencil/core/pixels'
import { isLazyImageName } from '@open-pencil/scene-graph/images'
import { createMutex } from '@open-pencil/std/async'

import type { EditorStore } from '@/app/editor/active-store'

/** A painted picture whose file was not made yet. */
interface Unmade {
  store: NonNullable<ReturnType<typeof pictureStoreOf>>
  name: string
}

/**
 * The file of the picture `name` gives. That of a painted one is made in the background, which
 * takes seconds for a large one; until then the file of its last state stays.
 */
export function usePictureFile(
  store: EditorStore,
  name: () => string | undefined
): Readonly<ShallowRef<Uint8Array | undefined>> {
  const file = shallowRef<Uint8Array>()
  const turns = createMutex()

  function current(): Uint8Array | Unmade | undefined {
    // A shader's frame is drawn again under the same name, and its layer's update bumps the scene.
    void store.state.sceneVersion
    const hash = name()
    if (!hash) return undefined
    const painted = pictureStoreOf(store.graph)
    const state = painted?.get(hash)
    return painted && state && !state.png ? { store: painted, name: hash } : store.getImage(hash)
  }

  async function make(unmade: Unmade, isWanted: () => boolean) {
    await turns
      .run(async () => {
        // While someone paints on, only the last state is worth a file.
        if (isWanted()) await unmade.store.prepare([unmade.name])
      })
      .catch((error: unknown) =>
        console.warn('[Painting] A picture stays without a preview:', error)
      )
    if (isWanted()) file.value = store.getImage(unmade.name)
  }

  let shown: string | undefined
  watch(
    [current, name],
    ([found, hash]) => {
      const before = shown
      shown = hash
      if (!found || found instanceof Uint8Array) {
        file.value = found
        return
      }
      if (!before || !isLazyImageName(before)) file.value = undefined
      let isWanted = true
      onWatcherCleanup(() => (isWanted = false))
      void make(found, () => isWanted)
    },
    { immediate: true }
  )
  return file
}
