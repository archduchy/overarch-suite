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
import { dropCorner, finishPolygon } from './gesture/select'
import type { PictureKeyId } from './keys'
import { leavePicture } from './open'
import { deselect, invertSelection, selectAll } from './selection'
import { createOpacityDigits, pictureSettings, resetColors, swapColors } from './settings'
import type { PictureMode } from './state'
import { TOOL_GROUPS } from './tools'
import { cancelTransform, commitTransform, startTransform } from './transform'
import { showActualSize, showWholePicture } from './view'

const opacityOf = createOpacityDigits()

/** Escape stops what is under way, and only with nothing under way leaves the picture. */
function stopOrLeave(mode: PictureMode, store: EditorStore): void {
  if (mode.polygon) mode.polygon = null
  else if (mode.transform) cancelTransform(mode)
  else void leavePicture(store)
}

/** Lets go of what is under way; false when nothing is, so the editor's undo runs. */
function undoOpen(mode: PictureMode): boolean {
  if (mode.polygon) dropCorner(mode)
  else if (mode.transform) cancelTransform(mode)
  else return false
  return true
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
  delete: (mode) => (mode.polygon ? dropCorner(mode) : deleteSelectedPixels(mode)),
  apply: (mode) => (mode.polygon ? finishPolygon(mode) : commitTransform(mode)),
  leave: stopOrLeave,
  'actual-size': ({ session }, store) => session && showActualSize(store, session),
  'whole-picture': ({ session }, store) => session && showWholePicture(store, session),
  'undo-open': undoOpen
}

const isAction = (id: string): id is PictureKeyId => id in RUNS

/** Runs a key of picture mode; false gives it back to the editor. */
export function pressPictureKey(
  store: EditorStore,
  mode: PictureMode,
  id: string,
  event?: KeyboardEvent
): boolean {
  if (isAction(id)) return RUNS[id](mode, store, event) !== false
  const group = TOOL_GROUPS.findIndex(({ tools }) => id.endsWith(`-${tools[0]}`))
  if (group === -1) return false
  pickGroup(mode, group, id.startsWith('next-'))
  return true
}
