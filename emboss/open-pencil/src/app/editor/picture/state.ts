import { shallowReactive } from 'vue'

import type { RemovalOptions } from '@open-pencil/core/images'

import type { EditorStore } from '@/app/editor/active-store'

import type { BackgroundRemover } from './background/client'
import type { BackgroundOutcome } from './background/protocol'

/** A background removal under way, which shows as busy and can be stopped. */
export interface RemovalRun {
  nodeIds: ReadonlySet<string>
  /** Which of the pictures it is on, from 1. */
  current: number
  count: number
  cancel: () => void
}

/** What the dialog that shows a removal before it is made opens on. */
export interface RemovalPreview {
  nodeId: string
  /** The picture the layer shows, which the removal replaces. */
  hash: string
  /** The picture with its background, which every try starts from. */
  source: string
  options: RemovalOptions
  /** The worker that has read the picture, and what it made of it, when it was tried already. */
  tried: { remover: BackgroundRemover; outcome: BackgroundOutcome } | null
}

/** How a picture's background went, to try again from there. */
export interface RemovalRecord {
  options: RemovalOptions
  /** The picture it was made from, with everything painted on it by then. */
  source: string
  /** Whether background inside a hole is still there. */
  holeKept: boolean
}

/** What the picture controls of one document are doing; none of it is saved. */
export interface PictureState {
  run: RemovalRun | null
  preview: RemovalPreview | null
  /** The layer whose picture the crop dialog is open on. */
  cropping: string | null
  /** By the hash of the picture without its background. */
  records: Map<string, RemovalRecord>
}

/**
 * Stops what runs for a document that closes, and lets the worker of a preview go that nobody will
 * answer any more.
 */
export function closePictureWork(store: EditorStore): void {
  const state = states.get(store)
  if (!state) return
  state.run?.cancel()
  state.preview?.tried?.remover.close()
  state.preview = null
}

const states = new WeakMap<EditorStore, PictureState>()

export function pictureState(store: EditorStore): PictureState {
  let state = states.get(store)
  if (!state) {
    state = shallowReactive<PictureState>({
      run: null,
      preview: null,
      cropping: null,
      records: shallowReactive(new Map())
    })
    states.set(store, state)
  }
  return state
}
