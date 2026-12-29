import { focusStyles } from '@open-pencil/theme'

/** Prototype connections over the canvas: the arrows, the handles they start from, and flows. */
export default {
  slots: {
    // Below the toolbar and other floating UI, above the canvas, as comment pins are.
    layer: 'pointer-events-none absolute inset-0 z-0 overflow-hidden',
    // Everything sits at its zoomed canvas position in here; panning only moves this layer.
    content: 'absolute top-0 inset-s-0',
    arrows: 'absolute top-0 inset-s-0 size-px overflow-visible',
    arrow: 'group/arrow cursor-pointer outline-none data-dimmed:opacity-40',
    // What the pointer takes hold of: wider than the line it lies on.
    grip: '[pointer-events:stroke] fill-none stroke-transparent stroke-[0.75rem]',
    line: 'fill-none stroke-accent stroke-2 group-hover/arrow:stroke-3 group-focus-visible/arrow:stroke-3',
    head: 'fill-accent',
    handle: [
      'pointer-events-auto absolute size-3.5 -translate-x-1/2 -translate-y-1/2 cursor-crosshair touch-none rounded-full border-2 border-accent bg-white p-0 hover:scale-125 motion-safe:transition-transform',
      focusStyles.ringStrong
    ],
    target: 'absolute rounded-xs ring-2 ring-accent',
    flow: [
      'pointer-events-auto absolute flex h-6 max-w-40 -translate-x-full cursor-pointer items-center gap-1 rounded border-none bg-accent px-1.5 text-2xs text-white select-none',
      focusStyles.ringStrong
    ],
    flowIcon: 'size-3 shrink-0 fill-current',
    flowName: 'min-w-0 truncate'
  }
} as const
