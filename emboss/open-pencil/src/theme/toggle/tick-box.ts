import { focusStyles } from '@open-pencil/theme'

export default {
  slots: {
    root: [
      'flex size-4 shrink-0 items-center justify-center rounded border border-border bg-panel-field text-on-accent transition-colors hover:border-accent/60 data-[state=checked]:border-accent data-[state=checked]:bg-accent data-[state=indeterminate]:border-accent data-[state=indeterminate]:bg-accent disabled:opacity-50 chrome:size-4.25 chrome:rounded-[0.3125rem] chrome:border-0 chrome:bg-(--chrome-fill) chrome:shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--color-surface)_22%,transparent)] chrome:data-[state=checked]:bg-accent chrome:data-[state=checked]:shadow-none chrome:data-[state=indeterminate]:bg-accent',
      focusStyles.ring,
      // Inside, the ring would be the accent on the accent once it is ticked.
      'chrome:focus-visible:outline-offset-2'
    ],
    indicator: 'flex items-center justify-center'
  }
}
