import { focusStyles } from '@open-pencil/theme'

/** Picture mode: the layer over the canvas, and the bars with its tools and their options. */
const paintingTheme = {
  slots: {
    layer: 'absolute inset-0 @container/picture touch-none select-none',
    canvas: 'absolute inset-0 block size-full touch-none outline-none',
    /** Tool options and Done along the top, clear of the rulers. Beside them the canvas is free. */
    optionsDock: 'pointer-events-none absolute inset-x-3 top-8 z-10 @container flex justify-center',
    /** Done stays at the end of the row, and gets a row of its own on a very narrow canvas. */
    options:
      'pointer-events-auto flex min-w-0 items-end justify-end gap-1 rounded-xl bg-panel p-1 shadow-(--floating-bar-shadow) @max-[14rem]:flex-wrap',
    /** What has no room in one row goes on in the next, so that all of it stays in sight. */
    choices: 'flex min-w-0 flex-wrap items-center gap-1 *:shrink-0',
    /** Options that stay together when the row is too short for all of them. */
    group: 'flex max-w-full flex-wrap items-center gap-1 *:shrink-0',
    /** Beside the last row, however many there are. */
    end: 'flex h-7 shrink-0 items-center gap-1',
    /** The pressed button of the toolbar says it too, so it goes first where room is short. */
    toolName: 'hidden px-1.5 text-xs whitespace-nowrap text-surface @md:inline',
    /** Fields keep the width their name and value need. */
    number: 'w-28 flex-none',
    angle: 'w-24 flex-none',
    /** The tools go on in a second row as well, instead of scrolling out of sight. */
    toolsDock: 'w-max max-w-[calc(100%-1.5rem)]',
    tools: 'flex-wrap justify-center overflow-visible',
    /** Tools that go on in the next row together. */
    toolCluster: 'flex items-center gap-0.5',
    /** The line before the colors, only where all tools are sure to share one row. */
    toolsApart: 'hidden @min-[44rem]/picture:block',
    separator: 'mx-0.5 h-5 w-px shrink-0 bg-border',
    /** A line between options and actions, only where both are sure to share one row. */
    apart: 'mx-0.5 hidden h-5 w-px shrink-0 bg-border @min-[56rem]:block',
    spinner: 'size-3.5 shrink-0 animate-spin text-muted motion-reduce:animate-none',
    more: 'flex w-72 max-w-[calc(100vw-1rem)] flex-col gap-2.5 p-3',
    row: 'flex min-h-6 items-center justify-between gap-3 text-xs text-surface',
    hint: 'text-xs text-muted',
    /** What to do next. On a short bar only a screen reader says it. */
    barHint: 'sr-only px-1 text-xs text-muted @min-[56rem]:not-sr-only',
    lineColor: 'inline-block size-2 shrink-0 rounded-full',
    busy: 'flex items-center gap-1.5',
    progress: 'w-40',
    select: 'w-32 shrink-0',
    /** Both colors as overlapping squares, the main one in front. */
    colors: 'relative mx-1 size-8',
    color: [
      'absolute size-5 cursor-pointer rounded border border-border p-0 shadow-sm outline-1 -outline-offset-2 outline-white/60',
      focusStyles.ringStrong
    ],
    front: 'inset-s-0.5 top-0.5 z-1',
    back: 'inset-e-0.5 bottom-0.5',
    fields: 'grid grid-cols-2 gap-3',
    field: 'flex min-w-0 flex-col gap-1 text-2xs text-muted'
  },
  variants: {
    mobile: {
      true: {
        optionsDock: 'top-[calc(env(safe-area-inset-top)+0.5rem)]',
        /** Above the drawer's own bar, where the editor's toolbar sits on a phone. */
        toolsDock: 'bottom-[calc(env(safe-area-inset-bottom)+4.25rem)]'
      },
      false: {}
    }
  },
  defaultVariants: { mobile: false }
} as const

export type PaintingTheme = typeof paintingTheme
export default paintingTheme
