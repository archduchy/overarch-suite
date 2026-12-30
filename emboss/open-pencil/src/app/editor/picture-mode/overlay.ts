import {
  useDevicePixelRatio,
  useElementSize,
  useIntervalFn,
  usePreferredReducedMotion
} from '@vueuse/core'
import { computed, onScopeDispose, shallowRef, watch, type Ref } from 'vue'

import type { ViewportTransform } from '@open-pencil/core/geometry'
import { invertMatrix, outlineOf, thenMatrix, type AffineMatrix } from '@open-pencil/pixels'
import {
  DASH,
  drawBrushTip,
  drawDashes,
  drawLine,
  drawTransformBox,
  mapPoint,
  outlinePath,
  pictureToScreen,
  placedPath,
  placementMatrix
} from '@open-pencil/vue/canvas/picture'

import { picksColor } from './gesture'
import type { PointerView } from './pointer'
import { pictureSettings } from './settings'
import type { PictureMode } from './state'
import { isPaintingTool } from './tools'

/** How often the dashes take a step. */
const MARCH_MS = 120
/** An outline with more corners than this rests, as drawing it again and again takes too long. */
const TOO_MANY_CORNERS = 50_000

/** Whether the brush's own circle stands in for the cursor. */
export function showsTip(mode: PictureMode, pointer: PointerView): boolean {
  if (pointer.tipAt) return true
  if (!isPaintingTool(mode.tool) || mode.transform || pointer.panning || pointer.space) return false
  return pointer.at !== null && (pointer.gesture !== null || !picksColor(mode.tool, pointer.alt))
}

/**
 * Draws what lies over the open picture: the selection's moving edge, the box around lifted
 * pixels, what a tool is drawing, and the brush in its true size.
 */
export function usePictureOverlay(
  canvas: Readonly<Ref<HTMLCanvasElement | null>>,
  mode: PictureMode,
  pointer: PointerView,
  view: () => ViewportTransform
) {
  const { width, height } = useElementSize(canvas)
  const { pixelRatio } = useDevicePixelRatio()
  const reduced = usePreferredReducedMotion()
  const step = shallowRef(0)
  let frame = 0
  let accent = ''

  const outline = computed(() => {
    void mode.selectionVersion
    const selection = mode.session?.selection
    if (!selection) return null
    const lines = outlineOf(selection)
    return { path: outlinePath(lines), corners: lines.points.length / 2 }
  })

  function drawSelection(ctx: CanvasRenderingContext2D, matrix: AffineMatrix, accent: string) {
    const { transform } = mode
    const lifted = transform
      ? thenMatrix(placementMatrix(transform.box, transform.placed), matrix)
      : matrix
    if (outline.value) drawDashes(ctx, placedPath(outline.value.path, lifted), step.value)
    if (transform) drawTransformBox(ctx, transform.box, lifted, accent)
  }

  function drawTip(ctx: CanvasRenderingContext2D, matrix: AffineMatrix) {
    if (!showsTip(mode, pointer) || !isPaintingTool(mode.tool)) return
    const at = pointer.tipAt ?? pointer.at
    const back = at && invertMatrix(matrix)
    if (!back) return
    const { size } = pictureSettings[mode.tool]
    drawBrushTip(ctx, matrix, mapPoint(back, at), { size, hard: mode.tool === 'pencil' })
  }

  function draw() {
    frame = 0
    const element = canvas.value
    const ctx = element?.getContext('2d')
    const { session, polygon } = mode
    if (!element || !ctx) return
    const [wide, high] = [
      Math.round(width.value * pixelRatio.value),
      Math.round(height.value * pixelRatio.value)
    ]
    if (element.width !== wide || element.height !== high) {
      element.width = wide
      element.height = high
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, wide, high)
    if (!session || session.closed) return
    ctx.setTransform(pixelRatio.value, 0, 0, pixelRatio.value, 0, 0)
    const matrix = pictureToScreen(session, view())

    accent ||= getComputedStyle(element).getPropertyValue('--color-accent').trim() || '#0d99ff'
    drawSelection(ctx, matrix, accent)
    pointer.gesture?.draw?.(ctx, matrix)
    if (polygon) {
      const corners = polygon.corners.map((corner) => mapPoint(matrix, corner))
      drawLine(ctx, pointer.at ? [...corners, pointer.at] : corners)
    }
    drawTip(ctx, matrix)
  }

  function schedule() {
    frame ||= requestAnimationFrame(draw)
  }
  onScopeDispose(() => cancelAnimationFrame(frame))

  watch(
    [
      () => {
        const { panX, panY, zoom } = view()
        return `${panX} ${panY} ${zoom}`
      },
      () => ({ ...pointer }),
      () => [mode.session, mode.tool, mode.transform, mode.polygon],
      () => (isPaintingTool(mode.tool) ? pictureSettings[mode.tool].size : 0),
      () => [width.value, height.value, pixelRatio.value, outline.value, step.value]
    ],
    schedule,
    { immediate: true }
  )

  const marches = computed(
    () => reduced.value !== 'reduce' && !!outline.value && outline.value.corners <= TOO_MANY_CORNERS
  )
  const march = useIntervalFn(
    () => {
      if (!document.hidden) step.value = (step.value + 1) % (DASH * 2)
    },
    MARCH_MS,
    { immediate: false }
  )
  watch(marches, (marching) => (marching ? march.resume() : march.pause()), { immediate: true })

  return { schedule }
}
