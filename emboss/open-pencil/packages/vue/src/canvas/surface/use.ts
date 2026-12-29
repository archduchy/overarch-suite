import { useElementSize, useElementVisibility } from '@vueuse/core'
import type { Ref } from 'vue'

import type { CanvasKit } from '@open-pencil/canvaskit'
import type { Editor } from '@open-pencil/core'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import {
  createCanvasSurfaceManager,
  useCanvasSurfaceLifecycle
} from '#vue/canvas/surface/lifecycle'
import { useMediaPlayback } from '#vue/canvas/surface/media/playback'
import { createCanvasHitTests, createRulerVisibility } from '#vue/canvas/surface/overlays'
import { useTimelinePlayback } from '#vue/canvas/surface/playback'
import { useShaderPlayback } from '#vue/canvas/surface/shader/playback'
import type { UseCanvasOptions } from '#vue/canvas/surface/types'

export type { UseCanvasOptions } from '#vue/canvas/surface/types'

/**
 * Connects an OpenPencil editor to a real canvas element using CanvasKit.
 *
 * This composable owns renderer creation, surface recreation on resize,
 * render scheduling, and renderer-backed hit testing helpers used by higher-
 * level canvas interaction code.
 */
export function useCanvas(
  canvasRef: Ref<HTMLCanvasElement | null>,
  editor: Editor,
  options?: UseCanvasOptions
) {
  let ck: CanvasKit | null = null
  const lifecycle: { destroyed: boolean } = { destroyed: false }
  const isDestroyed = () => lifecycle.destroyed
  const shouldShowRulers = createRulerVisibility(options)

  const surface = createCanvasSurfaceManager({
    editor,
    canvasRef,
    options,
    getCanvasKit: () => ck,
    isDestroyed,
    shouldShowRulers
  })

  useCanvasSurfaceLifecycle({
    canvasRef,
    surface,
    lifecycle,
    getCanvasKitValue: () => ck,
    setCanvasKit: (value) => {
      ck = value
    },
    onReady: options?.onReady,
    onFailed: options?.onFailed
  })

  /** Plays or pauses a video under a point of the prototype this canvas presents. */
  let toggleVideoAt: (point: Vector) => boolean = () => false
  // The scene surface plays shaders, videos, and GIFs in preview; an overlay surface draws none.
  if (options?.layer !== 'overlays') {
    // The view's size in CSS pixels, which the editor's pan and zoom map the page onto.
    const viewport = useElementSize(canvasRef)
    // A page can hold several canvases, as the docs site's feature stages do; one scrolled away
    // stops playing its shaders. A browser without IntersectionObserver counts it as shown.
    const onPage = useElementVisibility(canvasRef, { initialValue: true })
    useTimelinePlayback(
      editor,
      () => options?.getRenderState?.() ?? editor.state,
      surface.markDirty
    )
    useShaderPlayback({
      editor,
      getRenderer: surface.getRenderer,
      getView: () => options?.getRenderState?.() ?? editor.state,
      getViewport: () => ({ width: viewport.width.value, height: viewport.height.value }),
      onPage: () => onPage.value,
      markDirty: surface.markDirty
    })
    toggleVideoAt = useMediaPlayback({
      canvas: canvasRef,
      editor,
      getRenderer: surface.getRenderer,
      getView: () => options?.getRenderState?.() ?? editor.state,
      getViewport: () => ({ width: viewport.width.value, height: viewport.height.value }),
      onPage: () => onPage.value,
      markDirty: surface.markDirty
    }).toggleVideoAt
  }

  const {
    hitTestSectionTitle,
    hitTestComponentLabel,
    hitTestFrameTitle,
    hitTestIssueMarker,
    hitTestStatusLabel,
    hitTestAnnotation,
    hitTestTitleButton,
    hitTestTitleRow
  } = createCanvasHitTests(editor, surface.getRenderer)

  return {
    render: surface.markDirty,
    renderNow: surface.renderNow,
    getRenderer: surface.getRenderer,
    toggleVideoAt,
    hitTestSectionTitle,
    hitTestComponentLabel,
    hitTestFrameTitle,
    hitTestIssueMarker,
    hitTestStatusLabel,
    hitTestAnnotation,
    hitTestTitleButton,
    hitTestTitleRow
  }
}
