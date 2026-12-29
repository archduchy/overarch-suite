import type { AutomationTarget } from '@/app/automation/bridge/target'
import { notePlayedBy } from '@/app/collab/hosting/boards'
import type { EditorStore } from '@/app/editor/active-store'
import { canPrototype } from '@/app/editor/prototype/open'
import { showPageForAgent } from '@/app/presence/registry'
import { switchTab } from '@/app/tabs'

import { needed, type AppToolArgs, type AppToolHandler } from './types'

type Args = AppToolArgs<'present'>

/** What plays in the window now, as every action answers. */
function onShow({ state, graph }: EditorStore) {
  const named = (id: string) => ({ id, name: graph.getNode(id)?.name })
  const { prototype, presentation, motionPlayhead } = state
  return {
    ...(prototype && {
      prototype: {
        screen: named(prototype.screenId),
        started_at: prototype.startId,
        screens: prototype.screenIds.map(named),
        ...(prototype.view?.sizing && { sizing: prototype.view.sizing }),
        ...(prototype.view?.hideDevice && { device_hidden: true })
      }
    }),
    ...(presentation && {
      presentation: {
        slide: named(presentation.slideIds[presentation.index]),
        number: presentation.index + 1,
        slides: presentation.slideIds.map(named),
        build_steps: `${presentation.played} of ${presentation.steps} played`
      }
    }),
    ...(motionPlayhead && {
      motion: { frame: motionPlayhead.frameId, time: motionPlayhead.time }
    }),
    playing: Boolean(prototype ?? presentation)
  }
}

/** Playing fills the window, so the document and page it plays come to the front first. */
async function bringForward({ store, documentId, pageId }: AutomationTarget): Promise<void> {
  switchTab(documentId)
  if (store.state.currentPageId !== pageId) await showPageForAgent(store, pageId)
}

async function start(target: AutomationTarget, { id }: Args): Promise<void> {
  const { store } = target
  if (id !== undefined && !store.graph.getNode(id)) throw new Error(`Node "${id}" not found`)
  await bringForward(target)
  const before = store.state.prototype
  // Noted first: what happens by itself can happen as soon as it plays.
  notePlayedBy(store, 'tool')
  const playing = canPrototype(store)
    ? store.presentPrototype(id)
    : store.present(id) || store.presentFrames(id === undefined ? undefined : [id])
  if (!playing) {
    if (!before) notePlayedBy(store, 'person')
    throw new Error(
      id === undefined
        ? 'This page has no screens or slides to play'
        : `${id} is no screen or slide of this page`
    )
  }
}

function step(store: EditorStore, by: 1 | -1): void {
  if (store.state.prototype) {
    notePlayedBy(store, 'tool')
    store.stepPrototype(by)
  } else if (store.state.presentation) {
    if (by === 1) store.presentNext()
    else store.presentPrevious()
  } else throw new Error('Nothing is playing; start it first')
}

function goTo(store: EditorStore, id: string): void {
  const { prototype, presentation } = store.state
  if (prototype) {
    if (!prototype.screenIds.includes(id)) throw new Error(`${id} is no screen of this prototype`)
    notePlayedBy(store, 'tool')
    store.restartPrototype(id)
  } else if (presentation) {
    const index = presentation.slideIds.indexOf(id)
    if (index === -1) throw new Error(`${id} is no slide of this presentation`)
    store.presentSlide(index)
  } else throw new Error('Nothing is playing; start it first')
}

function restart(store: EditorStore): void {
  if (store.state.prototype) {
    notePlayedBy(store, 'tool')
    store.restartPrototype()
  } else if (store.state.presentation) store.presentSlide(0)
  else throw new Error('Nothing is playing; start it first')
}

async function playMotion(target: AutomationTarget, frameId: string): Promise<void> {
  if (!target.store.graph.getNode(frameId)) throw new Error(`Node "${frameId}" not found`)
  await bringForward(target)
  target.store.playMotion(frameId)
}

function pauseMotion(store: EditorStore, { id, time }: Args): void {
  store.pauseMotion()
  if (time === undefined) return
  const frameId = id ?? store.state.motionPlayhead?.frameId
  store.setMotionPlayhead(needed(frameId, 'id', 'time'), time)
}

function applyView(store: EditorStore, { hide_device, sizing }: Args): void {
  if (hide_device === undefined && sizing === undefined) return
  if (!store.state.prototype) {
    throw new Error('hide_device and sizing are for a playing prototype; start it first')
  }
  store.setPrototypeView({
    ...(hide_device !== undefined && { hideDevice: hide_device }),
    ...(sizing !== undefined && { sizing })
  })
}

export const present: AppToolHandler<'present'> = async (target, args) => {
  const { store } = target
  const { action, id } = args
  if (action === 'start') await start(target, args)
  else if (action === 'next') step(store, 1)
  else if (action === 'previous') step(store, -1)
  else if (action === 'go_to') goTo(store, needed(id, 'id', action))
  else if (action === 'restart') restart(store)
  else if (action === 'play_motion') await playMotion(target, needed(id, 'id', action))
  else if (action === 'pause_motion') pauseMotion(store, args)
  else if (action === 'stop') {
    if (store.state.prototype) store.stopPrototype()
    if (store.state.presentation) store.stopPresenting()
  }
  if (action !== 'stop') applyView(store, args)
  return onShow(store)
}
