import type { Component } from 'vue'
import IconBlend from '~icons/lucide/blend'
import IconBrush from '~icons/lucide/brush'
import IconCircleDashed from '~icons/lucide/circle-dashed'
import IconEraser from '~icons/lucide/eraser'
import IconHand from '~icons/lucide/hand'
import IconLasso from '~icons/lucide/lasso'
import IconLassoSelect from '~icons/lucide/lasso-select'
import IconMagnet from '~icons/lucide/magnet'
import IconMove from '~icons/lucide/move'
import IconPaintBucket from '~icons/lucide/paint-bucket'
import IconPaintbrush from '~icons/lucide/paintbrush'
import IconPencil from '~icons/lucide/pencil'
import IconPipette from '~icons/lucide/pipette'
import IconSearch from '~icons/lucide/search'
import IconSquareDashed from '~icons/lucide/square-dashed'
import IconSwatchBook from '~icons/lucide/swatch-book'
import IconWand from '~icons/lucide/wand'

import type { PictureTool } from '@/app/editor/picture-mode/tools'

export const PICTURE_TOOL_ICONS: Readonly<Record<PictureTool, Component>> = {
  move: IconMove,
  rectangle: IconSquareDashed,
  ellipse: IconCircleDashed,
  lasso: IconLasso,
  polygon: IconLassoSelect,
  edge: IconMagnet,
  wand: IconWand,
  range: IconSwatchBook,
  quick: IconPaintbrush,
  brush: IconBrush,
  pencil: IconPencil,
  eraser: IconEraser,
  bucket: IconPaintBucket,
  gradient: IconBlend,
  eyedropper: IconPipette,
  hand: IconHand,
  zoom: IconSearch
}
