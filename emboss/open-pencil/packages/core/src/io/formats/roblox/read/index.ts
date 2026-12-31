import { isBinaryModel, readModelBinary } from './binary'
import { isBox, readScreen, steps, type ReadScreen, type ScreenSize } from './design'
import { readListedScreen } from './json'
import type { ReadObject } from './objects'
import { readModelXML } from './xml'

export { addReadLayers } from './layers'
export type { ReadLayer, ReadScreen, ScreenSize } from './design'

type Path = { name: string; nth: number }[]

interface FoundScreen {
  object: ReadObject
  path: Path
}

const SCREEN_CLASSES = new Set(['ScreenGui', 'SurfaceGui', 'BillboardGui'])
const MOST_LISTED = 40
/** The height of Roblox's own bar, which a screen starts below unless it says otherwise. */
export const TOP_BAR = 58
export const PLAIN_SCREEN: ScreenSize = { width: 1920, height: 1080, topBar: TOP_BAR }

function* screensIn(objects: readonly ReadObject[]): Generator<FoundScreen> {
  // A list of its own, as a place's tree may be deeper than calls nest.
  const waiting: FoundScreen[] = steps(objects)
    .map(({ child, step }) => ({ object: child, path: [step] }))
    .toReversed()
  for (let found = waiting.pop(); found; found = waiting.pop()) {
    if (SCREEN_CLASSES.has(found.object.className)) yield found
    const { path } = found
    for (const { child, step } of steps(found.object.children).toReversed())
      waiting.push({ object: child, path: [...path, step] })
  }
}

const pathText = (path: Path) => path.map(({ name }) => name).join('/')

function chosenScreen(objects: readonly ReadObject[], wanted: string | undefined): FoundScreen {
  const screens = [...screensIn(objects)]
  const candidates =
    screens.length > 0
      ? screens
      : steps(objects)
          .filter(({ child }) => isBox(child))
          .map(({ child, step }) => ({ object: child, path: [step] }))
  if (candidates.length === 0) throw new Error('The file has no ScreenGui and no Frame to open')
  const list = () => {
    const names = candidates.slice(0, MOST_LISTED).map(({ path }) => pathText(path))
    const more =
      candidates.length > MOST_LISTED ? `, and ${candidates.length - MOST_LISTED} more` : ''
    return names.join(', ') + more
  }
  const matching =
    wanted === undefined
      ? candidates
      : candidates.filter(({ object, path }) => object.name === wanted || pathText(path) === wanted)
  if (matching.length === 1) return matching[0]
  if (matching.length === 0)
    throw new Error(`The file has no screen "${wanted}". It has: ${list()}`)
  throw new Error(`Say which screen to open, by its name or its path. The file has: ${list()}`)
}

export interface RobloxSource {
  /** A file's bytes, or a list of objects as text. */
  data: Uint8Array | string
  /** The screen's name or path, where the source has several. */
  screen?: string
  size?: Partial<ScreenSize>
}

/** The objects of a Roblox file, whichever way it is saved. */
export async function readRobloxObjects(data: Uint8Array | string): Promise<ReadObject[]> {
  if (typeof data === 'string') return readModelXML(data)
  return isBinaryModel(data) ? readModelBinary(data) : readModelXML(new TextDecoder().decode(data))
}

/** Reads a screen of a `.rbxmx`, `.rbxm`, `.rbxlx`, or `.rbxl` file, or of a list as JSON. */
export async function readRobloxScreen({ data, screen, size }: RobloxSource): Promise<ReadScreen> {
  const text =
    typeof data === 'string' || isBinaryModel(data) ? null : new TextDecoder().decode(data)
  const source = typeof data === 'string' ? data : text
  if (source !== null && /^\uFEFF?\s*[[{]/.test(source)) {
    const listed = readListedScreen(source.replace(/^\uFEFF/, ''))
    return readScreen(
      { object: listed.screen, path: listed.path },
      { ...PLAIN_SCREEN, ...listed.size, ...size }
    )
  }
  const objects = await readRobloxObjects(source ?? data)
  return readScreen(chosenScreen(objects, screen), { ...PLAIN_SCREEN, ...size })
}
