/** The value field: an input holding pills and operators, with the result at its end. */
export default {
  slots: {
    root: [
      'relative flex h-auto min-h-7 cursor-text items-end gap-1.5 py-0.75 focus-within:border-panel-focus focus-within:ring-1 focus-within:ring-accent/25 data-[invalid]:border-error data-[invalid]:focus-within:border-error',
      // A field's height in chrome, from which it grows with its lines like a text area.
      'chrome:h-auto chrome:min-h-7.75 chrome:rounded-xl chrome:py-[0.34375rem] chrome:focus-within:shadow-(--chrome-control-shadow) chrome:focus-within:ring-0'
    ],
    /** What the field holds, such as CSS, muted at its start. */
    prefix: 'shrink-0 self-start leading-5 text-muted',
    editor: 'flex min-w-0 flex-1 *:min-w-0 *:flex-1',
    /** Buttons over the field's top right corner, which the text's first line keeps clear. */
    actions: 'absolute top-0.75 inset-e-2 flex h-5 items-center chrome:top-[0.34375rem]'
  }
} as const
