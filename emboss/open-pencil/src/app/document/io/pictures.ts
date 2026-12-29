import { useFileDialog } from '@vueuse/core'

import { IMPORTABLE_RASTER_TYPES } from '@open-pencil/scene-graph/images'

import { getActiveEditorStore } from '@/app/editor/active-store'
import { pastePoint } from '@/app/editor/clipboard/paste/content'
import { showsDocument } from '@/app/tabs'

import { placeFiles } from './place'

const pictureDialog = useFileDialog({
  accept: [...IMPORTABLE_RASTER_TYPES].join(','),
  multiple: true,
  reset: true
})

pictureDialog.onChange((files) => {
  if (!files || files.length === 0 || !showsDocument()) return
  const editor = getActiveEditorStore()
  void placeFiles(editor, Array.from(files), pastePoint(editor))
})

/** Picks pictures and places them in the view, as File → Place… does with every kind of file. */
export function pickPictures(): void {
  if (showsDocument()) pictureDialog.open()
}
