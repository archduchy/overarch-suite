import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { getAxisAlignedWorldBounds } from '@open-pencil/scene-graph/coordinate'
import { intersectVisualBounds, type VisualBounds } from '@open-pencil/scene-graph/geometry'

import { boundsOf } from '#core/io/formats/roblox/convert/place'
import { addReadLayers, readRobloxScreen, type ReadLayer } from '#core/io/formats/roblox/read'
import { robloxMark } from '#core/io/formats/roblox/read/layers'
import { robloxModel, type RobloxScreen } from '#core/io/formats/roblox/screen'
import type { RobloxObject } from '#core/io/formats/roblox/types'

import type { RobloxDevice } from './device'

/** An object of the screen where it stands on a device. */
export interface PlacedObject {
  object: RobloxObject
  /** Its layer in the draft. */
  node: SceneNode
  /** What of it shows: none where a frame round it cuts it off or it lies past the screen. */
  shown: VisualBounds | null
}

const placedChildren = (layer: ReadLayer) => layer.children.filter(({ mark }) => mark.place)

/** Whole image, stretched over the box as Roblox does. */
const STRETCHED = { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 }

/** Fills the layers of picture objects with their pictures, which a file only names. */
function addPictures(graph: SceneGraph, object: RobloxObject, layer: ReadLayer): void {
  const { picture, properties, children } = object
  if (picture) {
    graph.images.set(picture.name, picture.bytes)
    const faded = Object.hasOwn(properties, 'ImageTransparency')
      ? properties.ImageTransparency
      : undefined
    layer.props.fills = [
      ...(layer.props.fills ?? []),
      {
        type: 'IMAGE',
        color: { r: 1, g: 1, b: 1, a: 1 },
        opacity: faded?.type === 'float' ? 1 - faded.value : 1,
        visible: true,
        imageHash: picture.name,
        imageScaleMode: 'CROP',
        imageTransform: STRETCHED
      }
    ]
  }
  const layers = placedChildren(layer)
  children.forEach((child, index) => {
    addPictures(graph, child, layers[index])
  })
}

/** The objects with their layers in `graph`, the backmost first. */
function* placedObjects(
  graph: SceneGraph,
  object: RobloxObject,
  node: SceneNode,
  room: VisualBounds
): Generator<PlacedObject> {
  const shown = intersectVisualBounds(boundsOf(getAxisAlignedWorldBounds(node, graph)), room)
  yield { object, node, shown }
  const inside = node.clipsContent ? shown : room
  if (!inside) return
  const layers = node.childIds
    .flatMap((id) => graph.getNode(id) ?? [])
    .filter((child) => robloxMark(child)?.place)
  for (const [index, child] of object.children.entries())
    yield* placedObjects(graph, child, layers[index], inside)
}

/**
 * Puts the exported screen on a device into `holderId`, laid out as Roblox lays out the file: in
 * the area a ScreenGui keeps to, or over the whole screen.
 */
export async function layOutOnDevice(
  graph: SceneGraph,
  holderId: string,
  screen: RobloxScreen,
  device: RobloxDevice,
  whole: boolean
): Promise<PlacedObject[]> {
  const area = whole ? { x: 0, y: 0, ...device.screen } : device.safe
  const { root } = await readRobloxScreen({
    data: robloxModel(screen),
    size: { width: area.width, height: area.height, topBar: 0 }
  })
  const [layer] = placedChildren(root)
  addPictures(graph, screen.root, layer)
  // A ScreenGui draws past its area, up to the edge of the screen.
  root.props.clipsContent = false
  const gui = addReadLayers(graph, holderId, root, { x: area.x, y: area.y })
  const [node] = gui.childIds.flatMap((id) => graph.getNode(id) ?? [])
  const holder = graph.getNode(holderId)
  if (!holder) throw new Error('The preview has no device to lie on')
  const room = boundsOf(getAxisAlignedWorldBounds(holder, graph))
  return [...placedObjects(graph, screen.root, node, room)]
}
