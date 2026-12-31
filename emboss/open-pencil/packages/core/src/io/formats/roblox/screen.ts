import { strToU8, zipSync, type Zippable } from 'fflate'

import type { CanvasKit } from '@open-pencil/canvaskit'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { getAxisAlignedWorldBounds } from '@open-pencil/scene-graph/coordinate'
import { isLayerContainer } from '@open-pencil/scene-graph/node-defaults'

import { withOffscreenRenderer } from '#core/canvas/renderer/offscreen'
import { getCanvasKit } from '#core/canvaskit'
import { fileName } from '#core/io/file-names'
import { exportBounds } from '#core/io/formats/raster'
import { withTextShaper } from '#core/io/shaping'
import { graphInSRGB } from '#core/io/srgb'
import { extractExportGraph } from '#core/io/subgraph'
import type { ExportUpload } from '#core/io/types'
import { installTextInkMeasurer, type TextInkMeasurer } from '#core/text/ink'
import { prepareGraphFonts } from '#core/text/prepare'

import { layerObjects } from './convert/layers'
import { ExportNotes } from './convert/notes'
import { holderFor } from './convert/objects'
import { rectOf, sameRect } from './convert/place'
import { findScenery } from './convert/scenery'
import { FILLER_FILE, fillerScript } from './file/filler'
import { screenJSON } from './file/manifest'
import { nameObjects, screenItem } from './file/model'
import { readMeText } from './file/readme'
import { modelXML } from './file/xml'
import { nothingShown } from './nothing'
import { PictureBook } from './pictures/render'
import { robloxSettings } from './settings'
import type {
  RobloxDoubling,
  RobloxExportOptions,
  RobloxFontSwap,
  RobloxNote,
  RobloxObject,
  RobloxPicture
} from './types'

/** A screen made ready for Roblox, before it is written to files. */
export interface RobloxScreen {
  /** The screen's name as files and Studio show it. */
  name: string
  /** The outermost object, the design's whole screen. */
  root: RobloxObject
  pictures: RobloxPicture[]
  swaps: RobloxFontSwap[]
  notes: RobloxNote[]
  doubling: RobloxDoubling
}

/** How long pictures are drawn before the app gets a turn. */
const LONGEST_TURN_MS = 40

/**
 * Runs `job` with text measured by `measurer`, handing it a function that gives the app a turn now
 * and then. During a turn the measurer is out, so the editor measures its own text by its own.
 */
async function inTurns<T>(
  measurer: TextInkMeasurer,
  signal: AbortSignal | undefined,
  job: (pause: () => Promise<void>) => Promise<T>
): Promise<T> {
  let started = performance.now()
  let uninstall = installTextInkMeasurer(measurer)
  const pause = async () => {
    signal?.throwIfAborted()
    if (performance.now() - started < LONGEST_TURN_MS) return
    uninstall()
    await new Promise((resolve) => {
      setTimeout(resolve, 0)
    })
    uninstall = installTextInkMeasurer(measurer)
    started = performance.now()
  }
  try {
    return await job(pause)
  } finally {
    uninstall()
  }
}

/** A copy of the layer alone on its page, upright at the page's origin. */
function ownCopy(source: SceneGraph, nodeId: string) {
  const { graph, pageId } = extractExportGraph(source, { scope: 'selection', nodeIds: [nodeId] })
  const page = pageId ? graph.getNode(pageId) : undefined
  const node = graph.getNode(nodeId)
  if (!page || !node || node.type === 'CANVAS') return null
  const holder = node.parentId ? graph.getNode(node.parentId) : undefined
  if (holder && holder !== page) holder.childIds = holder.childIds.filter((id) => id !== nodeId)
  page.childIds = [nodeId]
  Object.assign(node, {
    parentId: page.id,
    x: 0,
    y: 0,
    rotation: 0,
    skew: 0,
    flipX: false,
    flipY: false,
    opacity: 1,
    visible: true,
    blendMode: 'NORMAL',
    isMask: false
  } satisfies Partial<SceneNode>)
  graph.clearAbsPosCache()
  return { graph, page, node }
}

/** The layer's objects as one frame the size of the screen. */
function screenObject(graph: SceneGraph, node: SceneNode, made: RobloxObject[]): RobloxObject {
  const box = isLayerContainer(node) ? getAxisAlignedWorldBounds(node, graph) : null
  const bounds = exportBounds(graph, [node.id])
  const usable = box && box.width > 0 && box.height > 0 ? box : bounds && rectOf(bounds)
  const bareGroup =
    node.type === 'GROUP' &&
    made.every(({ children, picture, text }) => children.length === 0 && !picture && !text)
  if (!usable || bareGroup) throw nothingShown(graph, node)
  const own = made.findIndex(
    ({ className, role, nodeId, rotation, box: other }) =>
      role === 'box' &&
      // What stays while a frame scrolls has to lie beside it.
      className !== 'ScrollingFrame' &&
      nodeId === node.id &&
      rotation === 0 &&
      sameRect(other, usable)
  )
  // A lone shape is put inside the screen, so the screen itself stays a plain frame.
  if (own === -1 || !isLayerContainer(node))
    return {
      ...holderFor(node, usable),
      role: 'screen',
      children: made,
      settings: { sizes: robloxSettings(node).sizes, anchor: robloxSettings(node).anchor }
    }
  const screen: RobloxObject = { ...made[own], role: 'screen' }
  screen.children = [...made.slice(0, own), ...screen.children, ...made.slice(own + 1)]
  // Roblox would put a picture laid behind the screen into its list.
  if (made.length > 1) screen.list = undefined
  return screen
}

/**
 * One layer, usually a frame, as Roblox objects and pictures. The document is only read: all of
 * it happens on a copy, drawn by a renderer of its own.
 */
export async function convertScreen(
  source: SceneGraph,
  nodeId: string,
  { text = 'text', background = 'parts', scale = 2, signal }: RobloxExportOptions = {},
  canvasKit?: CanvasKit
): Promise<RobloxScreen> {
  const { graph: inSRGB } = await graphInSRGB(source)
  const copy = ownCopy(inSRGB, nodeId)
  if (!copy) throw new Error('Choose a layer to export for Roblox')
  const { graph, page, node } = copy
  const ck = canvasKit ?? (await getCanvasKit())
  await prepareGraphFonts(graph, [node.id])
  const screen = await withOffscreenRenderer(ck, async (renderer) => {
    await renderer.prepareForExport(graph, page.id, [node.id])
    return withTextShaper(ck, (shape) =>
      inTurns(
        (layer) => renderer.measureTextInk(layer),
        signal,
        async (pause) => {
          const book = new PictureBook(ck, renderer, graph, page.id, node, scale)
          const notes = new ExportNotes()
          const scenery = background === 'one' ? findScenery(graph, node) : null
          const context = { graph, book, notes, textMode: text, shape, scenery, pause }
          const made = await layerObjects(context, node, { clips: [], opacity: 1 })
          const root = screenObject(graph, node, made)
          nameObjects([root])
          return {
            name: root.name,
            root,
            pictures: book.pictures,
            swaps: notes.swaps,
            notes: notes.notes,
            doubling: book.doubling
          }
        }
      )
    )
  })
  if (!screen) throw new Error('Pictures cannot be drawn here')
  return screen
}

/** The pictures a published game needs uploaded, without those whose ids are known. */
export function uploadsOf(
  { pictures }: Pick<RobloxScreen, 'pictures'>,
  pictureIds?: ReadonlyMap<string, string>
): ExportUpload[] {
  return pictures
    .filter(({ name }) => !pictureIds?.has(name))
    .map(({ name, width, height, why, layers }) => ({ name, width, height, why, layers }))
}

/** The screen's `.rbxmx`, with the pictures' ids where they are known. */
export function robloxModel(
  screen: RobloxScreen,
  pictureIds?: ReadonlyMap<string, string>
): string {
  return modelXML(screenItem(screen.root, { pictureIds }))
}

export function robloxModelName(screen: Pick<RobloxScreen, 'name'>): string {
  return fileName(screen.name, { tail: '.rbxmx', fallback: 'Screen' })
}

/** The files of an export by their path in its folder. */
export function robloxFiles(
  screen: RobloxScreen,
  pictureIds?: ReadonlyMap<string, string>
): Record<string, Uint8Array> {
  const { pictures, swaps, notes, root } = screen
  const model = robloxModelName(screen)
  const withIds = pictures.filter(({ name }) => pictureIds?.has(name)).length
  return {
    [model]: strToU8(robloxModel(screen, pictureIds)),
    ...Object.fromEntries(pictures.map(({ file, bytes }) => [`pictures/${file}`, bytes])),
    'screen.json': strToU8(screenJSON(root, pictures, notes)),
    'Read me.txt': strToU8(
      readMeText({
        model,
        pictures: pictures.length,
        withIds,
        swaps
      })
    ),
    ...(withIds < pictures.length && {
      [FILLER_FILE]: strToU8(fillerScript(screen.name, pictures, pictureIds))
    })
  }
}

/** The export as one zip archive. */
export function robloxArchive(
  screen: RobloxScreen,
  pictureIds?: ReadonlyMap<string, string>
): Uint8Array {
  const files: Zippable = {}
  for (const [path, bytes] of Object.entries(robloxFiles(screen, pictureIds)))
    // A PNG is packed already.
    files[path] = [bytes, { level: path.endsWith('.png') ? 0 : 6 }]
  return zipSync(files)
}
