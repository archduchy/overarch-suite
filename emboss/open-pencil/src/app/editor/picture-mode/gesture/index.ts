import { usesColor, type PictureTool } from '../tools'
import { startBucket, startGradient, startPicking } from './color'
import { startTrace } from './edge'
import { startLine } from './lines'
import { startPainting } from './paint'
import { startQuick } from './quick'
import { startBox, startCorner, startLasso, startWand } from './select'
import { startChange, startMove } from './transform'
import type { StartGesture } from './types'

export type { Gesture, Keys, Press } from './types'

const STARTS: Partial<Record<PictureTool, StartGesture>> = {
  move: startMove,
  rectangle: startBox,
  ellipse: startBox,
  lasso: startLasso,
  polygon: startCorner,
  edge: startTrace,
  wand: startWand,
  range: startWand,
  quick: startQuick,
  brush: startPainting,
  pencil: startPainting,
  eraser: startPainting,
  bucket: startBucket,
  gradient: startGradient,
  eyedropper: startPicking
}

/** What a press on the picture starts; null when it is over at once, or does nothing. */
export const startGesture: StartGesture = (press) => {
  const { mode, keys } = press
  if (mode.busy) return null
  mode.settle?.()
  if (mode.transform) return startChange(press)
  if (mode.lines) return startLine(press)
  if (mode.refine) return null
  if (keys.alt && usesColor(mode.tool)) return startPicking(press)
  return STARTS[mode.tool]?.(press) ?? null
}

/** Whether a press with Alt picks a color here. */
export const picksColor = (tool: PictureTool, alt: boolean): boolean =>
  tool === 'eyedropper' || (alt && usesColor(tool))
