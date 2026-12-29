import type { AppMenuGroupSchema } from './types'

/** The Help menu: the shortcuts, the tour, a sample file, and diagnostics kept on this device. */
export const HELP_MENU: AppMenuGroupSchema = {
  // Last, where every platform expects it; macOS adds its menu search here (`desktop/src/menu`).
  label: 'Help',
  items: [
    {
      id: 'help-shortcuts',
      label: 'Keyboard Shortcuts',
      handler: 'shell',
      palette: { keywords: ['hotkeys', 'keys', 'shortcuts'] }
    },
    { id: 'tour.start', label: 'Take the Tour', handler: 'shell' },
    { id: 'open-tour', label: 'Open the Sample File', handler: 'shell' },
    { type: 'separator' },
    {
      id: 'diagnostics',
      label: 'Diagnostics…',
      handler: 'shell',
      palette: { keywords: ['log', 'report', 'bug', 'problem', 'troubleshoot'] }
    }
  ]
}
