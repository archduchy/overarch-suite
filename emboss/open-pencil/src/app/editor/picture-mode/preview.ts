import { onScopeDispose, watch } from 'vue'

import type { ViewportTransform } from '@open-pencil/core/geometry'
import type { PictureSession } from '@open-pencil/core/pixels'
import {
  refineKind,
  twoLinesKind,
  workTiles,
  type MaskTile,
  type TileGrid
} from '@open-pencil/pixels'

import { linesProblem } from './lines'
import { isRefined, refineSettings } from './refine'
import { reportFailure } from './run'
import { cutSheet, greySheet, tintSheet, type CutTile } from './sheets'
import type { OpenLines, OpenRefine, PictureMode } from './state'

/** What is being tried out: `what` changes with every setting, `tiles` works some of it out. */
interface Trial {
  readonly what: object
  readonly tiles: (keys: readonly number[], signal: AbortSignal) => Promise<void>
}

/** The first change waits this long, so that a quick drag is not worked out at every step. */
const WAIT_MS = 60

const linesOf = ({ inner, outer }: OpenLines['lines']) => ({
  inner: inner.map((line) => [...line]),
  outer: outer.map((line) => [...line])
})

/** Shows on the picture, for the tiles on the screen, what lines or a better edge would give. */
export function usePicturePreview(mode: PictureMode, view: () => ViewportTransform): void {
  /** By tile: what it was worked out for. */
  const fresh = new Map<number, object>()
  let cut = new Map<number, CutTile>()
  let timer: ReturnType<typeof setTimeout> | undefined
  /** What the lines cut, for as long as they do. */
  let uncut: {
    session: PictureSession
    recipe: PictureSession['recipe']
    picture: TileGrid
  } | null = null
  let running: { what: object; control: AbortController } | null = null

  function linesTrial({ lines, preview }: OpenLines): Trial | null {
    const { session } = mode
    if (!session || !preview || linesProblem(lines)) return null
    const settings = twoLinesKind.check(linesOf(lines))
    mode.sheet ??= cutSheet(session, (key) => cut.get(key))
    return {
      what: lines,
      async tiles(keys, signal) {
        const { recipe } = session
        if (uncut?.session !== session || uncut.recipe !== recipe) {
          uncut = { session, recipe, picture: await session.recipes.uncutPixels() }
        }
        const { picture } = uncut
        await workTiles(
          await mode.workers(),
          twoLinesKind,
          settings,
          { pictures: { picture }, masks: {} },
          keys,
          (key, made) => {
            const tile = made.tile === undefined ? picture.tiles.get(key) : (made.tile ?? undefined)
            cut.set(key, { tile, mask: made.mask ?? null })
            fresh.set(key, lines)
            mode.drawn++
          },
          { signal }
        )
      }
    }
  }

  function refineSheet({ of, made }: OpenRefine) {
    const { session } = mode
    if (of === 'selection' || !session) return tintSheet(made)
    if (session.part === 'mask') return greySheet(made)
    const parts = new Map<number, CutTile>()
    return cutSheet(session, (key) => {
      const [tile, mask] = [session.grid.tiles.get(key), made.tiles.get(key) ?? null]
      const last = parts.get(key)
      if (last && last.tile === tile && last.mask === mask) return last
      const part = { tile, mask }
      parts.set(key, part)
      return part
    })
  }

  function refineTrial(refine: OpenRefine): Trial {
    const { settings, from, made } = refine
    mode.sheet ??= refineSheet(refine)
    const take = (key: number, mask: MaskTile | null | undefined) => {
      const now = mask === undefined ? from.tiles.get(key) : mask
      if (now) made.tiles.set(key, now)
      else made.tiles.delete(key)
      fresh.set(key, settings)
      mode.drawn++
    }
    return {
      what: settings,
      async tiles(keys, signal) {
        if (!isRefined(settings)) {
          for (const key of keys) take(key, undefined)
          return
        }
        await workTiles(
          await mode.workers(),
          refineKind,
          refineSettings(settings),
          { pictures: {}, masks: { mask: from } },
          keys,
          (key, { mask }) => take(key, mask),
          { signal }
        )
      }
    }
  }

  function trial(): Trial | null {
    if (mode.lines) return linesTrial(mode.lines)
    return mode.refine ? refineTrial(mode.refine) : null
  }

  async function work() {
    timer = undefined
    const now = trial()
    if (running) {
      // What is on its way is still wanted when only the view moved; the rest follows after it.
      if (running.what !== now?.what) running.control.abort()
      return
    }
    if (!now) return
    const keys = mode.onScreen().filter((key) => fresh.get(key) !== now.what)
    if (keys.length === 0) return
    const control = new AbortController()
    running = { what: now.what, control }
    try {
      await now.tiles(keys, control.signal)
    } catch (error) {
      reportFailure(error)
      if (!control.signal.aborted) return
    } finally {
      running = null
    }
    schedule()
  }

  function schedule() {
    timer ??= setTimeout(() => void work(), WAIT_MS)
  }

  watch(
    () => {
      const { lines, refine } = mode
      return [mode.session, lines !== null, lines?.preview, refine?.from]
    },
    () => {
      fresh.clear()
      cut = new Map()
      uncut = null
      if (mode.lines || mode.refine) mode.sheet = null
    }
  )
  watch(
    () => {
      const { panX, panY, zoom } = view()
      const { lines, refine } = mode
      return [lines?.lines, lines?.preview, refine?.settings, refine?.from, panX, panY, zoom]
    },
    () => {
      if (mode.lines && linesProblem(mode.lines.lines)) {
        mode.sheet = null
        fresh.clear()
        cut.clear()
      }
      if (mode.lines || mode.refine) schedule()
      else running?.control.abort()
    }
  )
  onScopeDispose(() => {
    clearTimeout(timer)
    running?.control.abort()
  })
}
