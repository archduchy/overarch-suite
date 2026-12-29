import { onScopeDispose, readonly, shallowRef } from 'vue'

import type {
  RobloxBackgroundMode,
  RobloxDoubling,
  RobloxExportOptions
} from '@open-pencil/core/io/formats/roblox'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { isAbortError } from '@open-pencil/std/errors'

import { makeScreen } from './save'

/** `makeScreen`, of which only the pictures count. */
export type MakePictures = (
  ...screen: Parameters<typeof makeScreen>
) => Promise<{ screen: { pictures: readonly unknown[]; doubling: RobloxDoubling } }>

/** What a screen's pictures would be, one way of making its background. */
export interface PictureCount {
  pictures: number
  /** What twice the size would do for them. */
  doubling: RobloxDoubling
}

/** The pictures a screen makes with a combined background, and with it in parts. */
export type PictureCounts = Record<RobloxBackgroundMode, PictureCount>

/** What a combined background must save to be worth a choice: it gives up moving its parts. */
const CLEAR_SAVING = 5

/** Whether a combined background leaves the person clearly fewer pictures to upload. */
export const offersOneBackground = ({ one, parts }: PictureCounts): boolean =>
  parts.pictures - one.pictures >= CLEAR_SAVING

/** Combined where that is offered and saves half of the pictures, or else separate parts. */
export function startingBackground(counts: PictureCounts): RobloxBackgroundMode {
  const { one, parts } = counts
  return offersOneBackground(counts) && one.pictures * 2 <= parts.pictures ? 'one' : 'parts'
}

type Screen = Required<Pick<RobloxExportOptions, 'text' | 'scale'>> & { nodeId: string }

/**
 * Counts a screen's pictures by making them, both ways and one after the other: converting takes
 * the editor's text measuring for a moment, so nothing else may convert until `stop` is done.
 */
export function usePictureCounts(make: MakePictures = makeScreen) {
  const counts = shallowRef<PictureCounts | null>(null)
  /** The last counts of the same screen, to go by while another choice is counted. */
  const latest = shallowRef<PictureCounts | null>(null)
  const failure = shallowRef<unknown>(null)
  let counted = ''
  let job: AbortController | null = null
  let running: Promise<void> = Promise.resolve()

  async function count(graph: SceneGraph, { nodeId, text, scale }: Screen, signal: AbortSignal) {
    try {
      signal.throwIfAborted()
      const count = async (background: RobloxBackgroundMode): Promise<PictureCount> => {
        const { screen } = await make(graph, nodeId, { text, scale, background, signal })
        return { pictures: screen.pictures.length, doubling: screen.doubling }
      }
      const found = { one: await count('one'), parts: await count('parts') }
      if (signal.aborted) return
      counts.value = found
      latest.value = found
    } catch (error) {
      if (!signal.aborted && !isAbortError(error)) failure.value = error
    }
  }

  function stop(): Promise<void> {
    job?.abort()
    job = null
    return running
  }

  /**
   * Done once nothing is being counted. The better background is known only from the counts; one
   * the person `chose` needs any counts of this screen, which say whether it is offered.
   */
  const settled = (chose = false): Promise<void> => (chose && latest.value ? stop() : running)

  function start(graph: SceneGraph, screen: Screen): void {
    void stop()
    counts.value = null
    failure.value = null
    if (counted !== screen.nodeId) latest.value = null
    counted = screen.nodeId
    const controller = new AbortController()
    job = controller
    running = running.then(() => count(graph, screen, controller.signal))
  }

  onScopeDispose(() => void stop())
  return {
    counts: readonly(counts),
    latest: readonly(latest),
    failure: readonly(failure),
    start,
    stop,
    settled
  }
}
