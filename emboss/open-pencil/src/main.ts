import { claimEditor, IS_LOCAL_APP } from '@/app/automation/mcp/local-app'
import { startOwnWindow } from '@/app/shell/own-window/start'
import { reportBootFailure, runSupportGate } from '@/app/shell/support/gate'
import { OPEN_ELSEWHERE_NOTICE } from '@/app/shell/support/guidance'
import { renderSupportNotice } from '@/app/shell/support/render'

// Keep this module free of the app bundle: it must evaluate on engines that
// cannot run the app so it can explain why (see src/app/shell/support/).
async function start(): Promise<void> {
  if (!(await runSupportGate())) return
  try {
    // Loading the app already starts a recovery session, which only the one editor may have.
    if (IS_LOCAL_APP && !(await claimEditor())) {
      renderSupportNotice(OPEN_ELSEWHERE_NOTICE)
      return
    }
    const { boot } = await import('./boot')
    await boot()
  } catch (error) {
    await reportBootFailure(error)
  }
}

startOwnWindow()
void start()
