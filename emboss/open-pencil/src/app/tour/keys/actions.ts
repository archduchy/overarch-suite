import { testIdSelector } from '@open-pencil/vue/testing'

import { stopTour, tourPointerHeld, tourRun, tourStepDone, tourTarget, type TourRun } from '../run'
import { panelControl, targetControl } from '../target'
import { provideTourKeys } from './shortcuts'

function focusedIn(element: Element | null): boolean {
  return element?.contains(document.activeElement) ?? false
}

/** The control the step in front wants pressed, such as the button's color, until that is done. */
function controlToPress({ store }: TourRun): HTMLElement | null {
  const target = tourTarget()
  if (tourStepDone.value || !target || 'layer' in target || !target.picked) return null
  return panelControl(store, target)
}

/**
 * Takes the keyboard from the card to what the step is about, and from anywhere else to the card.
 * A step about a control in the panel says to press this key and then Enter, wherever the focus is
 * by then, so its control comes before the card.
 * False without a tour, or under a dialog, which keeps the focus to itself.
 */
function switchFocus(): boolean {
  const run = tourRun.value
  const card = document.querySelector(testIdSelector('tour-card'))
  if (!run || !card || card.closest('[inert], [aria-hidden=true]')) return false
  const control = controlToPress(run)
  if (focusedIn(card)) targetControl(run.store, tourTarget())?.focus()
  else if (control && !focusedIn(control)) control.focus()
  else card.querySelector<HTMLElement>('[data-tour-title]')?.focus()
  return true
}

/**
 * Stops the tour on Escape when nothing else has a use for the key: a drag, a drawing tool, a
 * path being edited. The keyboard itself holds it back for text being edited and open pickers.
 * Right after a step the key is most likely still meant for the step, such as ending the text.
 */
function stopOnEscape(): boolean {
  const run = tourRun.value
  if (!run || tourStepDone.value || tourPointerHeld.value) return false
  const { activeTool, nodeEditState, penState, pencilState } = run.store.state
  if (activeTool !== 'SELECT' || nodeEditState || penState || pencilState) return false
  void stopTour()
  return true
}

provideTourKeys({ switchFocus, stopOnEscape })
