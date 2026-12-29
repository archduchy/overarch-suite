import { computed } from 'vue'

import { aiSetupDialogOpen, aiSetupUnderway } from '@/app/ai/models/settings/onboarding/dialog'

import { joinStep } from './join'

/*
 * A clicked link can ask to join a board at any moment, also over the welcome a first start shows.
 * The two never stack: joining comes before the welcome, which returns when nobody joined and
 * otherwise waits for the next start, and joining waits for a setup already under way, whose
 * answers would be lost.
 */

export const joinDialogShown = computed(() => joinStep.value !== null && !aiSetupUnderway.value)

export const aiSetupShown = computed(
  () => aiSetupDialogOpen.value && (joinStep.value === null || aiSetupUnderway.value)
)
