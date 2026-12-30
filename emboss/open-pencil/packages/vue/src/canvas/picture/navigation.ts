import type { Ref } from 'vue'

import type { Editor } from '@open-pencil/core'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import { useNavigationSettle } from '#vue/shared/input/navigation-settle'
import { usePanDragNavigation } from '#vue/shared/input/pan/drag'
import { setupWheelPanZoom } from '#vue/shared/input/wheel'

/** A pan by hand, or a pinch, under way. */
export interface ViewGesture {
  move: (at: Vector, spread?: number) => void
  end: () => void
}

/**
 * Moves the view from a layer that lies over the canvas and takes its pointer: the wheel as
 * everywhere, and gestures its host starts. Points are in CSS pixels from the canvas's corner.
 */
export function usePictureNavigation(
  canvas: Ref<HTMLCanvasElement | null>,
  editor: Editor,
  zoomSpeed: () => number = () => 1
) {
  setupWheelPanZoom(canvas, editor, zoomSpeed)
  const panning = usePanDragNavigation(editor)
  const { navigate, scheduleSettle } = useNavigationSettle(editor)

  function startPan(from: Vector): ViewGesture {
    let last = from
    return {
      move(at) {
        panning.move()
        editor.pan(at.x - last.x, at.y - last.y)
        last = at
      },
      end: () => panning.end()
    }
  }

  /** `spread` is how far the two fingers are apart, `from` the middle between them. */
  function startPinch(from: Vector, spread: number): ViewGesture {
    let last = from
    const first = Math.max(spread, 1)
    const { zoom } = editor.state
    return {
      move(at, now = spread) {
        navigate('zoom', performance.now())
        editor.pan(at.x - last.x, at.y - last.y)
        editor.setZoomAroundPoint((zoom * now) / first, at.x, at.y)
        last = at
      },
      end: scheduleSettle
    }
  }

  return { startPan, startPinch }
}
