import type { Ref } from 'vue'

import type { Editor, Tool } from '@open-pencil/core'

import { annotateTool, measureTool } from '#vue/canvas/annotations/tools'
import { handleEyedropperDown } from '#vue/canvas/eyedropper'
import { startPenInput, updatePenHover } from '#vue/canvas/pen/input'
import { startPencilInput } from '#vue/canvas/pencil/input'
import { HAND_GRAB_CURSOR, ZOOM_OUT_CURSOR } from '#vue/editor/tool-cursor'
import { attachModifiers, startConnectorDraw } from '#vue/shared/input/connector/draw'
import { hoverTextPath, startShapeDraw, startTextDraw } from '#vue/shared/input/draw'
import { startPanDrag } from '#vue/shared/input/pan/drag'
import { handleScaleDown, handleSelectDown } from '#vue/shared/input/select/press'
import type { HitTestFns } from '#vue/shared/input/select/press'
import { startShapeBuilderDrag } from '#vue/shared/input/shape-builder'
import { placeSpec } from '#vue/shared/input/spec/place'
import { startStickyDraw } from '#vue/shared/input/sticky/draw'
import type { DragState } from '#vue/shared/input/types'
import { startCutDrag, startLassoDrag, startWidthDrag } from '#vue/shared/input/vector/tools'
import { startZoomDrag } from '#vue/shared/input/zoom'

/** Where the pointer is, in canvas (`cx`, `cy`) and screen (`sx`, `sy`) coordinates. */
export interface CanvasToolPointer {
  event: MouseEvent
  cx: number
  cy: number
  sx: number
  sy: number
}

/** What a canvas tool works with: the editor and the canvas input's own pieces. */
export interface CanvasToolContext {
  editor: Editor
  hitFns: HitTestFns
  cursorOverride: Ref<string | null>
  setDrag: (d: DragState) => void
  tryStartRotation: (cx: number, cy: number) => boolean
  handleTextEditClick: (cx: number, cy: number, shiftKey: boolean) => boolean
  /** Shows what the pointer is over while selecting: the cursor, guides, and auto layout. */
  hoverLayers: (pointer: CanvasToolPointer) => void
}

/**
 * What a tool does on the canvas: on a press, while the pointer moves with no drag, and when Alt
 * goes down or up with the pointer still and no drag.
 */
export interface CanvasTool {
  press: (pointer: CanvasToolPointer, context: CanvasToolContext) => void
  hover?: (pointer: CanvasToolPointer, context: CanvasToolContext) => void
  alt?: (held: boolean, context: CanvasToolContext) => void
}

/** The cursor of a tool Alt turns around: its own, or `altCursor` while Alt is held. */
function altCursor(cursor: string) {
  const show = (held: boolean, { cursorOverride }: CanvasToolContext) => {
    cursorOverride.value = held ? cursor : null
  }
  return {
    hover: ({ event }: CanvasToolPointer, context: CanvasToolContext) =>
      show(event.altKey, context),
    alt: show
  }
}

const pan: CanvasTool = {
  press: ({ event }, { editor, setDrag, cursorOverride }) => {
    startPanDrag(event, setDrag, editor)
    cursorOverride.value = HAND_GRAB_CURSOR
  }
}

/** Draws the layer of the tool's own type, from the press to the release. */
const shape: CanvasTool = {
  press: ({ cx, cy }, { editor, setDrag }) => startShapeDraw(cx, cy, editor, setDrag)
}

/** Selects, moves, and marquees layers. */
const select: CanvasTool = {
  press: ({ event, cx, cy, sx, sy }, context) =>
    handleSelectDown(
      event,
      cx,
      cy,
      sx,
      sy,
      context.editor,
      context.hitFns,
      context.tryStartRotation,
      context.handleTextEditClick,
      context.setDrag
    ),
  hover: (pointer, { hoverLayers }) => hoverLayers(pointer)
}

/** Shows where a tool for the path being edited would act. */
const overPath: CanvasTool['hover'] = ({ cx, cy }, { editor }) =>
  editor.nodeEditToolHover(editor.state.activeTool, cx, cy)

/**
 * Every tool's canvas behaviour, by id. A tool added to `Tool` needs an entry here, and the
 * editor's profile decides which tools are on offer.
 */
export const CANVAS_TOOLS: Readonly<Record<Tool, CanvasTool>> = {
  SELECT: select,
  HAND: pan,
  // Comments are placed by the app's comments layer above the canvas.
  COMMENT: { press: () => undefined },
  ANNOTATE: annotateTool,
  MEASURE: measureTool,
  EYEDROPPER: {
    press: ({ event, cx, cy }, { editor }) => {
      if (event.button === 0) handleEyedropperDown(editor, cx, cy, event.altKey)
    }
  },
  // Held with Z, as in Figma: it selects nothing, and Alt turns it outward.
  ZOOM: {
    press: ({ event, cx, cy, sx, sy }, { editor, setDrag }) => {
      if (event.button === 0) startZoomDrag({ cx, cy, sx, sy }, event.altKey, editor, setDrag)
    },
    ...altCursor(ZOOM_OUT_CURSOR)
  },
  SCALE: {
    press: ({ event, cx, cy, sx, sy }, context) =>
      handleScaleDown(event, cx, cy, sx, sy, context.editor, context.hitFns, context.setDrag),
    hover: (pointer, { hoverLayers }) => hoverLayers(pointer)
  },
  PEN: {
    press: ({ event, cx, cy }, { editor, setDrag, cursorOverride }) =>
      startPenInput(event, cx, cy, editor, setDrag, cursorOverride),
    hover: ({ event, cx, cy }, { editor }) => {
      updatePenHover(cx, cy, editor, event.shiftKey)
    }
  },
  PENCIL: { press: ({ cx, cy }, { editor, setDrag }) => startPencilInput(cx, cy, editor, setDrag) },
  TEXT: {
    press: ({ cx, cy }, { editor, setDrag }) => startTextDraw(cx, cy, editor, setDrag),
    hover: ({ cx, cy }, { editor }) => hoverTextPath(cx, cy, editor)
  },
  CONNECTOR: {
    press: ({ event, cx, cy, sx, sy }, { editor, setDrag }) =>
      startConnectorDraw(cx, cy, sx, sy, editor, setDrag, attachModifiers(event)),
    hover: ({ event, cx, cy }, { editor }) => editor.connectorHover(cx, cy, attachModifiers(event))
  },
  STICKY: { press: ({ cx, cy }, { editor, setDrag }) => startStickyDraw(cx, cy, editor, setDrag) },
  SPEC: { press: ({ cx, cy }, { editor }) => placeSpec(cx, cy, editor) },
  CUT: {
    press: ({ event, cx, cy, sx, sy }, { editor, setDrag }) => {
      if (event.button === 0) startCutDrag({ cx, cy, sx, sy }, editor, setDrag)
    },
    hover: overPath
  },
  PAINT_BUCKET: {
    press: ({ event, cx, cy }, { editor }) => {
      if (event.button === 0) editor.nodeEditPaintAt(cx, cy)
    },
    hover: overPath
  },
  LASSO: {
    press: ({ event, cx, cy, sx, sy }, { editor, setDrag }) => {
      if (event.button === 0) startLassoDrag({ cx, cy, sx, sy }, event.shiftKey, editor, setDrag)
    }
  },
  VARIABLE_WIDTH: {
    press: ({ event, cx, cy, sx, sy }, { editor, setDrag }) => {
      if (event.button === 0) startWidthDrag({ cx, cy, sx, sy }, event, editor, setDrag)
    },
    hover: ({ event, cx, cy }, { editor }) =>
      editor.nodeEditWidthHover(cx, cy, event.ctrlKey || event.metaKey)
  },
  // Off the selected shapes it selects, so the shapes to build with can be picked without leaving.
  SHAPE_BUILDER: {
    press: (pointer, context) => {
      const { event, cx, cy } = pointer
      const starts =
        event.button === 0 &&
        !event.shiftKey &&
        startShapeBuilderDrag(cx, cy, event.altKey, context.editor, context.setDrag)
      if (!starts) select.press(pointer, context)
    },
    hover: ({ cx, cy }, { editor }) => editor.shapeBuilderHover(cx, cy)
  },
  FRAME: shape,
  SECTION: shape,
  SLICE: shape,
  RECTANGLE: shape,
  ELLIPSE: shape,
  LINE: shape,
  ARROW: shape,
  POLYGON: shape,
  STAR: shape,
  SHAPE_WITH_TEXT: shape
}
