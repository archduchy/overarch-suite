import 'fake-indexeddb/auto'
import { afterEach, describe, expect, test } from 'bun:test'

import { nextTick } from 'vue'

import { asDouble } from '@open-pencil/test-support/doubles'

import { updateEditorMode } from '@/app/settings/preferences/store'
import {
  canComeBack,
  nextTourStep,
  showTourTarget,
  startTour,
  targetRect,
  tourShortcuts,
  tourStep,
  tourStepDone,
  tourTarget,
  type TOUR_STEPS,
  type TourRun
} from '@/app/tour'

import { runningTour, useTourPage } from '#tests/helpers/tour/page'
import { focused, focusOn, useTourPanel } from '#tests/helpers/tour/panel'

useTourPage()
useTourPanel()
afterEach(() => updateEditorMode('full'))

async function tourAt(id: (typeof TOUR_STEPS)[number]['id']): Promise<TourRun> {
  await startTour()
  while (tourStep.value && tourStep.value.id !== id) nextTourStep()
  return runningTour()
}

function target() {
  const found = tourTarget()
  if (!found) throw new Error('The step is about nothing')
  return found
}

const PANEL_STEPS = [
  { step: 'color', layer: 'button', control: 'color' },
  { step: 'save', layer: 'screen', control: 'export' }
] as const

describe.each(PANEL_STEPS)('the $step step, about a control in the panel', (about) => {
  test('is out of sight while its layer is not picked, and "Show it" picks it again', async () => {
    const { store, layers } = await tourAt(about.step)
    const own = layers[about.layer]
    expect(targetRect(store, target())).not.toBeNull()
    for (const others of [[], [layers.title], [layers.title, layers.ball]]) {
      store.select(others)
      expect(targetRect(store, target())).toBeNull()
      expect(canComeBack(store, target())).toBe(true)
      showTourTarget()
      expect([...store.state.selectedIds]).toEqual([own])
      expect(targetRect(store, target())).not.toBeNull()
    }
    expect([tourStep.value?.id, tourStepDone.value]).toEqual([about.step, false])
    expect(store.undo.canUndo).toBe(false)
    expect(store.state.practice).toBe(true)
  })

  test('"Show it" keeps the words being typed', async () => {
    const { store, layers } = await tourAt(about.step)
    store.select([layers.title])
    store.startTextEditing(layers.title)
    store.graph.updateNode(layers.title, { text: 'Good morning' })
    showTourTarget()
    expect(store.state.editingTextId).toBeNull()
    expect(store.graph.getNode(layers.title)?.text).toBe('Good morning')
    expect([...store.state.selectedIds]).toEqual([layers[about.layer]])
  })

  test('is gone with its layer, whatever else is picked', async () => {
    const { store, layers } = await tourAt(about.step)
    store.select([layers[about.layer]])
    store.deleteSelected()
    const other = store.createShape('RECTANGLE', 400, 0, 40, 40)
    store.select([other])
    expect(targetRect(store, target())).toBeNull()
    expect(canComeBack(store, target())).toBe(false)
    showTourTarget()
    expect([...store.state.selectedIds]).toEqual([other])
  })

  test('takes the focus on F6 from the canvas, as from the card, and gives it back', async () => {
    const { store, layers } = await tourAt(about.step)
    const press = () =>
      tourShortcuts()
        .find(({ id }) => id === 'tour-focus')
        ?.run(asDouble<KeyboardEvent>({}))
    focusOn('canvas')
    expect(press()).toBe(true)
    expect(focused()).toBe(about.control)
    press()
    expect(focused()).toBe('card')
    press()
    expect(focused()).toBe(about.control)
    // Another layer's control is not what the step is about.
    store.select([layers.title])
    focusOn('canvas')
    press()
    expect(focused()).toBe('card')
  })
})

test('F6 goes to the card once the step is done, and in steps on the canvas', async () => {
  const { store, layers } = await tourAt('color')
  const press = () =>
    tourShortcuts()
      .find(({ id }) => id === 'tour-focus')
      ?.run(asDouble<KeyboardEvent>({}))
  store.updateNodeWithUndo(layers.button, { fills: [] }, 'Remove fill')
  expect(tourStepDone.value).toBe(true)
  focusOn('canvas')
  press()
  expect(focused()).toBe('card')
  nextTourStep()
  focusOn('canvas')
  press()
  expect(focused()).toBe('card')
  press()
  expect(focused()).toBe('canvas')
})

describe('switching editors in the save step', () => {
  const settings = ({ store, layers }: TourRun) =>
    store.graph.getNode(layers.screen)?.exportSettings.map(({ format }) => format)

  test('leaves the button that the card names', async () => {
    const run = await tourAt('save')
    expect(settings(run)).toEqual(['png'])
    updateEditorMode('simple')
    await nextTick()
    expect(settings(run)).toEqual([])
    updateEditorMode('full')
    await nextTick()
    expect(settings(run)).toEqual(['png'])
    expect([tourStep.value?.id, tourStepDone.value]).toEqual(['save', false])
    expect(run.store.undo.canUndo).toBe(false)
    expect(run.store.state.practice).toBe(true)
  })

  test('keeps export settings of the person’s own, and changes nothing in other steps', async () => {
    const run = await tourAt('color')
    updateEditorMode('simple')
    await nextTick()
    expect(settings(run)).toEqual([])
    updateEditorMode('full')
    await nextTick()
    expect(settings(run)).toEqual([])
    while (tourStep.value?.id !== 'save') nextTourStep()
    run.store.updateNodeWithUndo(
      run.layers.screen,
      { exportSettings: [{ scale: 2, format: 'jpg' }] },
      'Export settings'
    )
    updateEditorMode('simple')
    await nextTick()
    expect(settings(run)).toEqual(['jpg'])
  })
})
