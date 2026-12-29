import { SECOND_MS } from '@open-pencil/std/timing'

import type { TypedFrontmatter } from '#core/specs'

/** How long whoever types may pause. They may be gone after that. */
const LONGEST_PAUSE_MS = 30 * SECOND_MS

/**
 * What others type into the front matter of a DESIGN.md. Their own apps import it once they are
 * done, so the block is left alone until then. Someone may leave in the middle: after a while
 * `released` hears that the block may be written again, with what they typed in it.
 */
export function createTypedFrontmatter(released: () => void, longestPauseMs = LONGEST_PAUSE_MS) {
  /** Each block without what they typed, and when they last did. */
  const blocks = new Map<string, { baseline: string; at: number }>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let due = Infinity

  function releaseAt(at: number) {
    if (at >= due) return
    clearTimeout(timer)
    due = at
    timer = setTimeout(() => {
      due = Infinity
      released()
    }, at - performance.now())
  }

  const typed: TypedFrontmatter = {
    baselineOf: (layerId) => blocks.get(layerId)?.baseline,
    isAwaited(layerId, isTyped) {
      const block = blocks.get(layerId)
      if (!block) return false
      if (!isTyped) {
        blocks.delete(layerId)
        return false
      }
      const until = block.at + longestPauseMs
      if (until <= performance.now()) return false
      releaseAt(until)
      return true
    }
  }

  return {
    ...typed,
    /** Someone else is about to change a block. */
    note(layerId: string, source: string) {
      const baseline = blocks.get(layerId)?.baseline ?? source
      blocks.set(layerId, { baseline, at: performance.now() })
    },
    /** A block was written again, with what was typed into it over `baseline`. */
    written(layerId: string, baseline: string) {
      const block = blocks.get(layerId)
      if (block) block.baseline = baseline
    },
    /** The person here goes on with a block: what it was before others typed, if they did. */
    take(layerId: string): string | undefined {
      const block = blocks.get(layerId)
      blocks.delete(layerId)
      return block?.baseline
    },
    /** The blocks others typed into. */
    layers: (): ReadonlySet<string> => new Set(blocks.keys()),
    clear() {
      blocks.clear()
      clearTimeout(timer)
      due = Infinity
    }
  }
}
