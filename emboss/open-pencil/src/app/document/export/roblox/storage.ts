import { useStorage, type StorageLike } from '@vueuse/core'
import * as v from 'valibot'

import { IS_BROWSER } from '@open-pencil/core/constants'
import type { SceneGraph } from '@open-pencil/scene-graph'

/** What was typed for one screen's pictures. */
export interface KeptNumbers {
  text: string
  /** The pictures that had no number in it, whose names may stand there alone. */
  missing: readonly string[]
}

/** What was typed for each screen, the one typed in last at the end. */
const STORAGE_KEY = 'open-pencil:roblox-picture-numbers'
/** Many games' worth, and far below what a browser lets an app keep. */
const MOST_SCREENS = 100
const LONGEST_TEXT = 50_000
/** GUID sessions 0 and 1 name the document in every file Figma writes, so they tell none apart. */
const FIRST_OWN_SESSION = 2

const screensSchema = v.array(
  v.object({
    screen: v.string(),
    text: v.pipe(v.string(), v.maxLength(LONGEST_TEXT)),
    missing: v.array(v.string())
  })
)
type Screens = v.InferOutput<typeof screensSchema>
const storedScreensSchema = v.pipe(v.string(), v.parseJson(), screensSchema)

/**
 * Names a screen for longer than its document is open. Both ids are in its `.fig` and in its
 * recovery copy; where the document's says nothing, the screen's name tells it from another file's.
 */
export function screenKey(graph: SceneGraph, nodeId: string): string {
  const own = Number(graph.rootId.split(':', 1)[0]) >= FIRST_OWN_SESSION
  const name = own ? null : (graph.getNode(nodeId)?.name ?? '')
  return JSON.stringify([graph.rootId, nodeId, name])
}

/**
 * The numbers typed for each screen, kept on this computer, or in `storage`. A private window or
 * blocked site data may keep nothing, and a full storage no more.
 */
export function useKeptNumbers(storage?: StorageLike) {
  let failures = 0
  const screens = useStorage<Screens>(STORAGE_KEY, [], storage, {
    flush: 'sync',
    shallow: true,
    writeDefaults: false,
    serializer: {
      read: (raw) => {
        const result = v.safeParse(storedScreensSchema, raw)
        return result.success ? result.output : []
      },
      write: JSON.stringify
    },
    onError: (error) => {
      failures += 1
      console.warn('[Roblox] Could not keep the picture numbers:', error)
    }
  })
  const available = (storage !== undefined || IS_BROWSER) && failures === 0

  return {
    of: (screen: string): KeptNumbers | null =>
      screens.value.find((kept) => kept.screen === screen) ?? null,
    /**
     * Keeps what was typed for a screen, or forgets it with null. Returns whether it is kept:
     * where it is not, it lasts only as long as the document stays open.
     */
    keep(screen: string, numbers: KeptNumbers | null): boolean {
      const others = screens.value.filter((kept) => kept.screen !== screen)
      const fits = numbers !== null && numbers.text.length <= LONGEST_TEXT
      const own = fits ? [{ screen, text: numbers.text, missing: [...numbers.missing] }] : []
      const before = failures
      screens.value = [...others, ...own].slice(-MOST_SCREENS)
      return available && failures === before && (numbers === null || fits)
    }
  }
}
