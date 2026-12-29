import { isEqual, omitBy, pickBy } from 'es-toolkit'

import type { ExportSetting, ImageFilters, LayoutGrid, SceneNode } from '@open-pencil/scene-graph'
import { colorToHex8 } from '@open-pencil/scene-graph/color'
import { DEFAULT_STROKE_MITER_LIMIT } from '@open-pencil/scene-graph/constants'
import {
  AUTO_LAYOUT_GRID_COUNT,
  DEFAULT_LAYOUT_GRID_COLOR,
  layoutGridAlignment,
  layoutGridCount,
  layoutGridPattern
} from '@open-pencil/scene-graph/layout'

/** A layout guide as `set_properties` and the grid styles' tools take it. */
export interface GridInput {
  pattern: 'GRID' | 'COLUMNS' | 'ROWS'
  size?: number
  count?: number
  gutter?: number
  margin?: number
  align?: 'MIN' | 'CENTER' | 'MAX'
  color?: string
  hidden?: true
}

/** A row of the Export panel as `set_properties` takes it. */
export interface ExportInput {
  format: ExportSetting['format']
  scale?: number
  width?: number
  height?: number
  suffix?: string
}

/** What `set_properties` set on a layer, under the names it takes, without what is at its default. */
export interface LayerPropertiesInput {
  lock_aspect_ratio?: true
  layout_grids?: GridInput[]
  export_settings?: ExportInput[]
  trim_text?: true
  hanging_lists?: true
  miter_limit?: number
  wrap_spread?: true
  first_on_top?: true
  strokes_take_space?: true
  image_rotation?: number
  image_filters?: ImageFilters
}

/** Whether a layer takes layout guides. */
export function takesLayoutGrids({ type }: Pick<SceneNode, 'type'>): boolean {
  return ['FRAME', 'COMPONENT', 'COMPONENT_SET', 'INSTANCE'].includes(type)
}

export function gridInput(grid: LayoutGrid): GridInput {
  const pattern = layoutGridPattern(grid)
  const look = {
    ...(grid.color &&
      !isEqual(grid.color, DEFAULT_LAYOUT_GRID_COLOR) && { color: colorToHex8(grid.color) }),
    ...(grid.visible === false && { hidden: true as const })
  }
  if (pattern === 'GRID') return { pattern, size: grid.sectionSize ?? 10, ...look }
  const align = layoutGridAlignment(grid)
  const count = layoutGridCount(grid)
  return {
    pattern,
    // An Auto count is left out: as many as fit.
    ...(count !== AUTO_LAYOUT_GRID_COUNT && { count }),
    gutter: grid.gutterSize ?? 0,
    margin: grid.offset ?? 0,
    ...(align !== 'STRETCH' && { align, size: grid.sectionSize ?? 0 }),
    ...look
  }
}

export function exportInput({ format, scale, suffix, size }: ExportSetting): ExportInput {
  return {
    format,
    ...(size && { [size.type === 'WIDTH' ? 'width' : 'height']: size.value }),
    ...(!size && scale !== 1 && { scale }),
    ...(suffix && { suffix })
  }
}

/** The value every one of a layer's pictures has, or nothing where they differ. */
function shared<T>(values: readonly T[]): T | undefined {
  return values.every((value) => isEqual(value, values[0])) ? values[0] : undefined
}

function pictureProperties({ fills }: SceneNode): LayerPropertiesInput {
  const pictures = fills.filter((fill) => fill.type === 'IMAGE')
  const rotation = shared(pictures.map((fill) => fill.imageRotation ?? 0))
  const filters = shared(pictures.map((fill) => pickBy(fill.filters ?? {}, Boolean)))
  return {
    ...(rotation && { image_rotation: rotation }),
    ...(filters && Object.keys(filters).length > 0 && { image_filters: filters })
  }
}

/** What `set_properties` could write back to leave the layer as it is, defaults left out. */
export function layerPropertiesInput(node: SceneNode): LayerPropertiesInput {
  const text = node.type === 'TEXT'
  const auto = node.layoutMode !== 'NONE'
  const miter = node.strokeMiterLimit
  const on = {
    lock_aspect_ratio: node.targetAspectRatio !== null,
    trim_text: text && node.leadingTrim !== 'NONE',
    hanging_lists: text && node.hangingList,
    wrap_spread: auto && node.counterAxisAlignContent === 'SPACE_BETWEEN',
    first_on_top: auto && node.itemReverseZIndex,
    strokes_take_space: auto && node.strokesIncludedInLayout
  }
  return {
    ...omitBy(on, (value) => !value),
    ...(takesLayoutGrids(node) &&
      node.layoutGrids.length > 0 && { layout_grids: node.layoutGrids.map(gridInput) }),
    ...(node.exportSettings.length > 0 && {
      export_settings: node.exportSettings.map(exportInput)
    }),
    ...(miter !== DEFAULT_STROKE_MITER_LIMIT && { miter_limit: miter }),
    ...pictureProperties(node)
  } as LayerPropertiesInput
}

/**
 * The entries a call wrote, where one that reads as an entry the list already has is that entry:
 * written back as read, it keeps what `read` does not show, such as an export's color profile.
 */
export function keepKnown<T>(
  written: readonly T[],
  current: readonly T[],
  read: (entry: T) => unknown
): T[] {
  return written.map((entry) => current.find((known) => isEqual(read(known), read(entry))) ?? entry)
}
