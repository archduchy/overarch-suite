import { clamp } from 'es-toolkit'
import { reactive } from 'vue'

import type {
  Brush,
  Combine,
  GradientShape,
  GradientStop,
  PaintBlend,
  RGBColor
} from '@open-pencil/pixels'

import { isPaintingTool, type PaintingTool, type PictureTool } from './tools'

export const LARGEST_BRUSH = 5000
export const LARGEST_QUICK_BRUSH = 500

/** How a painting tool draws. Shares go from 0 to 1. */
export interface PaintSettings {
  size: number
  hardness: number
  opacity: number
  flow: number
  smoothing: number
  blend: PaintBlend
  pressureSize: boolean
  pressureOpacity: boolean
  lockAlpha: boolean
}

export interface PictureSettings {
  front: RGBColor
  back: RGBColor
  brush: PaintSettings
  pencil: PaintSettings
  eraser: PaintSettings
  bucket: { opacity: number; tolerance: number; contiguous: boolean; soft: boolean }
  gradient: { opacity: number; shape: GradientShape; fade: boolean; reverse: boolean }
  select: {
    combine: Combine
    soft: boolean
    feather: number
    tolerance: number
    contiguous: boolean
  }
  /** The brush that selects what looks alike, up to its edges. Sizes are in pixels. */
  quick: { size: number; spread: number; tolerance: number; how: 'add' | 'subtract' }
  /** The lasso that keeps to edges: how near to look for one, and how clear it has to be. */
  edge: { width: number; contrast: number; interval: number }
}

const BLACK: RGBColor = [0, 0, 0]
const WHITE: RGBColor = [255, 255, 255]

const paint = (changes: Partial<PaintSettings>): PaintSettings => ({
  size: 20,
  hardness: 0.8,
  opacity: 1,
  flow: 1,
  smoothing: 0,
  blend: 'NORMAL',
  pressureSize: true,
  pressureOpacity: false,
  lockAlpha: false,
  ...changes
})

export function defaultPictureSettings(): PictureSettings {
  return {
    front: BLACK,
    back: WHITE,
    brush: paint({}),
    pencil: paint({ size: 1, hardness: 1, pressureSize: false }),
    eraser: paint({ size: 40 }),
    bucket: { opacity: 1, tolerance: 32, contiguous: true, soft: true },
    gradient: { opacity: 1, shape: 'line', fade: false, reverse: false },
    select: { combine: 'replace', soft: true, feather: 0, tolerance: 32, contiguous: true },
    quick: { size: 30, spread: 40, tolerance: 32, how: 'add' },
    edge: { width: 10, contrast: 16, interval: 120 }
  }
}

/** What the tools are set to, for every picture until the app closes. */
export const pictureSettings: PictureSettings = reactive(defaultPictureSettings())

export function swapColors(settings = pictureSettings): void {
  const { front, back } = settings
  settings.front = back
  settings.back = front
}

export function resetColors(settings = pictureSettings): void {
  settings.front = BLACK
  settings.back = WHITE
}

/** The colors a mask is painted with in place of the picture's, which wait here meanwhile. */
let waiting: Pick<PictureSettings, 'front' | 'back'> | null = null

/** On a mask, black hides and white shows. The picture's own colors come back after it. */
export function setMaskColors(onMask: boolean, settings = pictureSettings): void {
  if (onMask === (waiting !== null)) return
  if (waiting) Object.assign(settings, waiting)
  waiting = onMask ? { front: settings.front, back: settings.back } : null
  if (onMask) resetColors(settings)
}

/** How close together the dabs of a brush lie, as a share of its size. */
const SPACING = 0.1
/** The most points a smoothed line is averaged over. */
const SMOOTHEST = 40

export function brushFor(tool: PaintingTool, settings = pictureSettings): Brush {
  const { hardness, flow, smoothing, blend, lockAlpha, ...set } = settings[tool]
  const pencil = tool === 'pencil'
  const brush: Brush = {
    color: [...settings.front],
    size: set.size,
    opacity: set.opacity,
    hardness: pencil ? 1 : hardness,
    flow: pencil ? 1 : flow,
    spacing: SPACING,
    average: Math.round(smoothing * SMOOTHEST),
    pressureSize: set.pressureSize,
    pressureOpacity: set.pressureOpacity
  }
  if (pencil) brush.pencil = true
  // Erasing has no colour to blend, and keeping see-through parts would undo it.
  if (tool === 'eraser') brush.erase = true
  else Object.assign(brush, { blend, lockAlpha })
  return brush
}

export function gradientStops(settings = pictureSettings): GradientStop[] {
  const { fade, reverse } = settings.gradient
  const { front, back } = settings
  const stops = [
    { at: 0, color: front, alpha: 1 },
    { at: 1, color: fade ? front : back, alpha: fade ? 0 : 1 }
  ]
  return reverse ? stops.map((stop) => ({ ...stop, at: 1 - stop.at })).reverse() : stops
}

export const cleanSize = (size: number, largest = LARGEST_BRUSH): number =>
  clamp(Math.round(size), 1, largest)

/** The settings a tool with a round tip keeps its size in, or null for a tool without one. */
export function tipOf(tool: PictureTool, settings = pictureSettings): { size: number } | null {
  if (tool === 'quick') return settings.quick
  return isPaintingTool(tool) ? settings[tool] : null
}

export const largestTip = (tool: PictureTool): number =>
  tool === 'quick' ? LARGEST_QUICK_BRUSH : LARGEST_BRUSH

/** A step that feels the same at every size: single pixels for small tips, more for big ones. */
export function steppedSize(size: number, direction: 1 | -1): number {
  const from = direction < 0 ? size - 1 : size
  let step = 1
  if (from >= 300) step = 50
  else if (from >= 100) step = 20
  else if (from >= 50) step = 10
  else if (from >= 10) step = 5
  return cleanSize(size + step * direction)
}

export const steppedHardness = (hardness: number, direction: 1 | -1): number =>
  clamp(Math.round(hardness * 4 + direction) / 4, 0, 1)

/** The settings a tool's opacity is kept in, or null for a tool without. */
export function opacityHolder(
  tool: PictureTool,
  settings = pictureSettings
): { opacity: number } | null {
  if (isPaintingTool(tool) || tool === 'bucket' || tool === 'gradient') return settings[tool]
  return null
}

const QUICK_MS = 600

/** Digits as an opacity: 5 is 50%, 0 is 100%, and two in quick succession are 45%. */
export function createOpacityDigits() {
  let last = { digit: '', time: Number.NEGATIVE_INFINITY }
  return (digit: string, time: number): number => {
    const quick = last.digit !== '' && time - last.time < QUICK_MS
    const percent = quick ? Number(last.digit + digit) : Number(digit) * 10
    last = quick ? { digit: '', time } : { digit, time }
    if (percent === 0) return quick ? 0 : 1
    return percent / 100
  }
}
