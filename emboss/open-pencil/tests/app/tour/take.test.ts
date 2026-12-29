import 'fake-indexeddb/auto'
import { expect, test } from 'bun:test'

import { getActiveTabId, getTabsSnapshot } from '@/app/tabs'
import { tourRun } from '@/app/tour'
import { takeTour } from '@/app/tour/take'

import { later } from '#tests/helpers/async'
import { runningTour, useTourPage } from '#tests/helpers/tour/page'

const { home } = useTourPage()

const tabIds = () => getTabsSnapshot().map(({ id }) => id)

test('pressed twice at once, one tour starts and goes on', async () => {
  await Promise.all([takeTour(), takeTour()])
  await later(100)
  expect(tourRun.value).not.toBeNull()
  expect(tabIds()).toEqual([home(), runningTour().tabId])
  expect(getActiveTabId()).toBe(runningTour().tabId)
})

test('asked for again later, it starts over', async () => {
  await takeTour()
  const first = runningTour().tabId
  await takeTour()
  expect(runningTour().tabId).not.toBe(first)
  expect(tabIds()).toEqual([home(), runningTour().tabId])
})
