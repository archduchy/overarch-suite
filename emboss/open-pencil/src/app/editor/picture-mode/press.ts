import type { EditorStore } from '@/app/editor/active-store'

import {
  copyToLayer,
  deleteSelectedPixels,
  fillSelection,
  pickGroup,
  setOpacity,
  stepHardness,
  stepSize
} from './actions'
import { cutOut } from './cutout'
import { dropTracePoint, finishTrace } from './gesture/edge'
import { dropCorner, finishPolygon } from './gesture/select'
import type { PictureKeyId } from './keys'
import { LEAST_CORNERS, closeLine, removePicked, takeBack } from './lines'
import { leavePicture } from './open'
import { applyRefine, cancelRefine } from './refine'
import { deselect, invertSelection, selectAll } from './selection'
import { createOpacityDigits, pictureSettings, resetColors, swapColors } from './settings'
import { dropDrawn, type PictureMode } from './state'
import { TOOL_GROUPS } from './tools'
import { cancelTransform, commitTransform, startTransform } from './transform'
import { showActualSize, showWholePicture } from './view'

const opacityOf = createOpacityDigits()

/** Escape stops what is under way, and only with nothing under way leaves the picture. */
function stopOrLeave(mode: PictureMode, store: EditorStore): void {
  if (mode.busy) mode.busy.stop()
  else if (mode.trace) mode.trace = null
  else if (mode.polygon) mode.polygon = null
  else if (mode.lines?.open.length) mode.lines = { ...mode.lines, open: [] }
  else if (mode.lines) dropDrawn(mode)
  else if (mode.refine) cancelRefine(mode)
  else if (mode.transform) cancelTransform(mode)
  else void leavePicture(store)
}

/** Lets go of what is under way; false when nothing is, so the editor's undo runs. */
function undoOpen(mode: PictureMode): boolean {
  mode.settle?.()
  if (mode.busy) mode.busy.stop()
  else if (mode.trace) dropTracePoint(mode)
  else if (mode.polygon) dropCorner(mode)
  else if (mode.lines) mode.lines = takeBack(mode.lines) ?? mode.lines
  else if (mode.refine) cancelRefine(mode)
  else if (mode.transform) cancelTransform(mode)
  else return false
  return true
}

function deleteOpen(mode: PictureMode): void {
  if (mode.trace) dropTracePoint(mode)
  else if (mode.polygon) dropCorner(mode)
  else if (mode.lines?.open.length) mode.lines = takeBack(mode.lines)
  else if (mode.lines) mode.lines = removePicked(mode.lines)
  else if (!mode.refine) deleteSelectedPixels(mode)
}

function applyOpen(mode: PictureMode): void {
  if (mode.trace) finishTrace(mode)
  else if (mode.polygon) finishPolygon(mode)
  else if (mode.lines) {
    if (mode.lines.open.length >= LEAST_CORNERS) mode.lines = closeLine(mode.lines)
    else void cutOut(mode)
  } else if (mode.refine) void applyRefine(mode)
  else commitTransform(mode)
}

type Run = (mode: PictureMode, store: EditorStore, event?: KeyboardEvent) => unknown

const RUNS: Readonly<Record<PictureKeyId, Run>> = {
  smaller: (mode) => stepSize(mode, -1),
  larger: (mode) => stepSize(mode, 1),
  softer: (mode) => stepHardness(mode, -1),
  harder: (mode) => stepHardness(mode, 1),
  opacity: (mode, _store, event) =>
    event && setOpacity(mode, opacityOf(event.key, event.timeStamp)),
  'swap-colors': () => swapColors(),
  'reset-colors': () => resetColors(),
  'select-all': selectAll,
  deselect,
  invert: invertSelection,
  transform: (mode) => void startTransform(mode),
  'copy-to-layer': (_mode, store) => void copyToLayer(store),
  'fill-front': (mode) => fillSelection(mode, pictureSettings.front),
  'fill-back': (mode) => fillSelection(mode, pictureSettings.back),
  delete: deleteOpen,
  apply: applyOpen,
  leave: stopOrLeave,
  'actual-size': ({ session }, store) => session && showActualSize(store, session),
  'whole-picture': ({ session }, store) => session && showWholePicture(store, session),
  'undo-open': undoOpen
}

/** What the keys still do while lines are drawn, an edge is tried out, or slow work runs. */
const GOES_ON: ReadonlySet<PictureKeyId> = new Set([
  'delete',
  'apply',
  'leave',
  'actual-size',
  'whole-picture',
  'undo-open'
])

const isAction = (id: string): id is PictureKeyId => id in RUNS

/** Runs a key of picture mode; false gives it back to the editor. */
export function pressPictureKey(
  store: EditorStore,
  mode: PictureMode,
  id: string,
  event?: KeyboardEvent
): boolean {
  if (isAction(id)) {
    const rests = (mode.lines ?? mode.refine ?? mode.busy) !== null && !GOES_ON.has(id)
    return rests || RUNS[id](mode, store, event) !== false
  }
  const group = TOOL_GROUPS.findIndex(({ tools }) => id.endsWith(`-${tools[0]}`))
  if (group === -1) return false
  pickGroup(mode, group, id.startsWith('next-'))
  return true
}
