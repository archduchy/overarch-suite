import { focusStyles } from '@open-pencil/theme'

/**
 * A paint row whose swatch button covers it whole, so a click anywhere opens the colour picker. The
 * opacity and variable controls stay above it.
 */
const simplePaintTheme = {
  slots: {
    field: [
      'relative [&_[data-slot=swatch-trigger]]:after:absolute [&_[data-slot=swatch-trigger]]:after:inset-0',
      '[&_[data-slot=binding]]:relative [&_[data-slot=binding]]:z-1',
      '[&_[data-property=opacity]]:relative [&_[data-property=opacity]]:z-1'
    ],
    word: 'min-w-0 flex-1 truncate text-2xs text-surface',
    /** The picker's kinds of paint, each by its name. */
    kinds: 'flex flex-wrap items-center gap-1',
    kind: [
      'h-7 cursor-pointer rounded border-none bg-transparent px-1.5 text-2xs font-medium text-muted transition-colors hover:bg-hover hover:text-surface aria-pressed:bg-hover aria-pressed:text-surface motion-reduce:transition-none',
      focusStyles.ring
    ],
    /** The picker's named values under the color area, their labels in one column. */
    rows: 'flex flex-col gap-2',
    row: 'flex items-center gap-2',
    label: 'w-13 flex-none text-2xs text-muted',
    hexInput:
      'h-6 min-w-0 flex-1 rounded border border-transparent bg-panel-field px-1.5 font-mono text-2xs text-surface outline-none hover:bg-panel-field-hover focus:border-panel-focus',
    slider: 'min-w-0 flex-1',
    percent: 'w-14 flex-none',
    /** The document's own colors, and what More holds, each under a line and its name. */
    group: 'flex flex-col gap-1.5 border-t border-border pt-2.5',
    heading: 'text-2xs text-muted',
    /** Its padding leaves room for the focus ring of the swatches at its edge. */
    swatches: '-m-1 flex max-h-24 flex-wrap gap-1.5 overflow-y-auto p-1',
    swatch: ['size-6 cursor-pointer rounded border border-border p-0', focusStyles.ringStrong],
    more: 'border-t border-border pt-2.5',
    moreTrigger: 'h-6 rounded text-2xs font-medium',
    moreBody: 'flex flex-col gap-2.5 pt-2'
  }
}

export type SimplePaintTheme = typeof simplePaintTheme
export default simplePaintTheme
