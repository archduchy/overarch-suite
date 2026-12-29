import { openTourFromMenu } from '@/app/demo/document'
import { openSettingsDialog } from '@/app/settings/dialog'
import { openShortcutsDialog } from '@/app/shell/shortcuts/dialog'
import { takeTour } from '@/app/tour/take'

/**
 * The Help menu's actions, the same in the web app's menu, the command palette, and the desktop
 * app's. None of them leaves the app.
 */
export function createHelpMenuActions(): Record<string, () => void> {
  return {
    'help-shortcuts': openShortcutsDialog,
    'tour.start': () => void takeTour(),
    'open-tour': openTourFromMenu,
    diagnostics: () => openSettingsDialog('diagnostics')
  }
}
