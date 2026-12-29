import { afterEach, beforeEach } from 'bun:test'

import { Window } from 'happy-dom'

import { updateTourState } from '@/app/settings/preferences/store'
import { closeTab, createHomeTab, getTabsSnapshot, switchTab } from '@/app/tabs'
import { stopTour, tourRun } from '@/app/tour'

import { useAutomationHandlerGlobals } from '#tests/helpers/automation/handlers'
import { clearToasts } from '#tests/helpers/toasts'

/** Each test starts on Home, as a new person does, in a page with nothing on it. */
export function useTourPage(): { home: () => string } {
  let home = ''
  useAutomationHandlerGlobals()

  beforeEach(() => {
    const { document, HTMLElement } = new Window()
    Object.assign(globalThis, { document, HTMLElement })
    home = createHomeTab().id
    switchTab(home)
    updateTourState('pending')
  })

  afterEach(async () => {
    if (tourRun.value) await stopTour()
    for (const { id } of getTabsSnapshot()) await closeTab(id, 'discard')
    Reflect.deleteProperty(globalThis, 'HTMLElement')
    updateTourState('pending')
    clearToasts()
  })
  return { home: () => home }
}

/** The tour under way; fails the test without one. */
export function runningTour() {
  const run = tourRun.value
  if (!run) throw new Error('No tour is running')
  return run
}
