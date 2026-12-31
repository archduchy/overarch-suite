import { Mask, featherMask, growMask, type Combine } from '@open-pencil/pixels'

import { toast } from '@/app/shell/ui'

import { pictureModeMessages, reportFailure } from './run'
import { pictureSettings } from './settings'
import type { PictureMode } from './state'

function select(mode: PictureMode, mask: Mask | null, label: string): void {
  try {
    mode.session?.setSelection(mask?.empty ? null : mask, label)
  } catch (error) {
    reportFailure(error)
  }
}

/** Joins what a selection tool drew with what is selected, softened as its options say. */
export function joinSelection(mode: PictureMode, drawn: Mask, combine: Combine): void {
  const current = mode.session?.selection
  const { feather } = pictureSettings.select
  const mask = feather > 0 ? featherMask(drawn, feather) : drawn
  // Without a selection there is nothing to add to or take from: what was drawn is it.
  select(mode, current ? current.combine(mask, combine) : mask, 'Select')
}

export function selectAll(mode: PictureMode): void {
  const { session } = mode
  if (session) select(mode, Mask.all(session.width, session.height), 'Select all')
}

export const deselect = (mode: PictureMode): void => select(mode, null, 'Deselect')

export function invertSelection(mode: PictureMode): void {
  const { session } = mode
  if (!session) return
  if (session.selection) select(mode, session.selection.invert(), 'Invert selection')
  else selectAll(mode)
}

export type SelectionChange = 'feather' | 'grow' | 'shrink'
/** Everything that first asks by how many pixels. */
export type AskedAmount = SelectionChange | 'fringe'

export function changeSelection(mode: PictureMode, change: SelectionChange, by: number): void {
  const selection = mode.session?.selection
  if (!selection || by <= 0) return
  const mask =
    change === 'feather'
      ? featherMask(selection, by)
      : growMask(selection, change === 'grow' ? by : -by)
  if (mask.empty) {
    toast.info(pictureModeMessages().nothingHere)
    return
  }
  const labels = {
    feather: 'Feather selection',
    grow: 'Grow selection',
    shrink: 'Shrink selection'
  }
  select(mode, mask, labels[change])
}
