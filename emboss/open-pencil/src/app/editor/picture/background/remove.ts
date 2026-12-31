import { HOST_LIMITS } from '@open-pencil/collab/hosting'
import { DEFAULT_REMOVAL, type RemovalOptions } from '@open-pencil/core/images'
import { asPaintedPicture } from '@open-pencil/scene-graph/images'
import { isAbortError } from '@open-pencil/std/errors'
import { messageStores } from '@open-pencil/vue/i18n'

import { isGuestBoard } from '@/app/collab/hosting/boards'
import { ownEditorStore, type EditorStore } from '@/app/editor/active-store'
import { pictureMode } from '@/app/editor/picture-mode/state'
import { toast } from '@/app/shell/ui'

import {
  arrivedStep,
  pictureMayChange,
  settleAdjusting,
  showMaskedPicture,
  showPicture
} from '../edits'
import {
  isPictureLocked,
  isPictureMoving,
  isPicturePainted,
  pictureStillShown,
  type ShownPicture
} from '../shown'
import { pictureState, type RemovalPreview } from '../state'
import { openBackgroundRemover, type BackgroundRemover } from './client'
import type { BackgroundOutcome } from './protocol'
import { isBackgroundRemoved, keptPicture, removalSource, replacesMask } from './removed'

const REMOVE_LABEL = 'Remove background'

type Done = Extract<BackgroundOutcome, { status: 'done' }>
type Refusal = Extract<BackgroundOutcome, { status: 'refused' }>['reason']

/** Why nothing was removed, for the person who asked. */
export function refusalMessage(reason: Refusal): string {
  const messages = messageStores.picture.get()
  const why: Record<Refusal, string> = {
    busy: messages.refusedBusy,
    clear: messages.refusedClear,
    empty: messages.refusedEmpty,
    'too-large': messages.tooLarge
  }
  return why[reason]
}

interface Removal {
  nodeId: string
  /** The picture the layer showed when it was asked for. */
  hash: string
  /** The picture with its background that it is made from. */
  source: string
  options: RemovalOptions
  done: Done
}

/** Has a layer show its picture without the background, which a mask hides from now on. */
function showRemoval(store: EditorStore, picture: ShownPicture, { source, done }: Removal): string {
  // What was painted is still in it, so it is known as painted wherever it goes.
  const isPainted = isPicturePainted(store, source)
  const add = (png: Uint8Array) => store.storeImage(isPainted ? asPaintedPicture(png) : png)
  const { png, parts } = done
  const hash = add(png)
  // The way back stays the one to the very first picture.
  const original = picture.original ?? source
  if (parts) {
    const colors = parts.colors ? add(parts.colors) : source
    const mask = store.storeImage(parts.mask)
    const kept = { source: colors, mask, original }
    showMaskedPicture(store, picture, hash, kept, REMOVE_LABEL)
  } else showPicture(store, picture, hash, original, REMOVE_LABEL)
  return hash
}

/**
 * Shows the pictures without their backgrounds, as one undo step. A layer that went, was locked,
 * or shows another picture by now is left alone; returns how many took theirs.
 */
export function applyRemovals(store: EditorStore, removals: readonly Removal[]): number {
  settleAdjusting(
    store,
    removals.map(({ nodeId }) => nodeId)
  )
  const ready = removals.flatMap((removal) => {
    const picture = pictureStillShown(store, removal.nodeId, removal.hash)
    return picture && !isPictureLocked(store, picture) ? [{ ...removal, picture }] : []
  })
  if (ready.length === 0) return 0
  const { records } = pictureState(store)
  store.recordEdit(arrivedStep(REMOVE_LABEL), () => {
    for (const { picture, ...removal } of ready) {
      const { source, options, done } = removal
      const hash = showRemoval(store, picture, removal)
      records.set(hash, { options, source, holeKept: done.holes && !options.holes })
    }
  })
  return ready.length
}

/** How much a removal puts in the document, in bytes. */
const sizeOf = ({ png, parts }: Done): number =>
  png.byteLength + (parts?.colors?.byteLength ?? 0) + (parts?.mask.byteLength ?? 0)

/** Most of what one edit may hold on someone else's board that goes to pictures, in bytes. */
const MOST_AT_ONCE = HOST_LIMITS.messageBytes * 0.8

/**
 * The first of these that fit in one edit. A host refuses a larger one as a whole, and the guest's
 * board then loads again without any of it.
 */
function takenAtOnce(store: EditorStore, removals: readonly Removal[]): readonly Removal[] {
  if (!isGuestBoard(store)) return removals
  let bytes = 0
  const over = removals.findIndex(({ done }) => (bytes += sizeOf(done)) > MOST_AT_ONCE)
  return over > 0 ? removals.slice(0, over) : removals
}

/** One picture's background removal: made, waiting for a look, or why there is none. */
type Attempt =
  | { status: 'sure'; removal: Removal }
  | { status: 'unsure'; preview: RemovalPreview; close: () => void }
  | { status: 'none'; why: string; failed?: boolean }

/** Tries one picture in a worker of its own, which `track` is told of so it can be stopped. */
async function attempt(
  store: EditorStore,
  picture: ShownPicture,
  options: RemovalOptions,
  track: (remover: BackgroundRemover) => void
): Promise<Attempt> {
  const messages = messageStores.picture.get()
  const { node, hash } = picture
  const from = removalSource(store, picture)
  const kept = await keptPicture(store, from)
  if (!kept) {
    return {
      status: 'none',
      why: from === hash ? messages.missingPicture : messages.missingOriginal
    }
  }
  const remover = openBackgroundRemover(kept.bytes)
  track(remover)
  let handedOver = false
  try {
    const outcome = await remover.remove(options)
    if (outcome.status === 'refused') return { status: 'none', why: refusalMessage(outcome.reason) }
    const asked = { nodeId: node.id, hash, source: kept.name, options }
    if (!outcome.doubt) return { status: 'sure', removal: { ...asked, done: outcome } }
    handedOver = true
    const preview = { ...asked, tried: { remover, outcome } }
    return { status: 'unsure', preview, close: () => remover.close() }
  } catch (error) {
    if (isAbortError(error)) throw error
    // One that cannot be read leaves the others to go on.
    console.error(error)
    return { status: 'none', why: messages.removalFailed, failed: true }
  } finally {
    if (!handedOver) remover.close()
  }
}

/** Puts what came of the attempts in the document, or shows the one that needs a look first. */
function finish(store: EditorStore, attempts: readonly Attempt[]): void {
  const messages = messageStores.picture.get()
  const [first] = attempts
  if (attempts.length === 1 && first.status === 'unsure') {
    const { nodeId, hash } = first.preview
    // The dialog has the worker from here on, and closes it.
    if (pictureStillShown(store, nodeId, hash)) pictureState(store).preview = first.preview
    else {
      first.close()
      toast.info(messages.pictureChanged)
    }
    return
  }
  if (attempts.every((each) => each.status === 'none' && each.failed)) {
    toast.error(messages.removalFailed)
    return
  }
  if (attempts.length === 1 && first.status === 'none') {
    toast.info(first.why)
    return
  }
  const sure = attempts.flatMap((each) => (each.status === 'sure' ? [each.removal] : []))
  const taken = takenAtOnce(store, sure)
  const done = applyRemovals(store, taken)
  const count = attempts.length
  if (done === count) return
  if (count === 1) toast.info(messages.pictureChanged)
  else if (taken.length < sure.length) toast.info(messages.removedForBoard({ done, count }))
  else toast.info(messages.removedSome({ done, count }))
}

/**
 * Removes the plain background of these pictures in a worker, all in one undo step. A single
 * picture whose result a person should look at first opens the preview instead; of several, those
 * are left as they are and counted. Nothing changes until every picture is done, so stopping it
 * leaves the document as it was. One whose background went before is tried again only with
 * `options` of its own. A mask that a layer has makes way only once that is agreed.
 */
export async function removeBackgrounds(
  target: EditorStore,
  pictures: readonly ShownPicture[],
  options?: RemovalOptions,
  replaceMasks = false
): Promise<void> {
  const store = ownEditorStore(target)
  const state = pictureState(store)
  if (state.run || !pictureMayChange(store, pictures)) return
  const messages = messageStores.picture.get()
  const free = pictures.filter((picture) => !isPictureLocked(store, picture))
  const whole = options ? free : free.filter((picture) => !isBackgroundRemoved(store, picture))
  if (whole.length === 0) {
    toast.info(messages.alreadyRemoved)
    return
  }
  const still = whole.filter((picture) => !isPictureMoving(store, picture))
  if (still.length === 0) {
    toast.info(messages.moving)
    return
  }

  if (!replaceMasks && still.some((picture) => replacesMask(store, picture))) {
    pictureMode(store).question = {
      about: 'replace-mask',
      yes: () => removeBackgrounds(store, pictures, options, true)
    }
    return
  }

  let remover: BackgroundRemover | null = null
  let stopped = false
  const track = (started: BackgroundRemover) => {
    remover = started
    if (stopped) started.close()
  }
  const cancel = () => {
    stopped = true
    remover?.close()
  }
  const nodeIds = new Set(still.map(({ node }) => node.id))
  const attempts: Attempt[] = []
  try {
    for (const [at, picture] of still.entries()) {
      state.run = { nodeIds, current: at + 1, count: still.length, cancel }
      const made = await attempt(store, picture, options ?? DEFAULT_REMOVAL, track)
      // Of several, one that needs a look is only counted.
      if (made.status === 'unsure' && still.length > 1) made.close()
      attempts.push(made)
    }
    finish(store, attempts)
  } catch (error) {
    if (!isAbortError(error)) {
      console.error(error)
      toast.error(messages.removalFailed)
    }
  } finally {
    state.run = null
  }
}

/** Opens the preview on a picture whose background went, to try it another way. */
export function reviseRemoval(target: EditorStore, picture: ShownPicture): void {
  const store = ownEditorStore(target)
  const state = pictureState(store)
  if (!isBackgroundRemoved(store, picture)) return
  const { node, hash } = picture
  const source = removalSource(store, picture)
  if (!store.graph.images.has(source)) {
    toast.error(messageStores.picture.get().missingOriginal)
    return
  }
  state.preview = {
    nodeId: node.id,
    hash,
    source,
    options: state.records.get(hash)?.options ?? DEFAULT_REMOVAL,
    tried: null
  }
}

/** Makes the removal the preview shows; says so when the layer shows something else by now. */
export function applyPreview(
  store: EditorStore,
  { nodeId, hash, source }: RemovalPreview,
  options: RemovalOptions,
  done: Done
): void {
  if (applyRemovals(store, [{ nodeId, hash, source, options, done }]) === 0)
    toast.info(messageStores.picture.get().pictureChanged)
}
