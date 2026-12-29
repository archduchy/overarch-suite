import 'fake-indexeddb/auto'
import { describe, expect, test } from 'bun:test'

import { propertiesTab } from '@/app/ai/chat/panel'
import { appPreferences, updateTourState } from '@/app/settings/preferences/store'
import { listOpenDocuments } from '@/app/shell/handover/leave'
import { toast } from '@/app/shell/ui'
import {
  allTabs,
  createDocumentTab,
  getActiveTabId,
  getTabsSnapshot,
  prepareForClose,
  switchTab
} from '@/app/tabs'
import {
  doTourStep,
  keepTourDocument,
  nextTourStep,
  startTour,
  stopTour,
  TOUR_STEPS,
  tourIndex,
  tourRun,
  tourStep
} from '@/app/tour'

import { later } from '#tests/helpers/async'
import { runningTour, useTourPage } from '#tests/helpers/tour/page'

const { home } = useTourPage()

const tabIds = () => getTabsSnapshot().map(({ id }) => id)
const anyUnsaved = () => allTabs.value.some(({ isDirty }) => isDirty)
const tourState = () => appPreferences.value.onboarding.tour

describe('starting and stopping the tour', () => {
  test('stopped midway it leaves nothing behind, and goes back to where it began', async () => {
    const settings = JSON.stringify(appPreferences.value)
    const tabs = tabIds()
    propertiesTab.value = 'ai'
    await startTour()
    expect(tabIds()).toHaveLength(tabs.length + 1)
    await doTourStep()
    nextTourStep()
    await doTourStep()
    expect(runningTour().store.undo.canUndo).toBe(true)
    await stopTour()
    expect(tourRun.value).toBeNull()
    expect(tabIds()).toEqual(tabs)
    expect(getActiveTabId()).toBe(home())
    expect(propertiesTab.value).toBe('ai')
    expect(JSON.stringify(appPreferences.value)).toBe(settings)
    expect(toast.toasts.value).toHaveLength(1)
  })

  test('stopped while it still looks for its place in the panel, it stops looking', async () => {
    await startTour()
    nextTourStep()
    nextTourStep()
    expect(tourStep.value?.id).toBe('color')
    await later(0)
    let looks = 0
    const { querySelectorAll } = document
    document.querySelectorAll = (selector: string) => {
      looks++
      return querySelectorAll.call(document, selector)
    }
    await later(100)
    expect(looks).toBeGreaterThan(0)
    await stopTour()
    looks = 0
    await later(200)
    expect(looks).toBe(0)
  })

  test('its document never asks to be saved, not even when the window closes', async () => {
    await startTour()
    nextTourStep()
    await doTourStep()
    expect(anyUnsaved()).toBe(false)
    expect(await prepareForClose()).toBe(true)
  })

  test('its document is not taken along to another window', async () => {
    const own = createDocumentTab('design')
    own.store.updateNodeWithUndo(own.store.state.currentPageId, { name: 'Mine' }, 'Rename page')
    await startTour()
    const { documents, active } = await listOpenDocuments(false)
    expect(documents.map(({ id }) => id)).toEqual([own.id])
    expect(active).toBeNull()
  })

  test('a design that is open keeps its place, its changes, and its undo', async () => {
    const own = createDocumentTab('design')
    const page = own.store.state.currentPageId
    own.store.updateNodeWithUndo(page, { name: 'Mine' }, 'Rename page')
    await startTour()
    expect(runningTour().store).not.toBe(own.store)
    nextTourStep()
    await doTourStep()
    await stopTour()
    expect(getActiveTabId()).toBe(own.id)
    expect(own.store.graph.getNode(page)?.name).toBe('Mine')
    expect(own.store.undo.canUndo).toBe(true)
    expect(own.store.hasUnsavedChanges()).toBe(true)
  })

  test('started again while it runs, it starts over with one document', async () => {
    await startTour()
    const first = runningTour()
    nextTourStep()
    await startTour()
    expect(runningTour().tabId).not.toBe(first.tabId)
    expect(tourIndex.value).toBe(0)
    expect(tabIds()).toEqual([home(), runningTour().tabId])
    await stopTour()
    expect(getActiveTabId()).toBe(home())
  })

  test('going to another tab stops it and stays there', async () => {
    const own = createDocumentTab('design')
    switchTab(home())
    await startTour()
    switchTab(own.id)
    // Closing a tab clears its recovery copy first, which takes a few turns of the event loop.
    for (let tries = 0; tries < 50 && tabIds().length > 2; tries++) await later(10)
    expect(tourRun.value).toBeNull()
    expect(tabIds()).toEqual([home(), own.id])
    expect(getActiveTabId()).toBe(own.id)
    expect(toast.toasts.value.map(({ message }) => message)).toEqual([
      expect.stringContaining('The tour stopped.')
    ])
  })

  test('shown to the end it counts as taken; dismissed it stays dismissed when stopped', async () => {
    updateTourState('dismissed')
    await startTour()
    await stopTour()
    expect(tourState()).toBe('dismissed')
    await startTour()
    for (const _ of TOUR_STEPS) nextTourStep()
    expect(tourStep.value).toBeUndefined()
    expect(tourState()).toBe('done')
    const said = toast.toasts.value.length
    await stopTour()
    expect(tabIds()).toEqual([home()])
    expect(toast.toasts.value).toHaveLength(said)
  })

  test('the screen can be kept, and is then a design like any other', async () => {
    await startTour()
    const { tabId, store } = runningTour()
    nextTourStep()
    await doTourStep()
    await keepTourDocument()
    expect(tourRun.value).toBeNull()
    expect(getActiveTabId()).toBe(tabId)
    expect(store.state.practice).toBe(false)
    expect(anyUnsaved()).toBe(true)
  })
})
