import { ref } from 'vue'

import { aiModelSettings } from '@/app/ai/models/store'
import { RUNS_HIDDEN } from '@/app/automation/mcp/local-app'
import { appPreferences, updateAISetupState } from '@/app/settings/preferences/store'

import { isUnconfiguredModelSettings } from './apply'
import { isAISetupSkipped } from './skipped'

/** `welcome` introduces OpenPencil first; `guided` starts at the setup questions. */
export type AISetupEntry = 'welcome' | 'guided'

export const aiSetupDialogOpen = ref(false)
export const aiSetupEntry = ref<AISetupEntry>('guided')
/** The welcome points to the tour, except when it is offered over the tour itself. */
export const aiSetupOffersTour = ref(true)

/** Whether the person is answering the setup's questions, past its welcome. */
export const aiSetupUnderway = ref(false)

export function openAISetup(entry: AISetupEntry = 'guided', offersTour = true): void {
  aiSetupEntry.value = entry
  aiSetupOffersTour.value = offersTour
  aiSetupDialogOpen.value = true
}

/** Closing guided setup in any way counts as done, so the welcome is offered only once. */
export function closeAISetup(): void {
  aiSetupDialogOpen.value = false
  updateAISetupState('done')
}

/** Puts off a welcome nobody has answered: it counts as not seen, and the next start offers it. */
export function postponeAIWelcome(): void {
  if (aiSetupEntry.value !== 'welcome' || aiSetupUnderway.value) return
  aiSetupDialogOpen.value = false
}

/**
 * Offers the welcome to a fresh install; anyone who already configured AI, or whose installation
 * turned it off, never sees it. Settings and the chat panel still open the setup.
 * Returns whether the welcome opened.
 */
export function offerAISetupOnFirstRun({ inTour }: { inTour: boolean }): boolean {
  // The native test binary starts every run with an empty data store.
  if (import.meta.env.MODE === 'native-test') return false
  // Without a window nobody would see it; the first window offers it.
  if (RUNS_HIDDEN) return false
  if (appPreferences.value.onboarding.aiSetup === 'done') return false
  if (!isUnconfiguredModelSettings(aiModelSettings.value) || isAISetupSkipped(document.cookie)) {
    updateAISetupState('done')
    return false
  }
  openAISetup('welcome', !inTour)
  return true
}
