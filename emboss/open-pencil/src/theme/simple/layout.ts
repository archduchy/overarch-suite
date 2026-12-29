/** Auto layout in the simple editor: each choice under its name, two number fields to a row. */
export default {
  slots: {
    root: 'flex flex-col gap-2',
    /** Keeps its ground under the pointer: the words on the lighter one fall below 4.5:1. */
    choices: 'flex w-full hover:bg-panel-field',
    /** A control drawn as an icon alone, beside its name. */
    named: 'flex items-center justify-between gap-2 text-xs text-surface'
  }
} as const
