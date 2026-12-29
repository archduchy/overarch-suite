import { useEventListener } from '@vueuse/core'
import { ref, type Ref } from 'vue'

import { canvasRootId, type Editor } from '@open-pencil/core'
import type { SceneNode } from '@open-pencil/scene-graph'
import {
  IMPORTABLE_RASTER_TYPES,
  isLottieFileName,
  isSVGFile
} from '@open-pencil/scene-graph/images'
import { isVideoFile } from '@open-pencil/scene-graph/media'

import { autoLayoutInsertIndex } from '#vue/shared/input/auto-layout/insertion'
import { cycleSafeTarget, findMoveDropTarget } from '#vue/shared/input/drop-target'

const COMPONENT_MIME = 'application/x-openpencil-component'

function hasComponentData(e: DragEvent): boolean {
  return e.dataTransfer?.types.includes(COMPONENT_MIME) ?? false
}

function dropPoint(e: DragEvent, canvas: HTMLCanvasElement, editor: Editor) {
  const rect = canvas.getBoundingClientRect()
  return editor.screenToCanvas(e.clientX - rect.left, e.clientY - rect.top)
}

/** The place in an auto layout frame's flow a drop lands at; undefined elsewhere, on top. */
function flowIndex(target: SceneNode | null, cx: number, cy: number, editor: Editor) {
  if (target?.layoutMode !== 'HORIZONTAL' && target?.layoutMode !== 'VERTICAL') return undefined
  return autoLayoutInsertIndex(target, cx, cy, editor, new Set())
}

/** The frame files dropped at a point go into, as Figma does: the one under the cursor. */
function fileDropTarget(cx: number, cy: number, editor: Editor) {
  const target = findMoveDropTarget(cx, cy, editor, new Set())
  return {
    parentId: target?.id ?? canvasRootId(editor.graph, editor.state),
    index: flowIndex(target, cx, cy, editor)
  }
}

function componentDropPlacement(componentId: string, cx: number, cy: number, editor: Editor) {
  const component = editor.graph.getNode(componentId)
  if (component?.type !== 'COMPONENT') return null

  // An instance never lands inside its own component; Figma puts it in the nearest frame that can hold it.
  const dragged = new Set([componentId])
  const target = cycleSafeTarget(findMoveDropTarget(cx, cy, editor, dragged), [componentId], editor)
  const parentId = target?.id ?? editor.state.currentPageId
  const parentOffset =
    parentId === editor.state.currentPageId
      ? { x: 0, y: 0 }
      : editor.graph.getAbsolutePosition(parentId)
  return {
    parentId,
    index: flowIndex(target, cx, cy, editor),
    x: cx - parentOffset.x - component.width / 2,
    y: cy - parentOffset.y - component.height / 2
  }
}

export function useCanvasDrop(
  canvasRef: Ref<HTMLCanvasElement | null>,
  editor: Editor,
  onActivate?: () => void
) {
  const isDraggingOver = ref(false)

  useEventListener(canvasRef, 'dragover', (e: DragEvent) => {
    if (!hasComponentData(e) && !hasFileData(e)) return
    e.preventDefault()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
    isDraggingOver.value = true
  })

  useEventListener(canvasRef, 'dragenter', (e: DragEvent) => {
    if (!hasComponentData(e) && !hasFileData(e)) return
    onActivate?.()
    e.preventDefault()
    isDraggingOver.value = true
  })

  useEventListener(canvasRef, 'dragleave', () => {
    isDraggingOver.value = false
  })

  useEventListener(canvasRef, 'drop', (e: DragEvent) => {
    onActivate?.()
    e.preventDefault()
    isDraggingOver.value = false

    const canvas = canvasRef.value
    if (!canvas) return
    const point = dropPoint(e, canvas, editor)

    const componentId = e.dataTransfer?.getData(COMPONENT_MIME)
    if (componentId) {
      const placement = componentDropPlacement(componentId, point.x, point.y, editor)
      if (!placement) return
      const { x, y, parentId, index } = placement
      editor.createInstanceFromComponent(componentId, x, y, parentId, index)
      editor.requestRender()
      return
    }

    const files = filterCanvasFiles(e.dataTransfer?.files ?? null)
    if (!files.length) return
    const target = fileDropTarget(point.x, point.y, editor)
    void editor.placeFiles(files, point.x, point.y, target).catch((error: unknown) => {
      console.error('Failed to place dropped files', error)
    })
  })

  return { isDraggingOver }
}

function hasFileData(e: DragEvent): boolean {
  return e.dataTransfer?.types.includes('Files') ?? false
}

function isMediaFile(file: File): boolean {
  return IMPORTABLE_RASTER_TYPES.has(file.type) || isVideoFile(file)
}

export function filterCanvasFiles(files: ArrayLike<File> | Iterable<File> | null): File[] {
  if (!files) return []
  return Array.from(files).filter(
    (file) => isMediaFile(file) || isSVGFile(file) || isLottieFileName(file.name)
  )
}

/** The pictures and videos a paste holds. */
export function extractImageFilesFromClipboard(e: ClipboardEvent): File[] {
  const files = e.clipboardData?.files
  return files ? Array.from(files).filter(isMediaFile) : []
}
