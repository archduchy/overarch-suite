import { isEqual } from 'es-toolkit'

import { parseColor } from '@open-pencil/scene-graph/color'
import type { Vector } from '@open-pencil/scene-graph/primitives'
import type { HistoryChange } from '@open-pencil/scene-graph/undo'
import { messageStores } from '@open-pencil/vue/i18n'

import type { EditorStore } from '@/app/editor/session'
import { showsSimple } from '@/app/editor/simple'
import { shownPlace, type RevealPlace, type RevealTarget } from '@/app/shell/reveal'
import { IS_TAURI } from '@/constants'

import { AS_PICTURE, type PracticeLayers } from './document'

/** What the person did, as the steps hear of it. */
export type TourEvent =
  | { kind: 'selection' }
  | { kind: 'text-ended' }
  | { kind: 'history'; change: HistoryChange }
  | { kind: 'picture-saved' }

/** What a step is about: a layer on the canvas, or a control in the editor. */
export type TourTarget =
  | { layer: string }
  | {
      /** The layer they are about, when the panel shows them only for the layer that is picked. */
      picked?: string
      /** The first of these that shows is what the card points at. */
      places: readonly RevealPlace[]
      /** What the keyboard goes to, when not the place itself. */
      control?: RevealPlace
      /** How to bring the place back when it is hidden. */
      reveal: RevealTarget
    }

export interface Practice {
  store: EditorStore
  layers: PracticeLayers
  /** The words "Do it for me" writes. */
  newTitle: string
}

/** What a step says and points at may depend on. */
export interface StepState {
  /** The document has nothing to take back, or had not when the step was still open. */
  nothingToUndo: boolean
}

export interface TourStep {
  id: 'pick' | 'text' | 'color' | 'move' | 'undo' | 'save'
  /** Gets the document ready and says, for each thing that happens after, whether that was it. */
  begin(practice: Practice): (event: TourEvent) => boolean
  target(practice: Practice, state: StepState): TourTarget
  /** Does the step for the person, as they would, so it is noticed the same way. */
  doIt(practice: Practice): void | Promise<void>
}

const NEW_COLOR = '#0f766e'
/** How far "Do it for me" moves the ball. */
const MOVED_BY = { x: 72, y: -40 }

/** Whether the layer is still there and the only one picked, so the panel is about it. */
export function isPickedAlone(store: EditorStore, id: string): boolean {
  const { selectedIds } = store.state
  return selectedIds.size === 1 && selectedIds.has(id) && store.graph.getNode(id) !== undefined
}

/** Picks the layer alone, unless it already is. */
export function pick({ store }: Practice, id: string): void {
  if (store.graph.getNode(id) && !isPickedAlone(store, id)) store.select([id])
}

function isPicked({ store }: Practice, id: string): boolean {
  return store.state.selectedIds.has(id)
}

const SAVE_CONTROLS: readonly RevealPlace[] = [
  { section: 'export', testId: 'simple-save-picture' },
  { section: 'export', testId: 'export-button' }
]
const UNDO_BUTTON = { testId: 'simple-toolbar-undo' }

/** Where undo is: a button in the simple editor, else the Edit menu, then Undo in it once open. */
function undoPlaces(store: EditorStore) {
  if (showsSimple(store.state) && shownPlace(UNDO_BUTTON)) return [UNDO_BUTTON]
  const menu = { testId: `menubar-${messageStores.menu.get().edit.toLowerCase()}` }
  return [{ testId: 'menu-edit.undo' }, menu]
}

/**
 * Gives the screen what the way to save a picture in the editor as it is now needs: a row with an
 * Export button in the full one, none in the simple one. Not a step of the person's own, so
 * nothing to undo; settings they made themselves stay.
 */
export function readyToSave({ store, layers }: Practice): void {
  const screen = store.graph.getNode(layers.screen)
  if (!screen) return
  const { exportSettings: given } = screen
  if (given.length > 0 && !isEqual(given, AS_PICTURE)) return
  const wanted = showsSimple(store.state) ? [] : AS_PICTURE
  if (!isEqual(given, wanted)) store.graph.updateNode(screen.id, { exportSettings: [...wanted] })
}

/** Where the ball is on its page, or undefined once it was deleted. */
export function ballPlace({ store, layers }: Practice): Vector | undefined {
  return store.graph.getNode(layers.ball) && store.graph.getAbsolutePosition(layers.ball)
}

/** Moves the ball for the person. */
function moveBall({ store, layers }: Practice): void {
  const ball = store.graph.getNode(layers.ball)
  if (!ball) return
  const { x, y } = ball
  store.updateNodeWithUndo(ball.id, { x: x + MOVED_BY.x, y: y + MOVED_BY.y }, 'Move')
}

/** The tour, in order. Each step starts without the thing it asks for. */
export const TOUR_STEPS: readonly TourStep[] = [
  {
    id: 'pick',
    begin(practice) {
      practice.store.clearSelection()
      return () => isPicked(practice, practice.layers.title)
    },
    target: ({ layers }) => ({ layer: layers.title }),
    doIt: (practice) => pick(practice, practice.layers.title)
  },
  {
    id: 'text',
    begin(practice) {
      const { store, layers } = practice
      const words = () => store.graph.getNode(layers.title)?.text
      pick(practice, layers.title)
      const before = words()
      return () => {
        const now = words()
        return now !== undefined && now !== before && store.state.editingTextId !== layers.title
      }
    },
    target: ({ layers }) => ({ layer: layers.title }),
    doIt({ store, layers, newTitle }) {
      const now = store.graph.getNode(layers.title)?.text
      // Asked for again after a step back, so there is still something to change.
      const text = now === newTitle ? `${newTitle}!` : newTitle
      store.updateNodeWithUndo(layers.title, { text }, 'Edit text')
    }
  },
  {
    id: 'color',
    begin(practice) {
      const { store, layers } = practice
      const paints = () => structuredClone(store.graph.getNode(layers.button)?.fills)
      pick(practice, layers.button)
      const before = paints()
      return ({ kind }) => kind === 'history' && !isEqual(paints(), before)
    },
    target: ({ layers }) => ({
      picked: layers.button,
      places: [{ section: 'fill' }],
      control: { section: 'fill', testId: 'fill-picker-swatch' },
      reveal: { section: 'fill' }
    }),
    doIt({ store, layers }) {
      const color = parseColor(NEW_COLOR)
      store.updateNodeWithUndo(
        layers.button,
        { fills: [{ type: 'SOLID', color, opacity: 1, visible: true }] },
        'Change fill color'
      )
    }
  },
  {
    id: 'move',
    begin(practice) {
      pick(practice, practice.layers.ball)
      const before = ballPlace(practice)
      return ({ kind }) => {
        const now = ballPlace(practice)
        return kind === 'history' && now !== undefined && !isEqual(now, before)
      }
    },
    target: ({ layers }) => ({ layer: layers.ball }),
    doIt: moveBall
  },
  {
    id: 'undo',
    begin: () => (event) => event.kind === 'history' && event.change === 'undo',
    target({ store, layers }, { nothingToUndo }) {
      if (nothingToUndo || IS_TAURI) return { layer: layers.ball }
      const places = undoPlaces(store)
      return { places, reveal: places[places.length - 1] }
    },
    // Without a change to take back it makes one first, so there is something to see.
    doIt(practice) {
      if (practice.store.undo.canUndo) practice.store.undoAction()
      else moveBall(practice)
    }
  },
  {
    id: 'save',
    begin(practice) {
      readyToSave(practice)
      pick(practice, practice.layers.screen)
      return ({ kind }) => kind === 'picture-saved'
    },
    target: ({ layers }) => ({
      picked: layers.screen,
      places: [...SAVE_CONTROLS, { section: 'export' }],
      reveal: { section: 'export' }
    }),
    async doIt(practice) {
      pick(practice, practice.layers.screen)
      await practice.store.exportSelection(1, 'png')
    }
  }
]
