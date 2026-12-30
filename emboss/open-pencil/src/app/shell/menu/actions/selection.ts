import type { EditorStore } from '@/app/editor/active-store'
import {
  pasteClipboardOverSelection,
  pasteClipboardToReplace
} from '@/app/editor/clipboard/paste/replace'
import { pasteClipboardAsLayers } from '@/app/editor/clipboard/paste/web'
import { executeClipboardCommand, pasteFromClipboard } from '@/app/editor/clipboard/system'
import {
  copyFromPicture,
  cutFromPicture,
  openSelectedPicture,
  pasteClipboardIntoPicture,
  turnIntoPicture
} from '@/app/editor/picture-mode/entry'
import { editsPicture } from '@/app/editor/picture-mode/painting'
import { pictureMode } from '@/app/editor/picture-mode/state'
import { requestRenameSelection } from '@/app/editor/selection/rename-dialog'
import { onCanvasSelection } from '@/app/shell/commands/focused'

export function createSelectionMenuActions(store: EditorStore) {
  return {
    copy: () =>
      void (editsPicture(store) ? copyFromPicture(store) : executeClipboardCommand(store, 'copy')),
    cut: () =>
      void (editsPicture(store) ? cutFromPicture(store) : executeClipboardCommand(store, 'cut')),
    paste: () =>
      void (editsPicture(store) ? pasteClipboardIntoPicture(store) : pasteFromClipboard(store)),
    'paste-to-replace': onCanvasSelection(() => void pasteClipboardToReplace(store)),
    'paste-over-selection': onCanvasSelection(() => void pasteClipboardOverSelection(store)),
    'paste-as-layers': onCanvasSelection(() => void pasteClipboardAsLayers(store)),
    'selection.rename': onCanvasSelection(() => requestRenameSelection(store)),
    'picture.edit': () => void openSelectedPicture(store),
    'picture.new-empty': () => {
      pictureMode(store).creating = true
    },
    'picture.turn-into': () => void turnIntoPicture(store)
  }
}
