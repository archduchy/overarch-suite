import { focusStyles } from '@open-pencil/theme'

import { CHECKERBOARD_BACKGROUND } from '@/theme/paint/checkerboard'

/** The simple picture controls: the panel's section and the dialogs that crop and cut out. */
const pictureTheme = {
  slots: {
    section: 'flex flex-col gap-1.5 outline-none',
    row: 'flex min-h-6 items-center justify-between gap-2 text-xs text-surface',
    /** What is so, and beside it or on a line of its own what to do about it. */
    outcome: 'flex min-h-6 flex-wrap items-center justify-between gap-x-2 text-xs text-surface',
    pair: 'grid grid-cols-2 gap-1.5',
    action: 'w-full',
    note: 'm-0 text-2xs leading-normal text-muted',
    textButton: [
      'cursor-pointer rounded border-none bg-transparent p-0 text-start text-2xs text-surface underline underline-offset-2 disabled:cursor-default disabled:opacity-50',
      focusStyles.ring
    ],
    busy: 'flex min-w-0 items-center gap-1.5',
    spinner: 'size-3.5 shrink-0 animate-spin text-muted motion-reduce:animate-none',
    adjustments: 'flex flex-col gap-0.5',
    /** What a dialog shows its picture on: see-through parts show the checkered ground. */
    stage: [
      'relative mx-auto flex w-full items-center justify-center overflow-hidden rounded',
      CHECKERBOARD_BACKGROUND
    ],
    preview: 'block max-h-[46vh] max-w-full object-contain',
    veil: 'absolute inset-x-0 bottom-0 flex items-center gap-1.5 bg-panel px-2 py-1 text-xs text-surface',
    sliderRow: 'flex items-center gap-3 text-xs text-surface',
    slider: 'relative flex h-6 flex-1 touch-none items-center select-none',
    sliderTrack: 'relative h-1 grow rounded-full bg-muted',
    sliderRange: 'absolute h-full rounded-full bg-accent',
    sliderThumb: [
      'block size-4 rounded-full border border-black/60 bg-white shadow-sm',
      focusStyles.ringStrong
    ],
    switchRow: 'flex items-center justify-between gap-3 text-xs text-surface',
    /** Room around the picture for the handles that sit on its edge. */
    cropRoom: 'flex justify-center px-4 py-3',
    cropBox: 'relative shrink-0 touch-none select-none',
    cropClip: ['absolute inset-0 overflow-hidden', CHECKERBOARD_BACKGROUND],
    cropImage: 'pointer-events-none absolute top-0 max-w-none origin-top-left',
    cropShade: 'pointer-events-none absolute shadow-[0_0_0_100vmax_rgb(0_0_0/0.6)]',
    cropFrame: [
      'absolute cursor-move touch-none border border-white bg-transparent p-0 outline outline-black/60',
      'focus-visible:outline-2 focus-visible:outline-accent'
    ],
    cropHandle: [
      'group/handle absolute flex size-8 -translate-1/2 touch-none items-center justify-center rounded-full border-none bg-transparent p-0 pointer-coarse:size-11',
      focusStyles.ringStrong
    ],
    cropGrip: 'block size-3 rounded-sm border border-black/60 bg-white shadow-sm',
    fields: 'grid grid-cols-2 gap-2 sm:grid-cols-4',
    field: 'flex min-w-0 flex-col gap-1 text-2xs text-muted'
  }
} as const

export type PictureTheme = typeof pictureTheme
export default pictureTheme
