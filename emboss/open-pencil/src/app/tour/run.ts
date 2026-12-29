import { useDebounceFn, useEventListener } from '@vueuse/core'
import { isEqual } from 'es-toolkit'
import {
  computed,
  effectScope,
  nextTick,
  onScopeDispose,
  shallowReadonly,
  shallowRef,
  watch,
  type EffectScope
} from 'vue'

import type { Vector } from '@open-pencil/scene-graph/primitives'
import { SECOND_MS, sleep } from '@open-pencil/std/timing'
import { formatShortcut } from '@open-pencil/vue/editor/commands'
import { useViewportKind } from '@open-pencil/vue/editor/viewport-kind'
import { messageStores } from '@open-pencil/vue/i18n'

import { propertiesTab } from '@/app/ai/chat/panel'
import { fitPageToViewport } from '@/app/document/io/browser'
import type { EditorStore } from '@/app/editor/session'
import { showsSimple } from '@/app/editor/simple'
import { updateTourState } from '@/app/settings/preferences/store'
import { isShown, reveal } from '@/app/shell/reveal'
import { toast } from '@/app/shell/ui'
import { activeTab, closeTab, createTab, getActiveTabId, getTabById, switchTab } from '@/app/tabs'

import { practiceDocument } from './document'
import { watchOwnWork } from './own-work'
import {
  ballPlace,
  isPickedAlone,
  pick,
  readyToSave,
  TOUR_STEPS,
  type Practice,
  type TourEvent,
  type TourStep,
  type TourTarget
} from './steps'
import {
  canComeBack,
  clearOfNotices,
  holdsFocus,
  isAboutTarget,
  practiceCanvas,
  targetRect
} from './target'

/** How long the panel takes to fill in for another layer and scroll there. */
const SETTLED_MS = 0.6 * SECOND_MS
/** Between the last change of the window's size and the target coming back into view. */
const RESIZED_MS = 0.2 * SECOND_MS
/** The small screen fills a large window no more than this, so its parts stay easy to grab. */
const MAX_ZOOM = 1.25

export interface TourRun extends Practice {
  tabId: string
  /** The tab in front when the tour began, which comes back when it ends. */
  from: string
  /** What had the keyboard's focus then, which it goes back to. */
  opener: Element | null
  /** The panel's tab when the tour began; it is kept between visits, so the tour puts it back. */
  panelTab: typeof propertiesTab.value
  scope: EffectScope
  /** What the document is called until the person names it. */
  name: string
  /** Whether there is work of the person's own in the document right now. */
  hasOwnWork: () => boolean
  /** Set once such work counts for good, also when it is taken back. */
  made: boolean
  /** Set once the document is saved, shared, or kept: an ordinary one, whatever is in it. */
  theirs: boolean
}

const running = shallowRef<TourRun | null>(null)
const index = shallowRef(0)
const done = shallowRef(false)
const nothingToUndo = shallowRef(false)
const ballBack = shallowRef(false)
const pointerHeld = shallowRef(false)
/** Where the ball was before what happens next. */
let ballWas: Vector | undefined
/** Calls off bringing a place in the panel into view, once the step or the tour is over. */
let showing: AbortController | null = null
/** Whether what just happened is what the step in front asks for. */
let isIt: (event: TourEvent) => boolean = () => false

const { isMobile } = useViewportKind()

/** The tour under way, or null. */
export const tourRun = shallowReadonly(running)
/** How many steps are behind; as many as there are once the tour has shown them all. */
export const tourIndex = shallowReadonly(index)
/** Whether the step in front was just done, until the tour moves on. */
export const tourStepDone = shallowReadonly(done)
/** Whether the practice document has nothing to undo, which the step about undo then says. */
export const tourNothingToUndo = shallowReadonly(nothingToUndo)
/** Whether what the step about undo took back was a move of the ball, which its card then says. */
export const tourBallBack = shallowReadonly(ballBack)
/** Whether the mouse or a finger is down, as in a drag, which nothing should interrupt. */
export const tourPointerHeld = shallowReadonly(pointerHeld)
/** Whether the window is too narrow for the tour: the phone layout has other places for things. */
export const tourTooNarrow = computed(() => isMobile.value)
/** The step in front, or undefined once all were shown. */
export const tourStep = computed<TourStep | undefined>(() =>
  running.value ? TOUR_STEPS[index.value] : undefined
)

/** What the step in front is about, in the editor as it is now. */
export function tourTarget(): TourTarget | undefined {
  const run = running.value ?? undefined
  return run && tourStep.value?.target(run, { nothingToUndo: nothingToUndo.value })
}

function notice(run: TourRun, event: TourEvent): void {
  if (running.value !== run) return
  const ball = ballPlace(run)
  if (!done.value && tourStep.value && isIt(event)) {
    ballBack.value = !isEqual(ball, ballWas)
    done.value = true
  }
  ballWas = ball
  // Taking back the only change leaves nothing either, but then the step is done.
  if (!done.value) nothingToUndo.value = !run.store.undo.canUndo
}

/**
 * Decides whether the document is still only practice, which goes away without a question, or
 * holds work of the person's own and is then like any other: it asks to be saved, has a recovery
 * copy, and stays open after the tour.
 */
function judge(run: TourRun): void {
  const { store } = run
  if (isTheirs(store)) run.theirs = true
  const own =
    run.hasOwnWork() || store.state.documentName !== run.name || store.state.penState !== null
  // The step asks to take something back, so what goes then was not given up.
  if (own && running.value === run && tourStep.value?.id === 'undo') run.made = true
  const practice = !run.theirs && !run.made && !own
  if (practice === store.state.practice) return
  store.state.practice = practice
  // Its first recovery copy would otherwise wait for the next edit.
  if (!practice && store.hasUnsavedChanges()) store.keepNewDocument()
}

function makeTheirs(run: TourRun): void {
  run.theirs = true
  judge(run)
}

/** Keeps what was typed so far, since the card was pressed in the middle of typing. */
function endTyping({ store }: TourRun): void {
  if (store.state.editingTextId !== null) store.commitTextEdit()
}

/** Shows a step; `typing` leaves the text open that the person is typing in, for the step to use. */
function goTo(next: number, { typing = false } = {}): void {
  const run = running.value
  if (!run) return
  showing?.abort()
  // What `begin` does to the document is not the person's doing.
  isIt = () => false
  if (!typing) endTyping(run)
  const left = tourTarget()
  index.value = Math.max(0, Math.min(next, TOUR_STEPS.length))
  done.value = false
  nothingToUndo.value = !run.store.undo.canUndo
  const step = tourStep.value
  if (!step) {
    updateTourState('done')
    return
  }
  isIt = step.begin(run)
  ballWas = ballPlace(run)
  judge(run)
  const target = tourTarget()
  // A closed picker leaves the focus on its control, which would go on standing out in the panel
  // as if this step were about it.
  if (left && target && 'layer' in target && holdsFocus(left))
    practiceCanvas(run.store)?.focus({ preventScroll: true })
  showTourTarget()
}

/** Moves to the next step, or past the last one to the end card. */
export function nextTourStep(): void {
  goTo(index.value + 1)
}

export function previousTourStep(): void {
  goTo(index.value - 1)
}

/**
 * Brings what the step is about back into view: its layer, or its place in the panel with the
 * layer it belongs to picked again. The keyboard's focus stays where it is.
 */
export function showTourTarget(): void {
  const run = running.value
  const target = tourTarget()
  if (!run || !target) return
  // Not a layer that shows already: the drawing moves only when it has to.
  if ('layer' in target) {
    run.store.revealNodes([target.layer], 0)
    return
  }
  // Nothing in the panel is about a layer that was deleted.
  if (!canComeBack(run.store, target)) return
  if (target.picked && !isPickedAlone(run.store, target.picked)) {
    endTyping(run)
    pick(run, target.picked)
  }
  void showPlace(run, target)
}

/**
 * Scrolls the panel to a place in it. The panel may still be filling in for the layer just picked,
 * which moves the place away again, so it looks once more when that has settled.
 */
async function showPlace(run: TourRun, target: Extract<TourTarget, { places: unknown }>) {
  showing?.abort()
  showing = new AbortController()
  const { signal } = showing
  await nextTick()
  for (let tries = 0; tries < 2; tries++) {
    if (signal.aborted) return
    if (tries > 0 && targetRect(run.store, target)) break
    await reveal(target.reveal, { quiet: true, signal })
    await sleep(SETTLED_MS)
  }
  if (!signal.aborted) clearOfNotices(target, signal)
}

/** Does the step in front for the person; the tour then notices it as if they had. */
export async function doTourStep(): Promise<void> {
  const run = running.value
  if (!run) return
  // Which may well have been the step.
  endTyping(run)
  // It may change or take back something of theirs.
  if (!run.store.state.practice) run.made = true
  if (!done.value) await tourStep.value?.doIt(run)
}

/** Stops the tour, and says where to find it again unless it was over anyway. */
export async function stopTour(): Promise<void> {
  await stop(true)
}

async function stop(goBack: boolean): Promise<void> {
  const midway = tourStep.value !== undefined
  const kept = await end(goBack)
  if (midway && !kept)
    toast.info(messageStores.tour.get().stopped({ search: formatShortcut('Mod+K') ?? '' }))
}

/** Ends the tour and leaves its document with the person, as one of their own. */
export async function keepTourDocument(): Promise<void> {
  const run = running.value
  if (!run) return
  makeTheirs(run)
  await end(false)
}

/**
 * Forgets the tour and closes its document without a question, unless the person made it theirs or
 * made something of their own in it: then it stays open, and in front if it was. Resolves whether
 * it stayed for such work, which a message has then said.
 * `goBack` shows the tab the tour began from; one the person went to themselves stays in front.
 */
async function end(goBack: boolean): Promise<boolean> {
  const run = running.value
  if (!run) return false
  const { store } = run
  const midway = tourStep.value !== undefined
  // Closing the tab is what ended it when there is none any more.
  if (getTabById(run.tabId)) {
    endTyping(run)
    judge(run)
  }
  showing?.abort()
  running.value = null
  index.value = 0
  done.value = false
  pointerHeld.value = false
  isIt = () => false
  run.scope.stop()
  propertiesTab.value = run.panelTab
  if (!getTabById(run.tabId)) return false
  if (!store.state.practice) {
    // The end card has said it already.
    if (!run.theirs && midway)
      toast.info(messageStores.tour.get().kept({ name: store.state.documentName }))
    return !run.theirs
  }
  if (goBack) switchTab(run.from)
  await closeTab(run.tabId, 'discard')
  if (!goBack) return false
  await nextTick()
  const { opener } = run
  if (opener instanceof HTMLElement && isShown(opener)) opener.focus({ preventScroll: true })
  return false
}

/** A document that is saved somewhere or shared is the person's, and stays when the tour ends. */
function isTheirs(store: EditorStore): boolean {
  return (
    store.getDocumentFilePath() !== null ||
    store.getDocumentFileHandle() !== null ||
    store.getStorageBinding() !== null ||
    // Saved as a download, by a browser that gives no access to files.
    store.getDownloadName() !== null ||
    store.state.hosted ||
    store.state.roomKeepsEdits
  )
}

/** What tells of a change to the document, recorded in the history or not. */
const DOCUMENT_EVENTS = [
  'node:created',
  'node:updated',
  'node:deleted',
  'node:reparented',
  'node:reordered',
  'history:changed',
  'edit:discarded',
  'edit:unrecorded',
  'document:color-space-changed',
  'document:libraries-changed',
  'document:kind-changed'
] as const

function follow(run: TourRun): void {
  const { store, tabId } = run
  const changed = () => judge(run)
  const off = [
    ...DOCUMENT_EVENTS.map((event) => store.onEditorEvent(event, changed)),
    store.onEditorEvent('selection:changed', () => notice(run, { kind: 'selection' })),
    store.onEditorEvent('text:edit-ended', () => notice(run, { kind: 'text-ended' })),
    store.onEditorEvent('history:changed', (change) => notice(run, { kind: 'history', change })),
    // Another document came into the tab, which is no longer the tour's.
    store.onEditorEvent('graph:replaced', () => {
      run.theirs = true
      store.state.practice = false
      if (running.value === run) void end(false)
    })
  ]
  run.scope.run(() => {
    store.onExported(() => notice(run, { kind: 'picture-saved' }))
    watch(
      () => isTheirs(store),
      (theirs) => {
        if (theirs) makeTheirs(run)
      },
      { flush: 'sync' }
    )
    // A path under the pen is no layer yet, so nothing else tells of it.
    watch([() => store.state.documentName, () => store.state.penState], changed, { flush: 'sync' })
    // Going to another tab, or closing this one, is a way to stop.
    watch(
      () => activeTab.value?.id !== tabId,
      (elsewhere) => {
        if (!elsewhere || running.value !== run) return
        // Closed by the person, it needs no word on having stopped.
        void (getTabById(tabId) ? stop(false) : end(false))
      }
    )
    // A double-click on the word picks it and is in the middle of the next step already.
    watch(
      () => store.state.editingTextId,
      (editing) => {
        if (tourStep.value?.id === 'pick' && editing === run.layers.title)
          goTo(index.value + 1, { typing: true })
      }
    )
    // The two editors save a picture with different buttons, and the card names the one shown.
    watch(
      () => showsSimple(store.state),
      () => {
        if (tourStep.value?.id === 'save' && !done.value) readyToSave(run)
      }
    )
    // What the person picked instead stays picked until they ask for the target back.
    const showAgain = useDebounceFn(() => {
      const target = tourTarget()
      if (target && isAboutTarget(store, target)) showTourTarget()
    }, RESIZED_MS)
    useEventListener(window, 'resize', () => void showAgain())
    const hold = (held: boolean) => () => {
      pointerHeld.value = held
    }
    useEventListener(window, 'pointerdown', hold(true), { capture: true })
    useEventListener(window, ['pointerup', 'pointercancel'], hold(false), { capture: true })
    onScopeDispose(() => off.forEach((stop) => stop()))
  })
}

/** Puts the whole screen in view once the canvas has a size and the words have their font. */
async function fitScreen(run: TourRun): Promise<void> {
  const { store, layers } = run
  await store.canvasReady
  await store.loadFontsForNodes([layers.screen])
  if (running.value === run) await fitPageToViewport(store, undefined, { maxZoom: MAX_ZOOM })
}

/**
 * Starts the tour on a document of its own, in a tab of its own; only ever because the person
 * asked. Asked for again while it runs, it starts over. Resolves whether it started: not in a
 * window as narrow as a phone's, which a message then says.
 */
export async function startTour(): Promise<boolean> {
  const messages = messageStores.tour.get()
  if (tourTooNarrow.value) {
    toast.info(messages.narrowStart)
    return false
  }
  const from = running.value?.from ?? getActiveTabId()
  const opener = running.value?.opener ?? document.activeElement
  const panelTab = running.value?.panelTab ?? propertiesTab.value
  await end(true)

  const { graph, layers } = practiceDocument({
    screen: messages.screen,
    hello: messages.hello,
    ball: messages.ball,
    button: messages.button,
    buttonWord: messages.buttonWord
  })
  const { id: tabId, store } = createTab(undefined, graph)
  store.state.documentName = messages.documentName
  store.state.practice = true
  const run: TourRun = {
    tabId,
    store,
    layers,
    newTitle: messages.helloChanged,
    from,
    opener,
    panelTab,
    scope: effectScope(true),
    name: messages.documentName,
    hasOwnWork: watchOwnWork(graph, layers),
    made: false,
    theirs: false
  }
  running.value = run
  follow(run)
  goTo(0)
  void fitScreen(run)
  return true
}
