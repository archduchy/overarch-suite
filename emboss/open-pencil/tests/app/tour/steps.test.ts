import { describe, expect, spyOn, test } from 'bun:test'

import { nextTick } from 'vue'

import {
  doTourStep,
  nextTourStep,
  previousTourStep,
  startTour,
  tourIndex,
  tourNothingToUndo,
  tourStep,
  tourStepDone,
  tourTarget,
  TOUR_STEPS
} from '@/app/tour'

import { runningTour, useTourPage } from '#tests/helpers/tour/page'

useTourPage()

async function tourAt(id: (typeof TOUR_STEPS)[number]['id']) {
  await startTour()
  while (tourStep.value && tourStep.value.id !== id) nextTourStep()
  return runningTour()
}

describe('the steps of the tour', () => {
  test('begin undone, and are done by what they ask for', async () => {
    const { store, layers } = await tourAt('pick')
    expect(tourStepDone.value).toBe(false)
    store.select([layers.ball])
    expect(tourStepDone.value).toBe(false)
    store.select([layers.title])
    expect(tourStepDone.value).toBe(true)
  })

  test('changing the words counts once the typing has ended', async () => {
    const { store, layers } = await tourAt('text')
    expect([...store.state.selectedIds]).toEqual([layers.title])
    store.startTextEditing(layers.title)
    store.graph.updateNode(layers.title, { text: 'Good morning' })
    store.select([layers.title])
    expect(tourStepDone.value).toBe(false)
    store.commitTextEdit()
    expect(tourStepDone.value).toBe(true)
  })

  test('pressing the card while typing keeps the words and ends the typing', async () => {
    const { store, layers } = await tourAt('text')
    store.startTextEditing(layers.title)
    store.graph.updateNode(layers.title, { text: 'Good morning' })
    await doTourStep()
    expect(store.state.editingTextId).toBeNull()
    expect(store.graph.getNode(layers.title)?.text).toBe('Good morning')
    expect(tourStepDone.value).toBe(true)
    store.startTextEditing(layers.title)
    nextTourStep()
    expect(store.state.editingTextId).toBeNull()
    expect([tourStep.value?.id, tourStepDone.value]).toEqual(['color', false])
  })

  test('a double-click on the word goes to the next step and leaves the text open', async () => {
    const { store, layers } = await tourAt('pick')
    store.select([layers.title])
    store.startTextEditing(layers.title)
    await nextTick()
    expect([tourStep.value?.id, tourStepDone.value]).toEqual(['text', false])
    expect(store.state.editingTextId).toBe(layers.title)
    store.graph.updateNode(layers.title, { text: 'Good morning' })
    store.commitTextEdit()
    expect(tourStepDone.value).toBe(true)
  })

  test('typing nothing new is not a change of the words', async () => {
    const { store, layers } = await tourAt('text')
    store.startTextEditing(layers.title)
    store.commitTextEdit()
    expect(tourStepDone.value).toBe(false)
  })

  test('another layer moved or painted is not the step', async () => {
    const { store, layers } = await tourAt('move')
    expect([...store.state.selectedIds]).toEqual([layers.ball])
    store.updateNodeWithUndo(layers.title, { x: 5 }, 'Move')
    store.updateNodeWithUndo(layers.ball, { opacity: 0.5 }, 'Change opacity')
    expect(tourStepDone.value).toBe(false)
    store.updateNodeWithUndo(layers.ball, { x: 5 }, 'Move')
    expect(tourStepDone.value).toBe(true)
  })

  test('undo asks for a change first when there is none to take back', async () => {
    const { store, layers } = await tourAt('undo')
    expect(tourNothingToUndo.value).toBe(true)
    store.undoAction()
    expect(tourStepDone.value).toBe(false)
    store.updateNodeWithUndo(layers.ball, { x: 5 }, 'Move')
    expect([tourNothingToUndo.value, tourStepDone.value]).toEqual([false, false])
    store.undoAction()
    expect(tourStepDone.value).toBe(true)
  })

  test('each can be done for the person, one undo step each', async () => {
    await startTour()
    const { store } = runningTour()
    const saved = spyOn(store, 'exportSelection').mockResolvedValue(undefined)
    for (const { id } of TOUR_STEPS.slice(0, -1)) {
      expect(tourStep.value?.id).toBe(id)
      expect(tourStepDone.value).toBe(false)
      await doTourStep()
      expect({ id, done: tourStepDone.value }).toEqual({ id, done: true })
      nextTourStep()
    }
    await doTourStep()
    expect(saved).toHaveBeenCalledTimes(1)
    // A picture the person called off is not a saved one.
    expect(tourStepDone.value).toBe(false)
    for (const label of ['words', 'color']) {
      expect({ label, undone: store.undo.canUndo }).toEqual({ label, undone: true })
      store.undoAction()
    }
    expect(store.undo.canUndo).toBe(false)
  })

  test('each can be skipped and gone back to, and asks again', async () => {
    await tourAt('move')
    await doTourStep()
    expect(tourStepDone.value).toBe(true)
    previousTourStep()
    expect([tourStep.value?.id, tourStepDone.value]).toEqual(['color', false])
    nextTourStep()
    expect([tourStep.value?.id, tourStepDone.value]).toEqual(['move', false])
    for (let more = 0; more < 5; more++) nextTourStep()
    expect(tourIndex.value).toBe(TOUR_STEPS.length)
    expect(tourStep.value).toBeUndefined()
    previousTourStep()
    expect(tourStep.value?.id).toBe('save')
  })

  test('with nothing to take back the undo step makes a change first, then takes it back', async () => {
    const { store, layers } = await tourAt('undo')
    const at = () => store.graph.getNode(layers.ball)?.x
    const before = at()
    expect(tourTarget()).toEqual({ layer: layers.ball })
    await doTourStep()
    expect(at()).not.toBe(before)
    expect([tourNothingToUndo.value, tourStepDone.value]).toEqual([false, false])
    expect(tourTarget()).toMatchObject({ reveal: { testId: 'menubar-edit' } })
    await doTourStep()
    expect(at()).toBe(before)
    // Nothing is left to take back, but the card still shows where that was done.
    expect([tourNothingToUndo.value, tourStepDone.value]).toEqual([false, true])
    expect(tourTarget()).toMatchObject({ reveal: { testId: 'menubar-edit' } })
  })

  test('a layer the person deleted leaves its step harmless', async () => {
    const { store, layers } = await tourAt('color')
    store.graph.deleteNode(layers.ball)
    store.graph.deleteNode(layers.button)
    await doTourStep()
    expect(tourStepDone.value).toBe(false)
    nextTourStep()
    await doTourStep()
    expect([tourStep.value?.id, tourStepDone.value]).toEqual(['move', false])
  })
})
