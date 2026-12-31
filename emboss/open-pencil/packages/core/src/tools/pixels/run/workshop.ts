import type { TileGrid } from '@open-pencil/pixels'
import type { SceneGraph } from '@open-pencil/scene-graph'

import { decodePicture } from '#core/pixels/decode'
import { pictureStoreOf } from '#core/pixels/images'
import { ensurePictureStore } from '#core/pixels/open-store'
import { RecipeResults } from '#core/pixels/recipe/results'
import type { PictureState, PictureStore } from '#core/pixels/store'
import { ToolRefusedError } from '#core/tools/schema'

/** Decoded files, so a picture is not decoded again for every call. */
const decoded = new WeakMap<Uint8Array, TileGrid>()

/** The pixels of the picture `name`. They are shared: clone before changing them. */
export async function pixelsNamed(graph: SceneGraph, name: string): Promise<TileGrid> {
  const painted = await pictureStoreOf(graph)?.pixels(name)
  if (painted) return painted
  const bytes = graph.images.get(name)
  if (!bytes) throw new ToolRefusedError('The picture is missing from this document.')
  const known = decoded.get(bytes)
  if (known) return known
  const grid = await decodePicture(bytes, null)
  if (!grid) throw new ToolRefusedError('The picture could not be read.')
  decoded.set(bytes, grid)
  return grid
}

/** Where the pictures of a document are made, which works without an editor too. */
export interface Workshop {
  readonly store: PictureStore
  readonly results: RecipeResults
  /** The state that holds a picture, with its pixels in memory. */
  stateOf: (name: string) => Promise<PictureState>
}

/** Keeps `grid` as a new picture, and its file at hand, until `show` has put it on a layer. */
export async function withNewPicture<T>(
  graph: SceneGraph,
  grid: TileGrid,
  show: (name: string) => T
): Promise<T> {
  const { store } = ensurePictureStore(graph)
  const state = store.add(grid)
  const release = store.reserve([state])
  try {
    await store.prepare([state.name])
    return show(state.name)
  } catch (error) {
    store.forget(state)
    throw error
  } finally {
    release()
  }
}

const workshops = new WeakMap<PictureStore, Workshop>()

export function workshopOf(graph: SceneGraph): Workshop {
  const { store } = ensurePictureStore(graph)
  const known = workshops.get(store)
  if (known) return known
  const stateOf = async (name: string): Promise<PictureState> => {
    const grid = await pixelsNamed(graph, name)
    return store.get(name) ?? store.addOriginal(name, grid)
  }
  // Without workers: a call waits for its answer anyway, and the work goes on in short pieces.
  const workshop = { store, stateOf, results: new RecipeResults(store, () => null, stateOf) }
  workshops.set(store, workshop)
  return workshop
}
