import { describe, expect, test } from 'bun:test'

import { asDouble } from '@open-pencil/test-support/doubles'

import { nextTourStep, startTour, tourRun, tourShortcuts } from '@/app/tour'

import { runningTour, useTourPage } from '#tests/helpers/tour/page'

useTourPage()

function press(id: string): unknown {
  const shortcut = tourShortcuts().find((entry) => entry.id === id)
  return shortcut?.run(asDouble<KeyboardEvent>({}))
}

describe('the keys of the tour', () => {
  test('leave Escape and F6 to others while there is no tour', () => {
    expect([press('tour-stop'), press('tour-focus')]).toEqual([false, false])
  })

  test('Escape stops the tour, but first gets out of a drawing tool', async () => {
    await startTour()
    const { store } = runningTour()
    store.setTool('RECTANGLE')
    expect(press('tour-stop')).toBe(false)
    expect(tourRun.value).not.toBeNull()
    store.setTool('SELECT')
    expect(press('tour-stop')).toBe(true)
    expect(tourRun.value).toBeNull()
  })

  test('Escape right after a step is still meant for the step', async () => {
    await startTour()
    const { store, layers } = runningTour()
    store.select([layers.title])
    expect(press('tour-stop')).toBe(false)
    nextTourStep()
    expect(press('tour-stop')).toBe(true)
  })
})
