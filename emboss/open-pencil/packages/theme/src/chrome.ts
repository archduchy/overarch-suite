/**
 * The shapes shared by chrome's controls: 31px pills on a tinted, lit surface. Each class carries
 * the `chrome:` variant, so a component can take them in its one theme and stay as it is in the
 * editor's panels.
 */
const press =
  'chrome:transition-[background-color,color,scale] chrome:duration-200 chrome:active:not-disabled:scale-96 chrome:motion-reduce:transition-none chrome:motion-reduce:active:scale-100'

/** What a control that cannot be used looks like: faded, with the plain pointer. */
const disabled = 'chrome:disabled:cursor-default chrome:disabled:opacity-45'

export const chromeStyles = {
  press,
  disabled,
  /** The tint and edge of a normal button, which lights up under the pointer. */
  control:
    'chrome:border-0 chrome:text-surface chrome:chrome-control chrome:chrome-sheen chrome:enabled:hover:bg-(--chrome-control-hover) chrome:disabled:hover:bg-(--chrome-control)',
  /**
   * A text field or the button of a select: a button's height, and only the ring on focus. A field
   * around an input of its own has the ring while the text in it has the keyboard's focus.
   */
  field:
    'chrome:h-7.75 chrome:rounded-full chrome:border-0 chrome:px-3.25 chrome:text-xs chrome:chrome-control chrome:hover:bg-(--chrome-control) chrome:focus:shadow-(--chrome-control-shadow) chrome:focus:ring-0 chrome:focus:bg-(--chrome-control) chrome:focus-within:bg-(--chrome-control) chrome:focus-visible:chrome-ring chrome:focus-visible:ring-0 chrome:has-[:is(input,[contenteditable=true]):focus-visible]:chrome-ring',
  /** A field whose value cannot be used, edged in the error colour. */
  invalid: 'chrome:[--chrome-control-shadow:inset_0_0_0_1px_var(--color-error)]'
} as const
