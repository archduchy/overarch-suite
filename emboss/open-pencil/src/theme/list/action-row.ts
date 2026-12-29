import { focusStyles } from '@open-pencil/theme'

export default {
  slots: {
    root: [
      'group flex w-full cursor-pointer items-center gap-3 rounded border border-border bg-panel-field px-3 py-2 text-start whitespace-normal transition-colors enabled:hover:bg-panel-field-hover disabled:cursor-not-allowed disabled:opacity-50 chrome:min-h-10.5 chrome:rounded-(--chrome-radius-menu) chrome:border-0 chrome:bg-(--chrome-group) chrome:px-4 chrome:shadow-(--chrome-group-rim) chrome:enabled:hover:bg-hover chrome:disabled:cursor-default chrome:disabled:opacity-45',
      focusStyles.ring
    ],
    leading: 'flex shrink-0 items-center justify-center text-muted',
    body: 'min-w-0 flex-1',
    label: 'block truncate text-2xs font-medium text-surface chrome:text-sm',
    description: 'block text-3xs break-words text-muted',
    trailing: 'flex shrink-0 items-center gap-1 text-muted'
  }
} as const
