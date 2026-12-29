/** Starts the app as far as its first-run offers, and prints what that decided and stored. */
import { nextTick } from 'vue'

import { offerAISetupOnFirstRun } from '@/app/ai/models/settings/onboarding/dialog'
import { RUNS_HIDDEN } from '@/app/automation/mcp/local-app'
import { appPreferences } from '@/app/settings/preferences/store'

const PREFERENCES = 'open-pencil:preferences:v1'

// oxlint-disable-next-line @open-pencil/runtime/no-direct-storage-access -- Reads what was really stored.
const read = () => window.localStorage.getItem(PREFERENCES)
const storedAtOnce = read()
const welcomed = offerAISetupOnFirstRun({ inTour: false })
await nextTick()
const stored = read()
// What a tab that still runs an earlier version stores has no editor mode.
const newValue = JSON.stringify({ version: 1, onboarding: { aiSetup: 'done' } })
window.dispatchEvent(
  // oxlint-disable-next-line @open-pencil/runtime/no-direct-storage-access -- Names where it was stored.
  new StorageEvent('storage', { key: PREFERENCES, newValue, storageArea: window.localStorage })
)
await nextTick()
const { editor, onboarding } = appPreferences.value
process.stdout.write(
  JSON.stringify({
    hidden: RUNS_HIDDEN,
    welcomed,
    storedAtOnce,
    stored,
    fromOtherTab: { editor, onboarding }
  })
)
process.exit(0)
