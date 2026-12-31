import {
  useDevicePixelRatio,
  useElementSize,
  useIntervalFn,
  usePreferredReducedMotion
} from '@vueuse/core'
import { computed, onScopeDispose, shallowRef, watch, type Ref } from 'vue'

import type { ViewportTransform } from '@open-pencil/core/geometry'
import { invertMatrix, outlineOf, thenMatrix, type AffineMatrix } from '@open-pencil/pixels'
import type { Vector } from '@open-pencil/scene-graph/primitives'
import {
  DASH,
  drawBrushTip,
  drawColoredLine,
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
import { LINE_COLORS } from './gesture/lines'
import type { PointerView } from './pointer'
import { tipOf } from './settings'
import type { LineSide, OpenLines, PictureMode } from './state'

/** How often the dashes take a step. */
const MARCH_MS = 120
/** An outline with more corners than this rests, as drawing it again and again takes too long. */
const TOO_MANY_CORNERS = 50_000

/** Whether the brush's own circle stands in for the cursor. */
export function showsTip(mode: PictureMode, pointer: PointerView): boolean {
  if (pointer.tipAt) return true
  if (!tipOf(mode.tool) || mode.transform || mode.lines || mode.refine) return false
  if (pointer.panning || pointer.space) return false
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
    const { transform, sheet } = mode
    const lifted = transform
      ? thenMatrix(placementMatrix(transform.box, transform.placed), matrix)
      : matrix
    // What is being tried out stands in for the selection there was.
    if (outline.value && !sheet) drawDashes(ctx, placedPath(outline.value.path, lifted), step.value)
    if (transform) drawTransformBox(ctx, transform.box, lifted, accent)
  }

  function drawTip(ctx: CanvasRenderingContext2D, matrix: AffineMatrix) {
    const tip = tipOf(mode.tool)
    if (!tip || !showsTip(mode, pointer)) return
    const at = pointer.tipAt ?? pointer.at
    const back = at && invertMatrix(matrix)
    if (!back) return
    drawBrushTip(ctx, matrix, mapPoint(back, at), { size: tip.size, hard: mode.tool === 'pencil' })
  }

  function drawLines(ctx: CanvasRenderingContext2D, matrix: AffineMatrix, work: OpenLines) {
    const place = (line: readonly Vector[]) => line.map((corner) => mapPoint(matrix, corner))
    const sides: readonly LineSide[] = ['outer', 'inner']
    for (const side of sides) {
      work.lines[side].forEach((line, i) => {
        const { picked } = work
        const isPicked = picked?.side === side && picked.line === i
        drawColoredLine(ctx, place(line), LINE_COLORS[side], {
          closed: true,
          corners: side === work.side || isPicked,
          picked: isPicked ? picked.corner : -1
        })
      })
    }
    if (work.open.length === 0) return
    const open = place(work.open)
    drawColoredLine(ctx, pointer.at ? [...open, pointer.at] : open, LINE_COLORS[work.side], {
      closed: false,
      corners: true
    })
  }

  function draw() {
    frame = 0
    const element = canvas.value
    const ctx = element?.getContext('2d')
    const { session, polygon, trace, lines, sheet } = mode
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
    const area = { width: width.value, height: height.value }
    if (sheet?.draw(ctx, matrix, area, pixelRatio.value)) schedule()
    drawSelection(ctx, matrix, accent)
    if (lines) drawLines(ctx, matrix, lines)
    if (trace) {
      drawLine(
        ctx,
        trace.lasso.line().map((corner) => mapPoint(matrix, corner))
      )
    }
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
      () => [mode.session, mode.tool, mode.transform, mode.polygon, mode.trace, mode.lines],
      () => [mode.refine, mode.sheet, mode.drawn, tipOf(mode.tool)?.size],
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
