import {
  bucketFill,
  deletePixels,
  fillPixels,
  gradientFill,
  type RGBColor
} from '@open-pencil/pixels'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import { ownEditorStore, type EditorStore } from '@/app/editor/active-store'

import { openPicture } from './open'
import { applyRefine } from './refine'
import { editPixels, reportFailure } from './run'
import {
  gradientStops,
  largestTip,
  opacityHolder,
  pictureSettings,
  steppedHardness,
  steppedSize,
  tipOf
} from './settings'
import { dropDrawn, groupOf, pictureMode, shownTool, type PictureMode } from './state'
import { TOOL_GROUPS, isPaintingTool, type PictureTool } from './tools'
import { commitTransform } from './transform'

/** Takes a tool. Pixels still lifted are put down where they are. */
export function pickTool(mode: PictureMode, tool: PictureTool): void {
  commitTransform(mode)
  if (mode.refine) void applyRefine(mode)
  mode.settle?.()
  dropDrawn(mode)
  mode.tool = tool
  mode.shownTools.set(groupOf(tool), tool)
}

/** Takes the tool a group shows, or with `next` the one after it. */
export function pickGroup(mode: PictureMode, group: number, next = false): void {
  const { tools } = TOOL_GROUPS[group]
  const shown = shownTool(mode, group)
  const active = tools.includes(mode.tool)
  pickTool(mode, next && active ? tools[(tools.indexOf(shown) + 1) % tools.length] : shown)
}

export function stepSize(mode: PictureMode, direction: 1 | -1): void {
  const tip = tipOf(mode.tool)
  if (tip) tip.size = Math.min(steppedSize(tip.size, direction), largestTip(mode.tool))
}

export function stepHardness(mode: PictureMode, direction: 1 | -1): void {
  if (!isPaintingTool(mode.tool) || mode.tool === 'pencil') return
  const tool = pictureSettings[mode.tool]
  tool.hardness = steppedHardness(tool.hardness, direction)
}

export function setOpacity(mode: PictureMode, opacity: number): void {
  const holder = opacityHolder(mode.tool)
  if (holder) holder.opacity = opacity
}

const isInside = ({ x, y }: Vector, { width, height }: { width: number; height: number }) =>
  x >= 0 && y >= 0 && x < width && y < height

export function bucketAt(mode: PictureMode, point: Vector): void {
  if (!mode.session || !isInside(point, mode.session)) return
  const { opacity, tolerance, contiguous, soft } = pictureSettings.bucket
  const color = pictureSettings.front
  void editPixels(mode, 'Fill', (grid, selection) =>
    bucketFill(
      grid,
      point.x,
      point.y,
      { color, opacity },
      { tolerance, contiguous, soft, selection }
    )
  )
}

export function drawGradient(mode: PictureMode, from: Vector, to: Vector): void {
  const { shape, opacity } = pictureSettings.gradient
  const stops = gradientStops()
  void editPixels(mode, 'Gradient', (grid, selection) =>
    gradientFill(grid, { shape, from, to, stops, opacity }, selection)
  )
}

export function fillSelection(mode: PictureMode, color: RGBColor): void {
  commitTransform(mode)
  void editPixels(mode, 'Fill', (grid, selection) =>
    fillPixels(grid, { color, opacity: 1 }, selection)
  )
}

export function deleteSelectedPixels(mode: PictureMode): void {
  commitTransform(mode)
  void editPixels(mode, 'Delete pixels', deletePixels)
}

/** Copies the selected pixels, or all, to a layer of their own, and goes on painting there. */
export async function copyToLayer(target: EditorStore): Promise<void> {
  const store = ownEditorStore(target)
  const mode = pictureMode(store)
  if (!mode.session || mode.opening) return
  commitTransform(mode)
  let id: string
  // The new layer is selected at once, which must not end the picture before the new one is open.
  mode.opening = true
  try {
    id = await store.pictures.copyToNewLayer()
  } catch (error) {
    reportFailure(error)
    return
  } finally {
    mode.opening = false
  }
  await openPicture(store, id)
}
