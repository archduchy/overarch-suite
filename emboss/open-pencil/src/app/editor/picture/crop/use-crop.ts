import { computed, ref, shallowRef, watch } from 'vue'

import { shownImageSize } from '@open-pencil/scene-graph/images'
import type { Mat3 } from '@open-pencil/scene-graph/matrix'
import {
  cropReshapesLayer,
  isPictureStretched,
  pictureBounds,
  pictureMatrix,
  unstretchedMatrix
} from '@open-pencil/scene-graph/pictures'
import type { Rect, Size, Vector } from '@open-pencil/scene-graph/primitives'
import { messageStores } from '@open-pencil/vue/i18n'

import type { EditorStore } from '@/app/editor/active-store'
import { toast } from '@/app/shell/ui'

import { pictureOf, pictureStillShown, type ShownPicture } from '../shown'
import { pictureState } from '../state'
import { applyCrop } from './open'
import {
  movedFrame,
  resizedFrame,
  shapedFrame,
  startFrame,
  typedFrame,
  type CropHandle
} from './window'

/** The shapes a crop is offered in: any, the picture's own, or width by height. */
export const CROP_SHAPES = ['free', 'original', '1:1', '4:3', '3:4', '16:9', '9:16'] as const
export type CropShape = (typeof CROP_SHAPES)[number]

const RATIOS: Record<Exclude<CropShape, 'free' | 'original'>, number> = {
  '1:1': 1,
  '4:3': 4 / 3,
  '3:4': 3 / 4,
  '16:9': 16 / 9,
  '9:16': 9 / 16
}

/** The picture as it was when the dialog opened, in its layer's own coordinates. */
interface CropSubject {
  picture: ShownPicture
  layer: Size
  /** The picture's size in its own pixels, and where the layer draws them. */
  size: Size
  matrix: Mat3
  bounds: Rect
  /** The shape the frame must keep, for a layer whose size a crop leaves alone. */
  lockedRatio: number | null
  start: Rect
  /** Whether the picture is shown in its proportions, which its layer had stretched. */
  unstretched: boolean
}

function readSubject(store: EditorStore, nodeId: string, unstretched = false): CropSubject | null {
  const node = store.graph.getNode(nodeId)
  const picture = node ? pictureOf(node) : null
  const bytes = picture && store.graph.images.get(picture.hash)
  const size = bytes ? shownImageSize(bytes) : null
  if (!node || !picture || !size) return null
  const drawn = pictureMatrix(picture.fill, node, size)
  const matrix = unstretched ? unstretchedMatrix(drawn, node) : drawn
  const bounds = pictureBounds(matrix, size)
  if (!(bounds.width > 0 && bounds.height > 0 && node.width > 0 && node.height > 0)) return null
  const layer = { width: node.width, height: node.height }
  const lockedRatio = cropReshapesLayer(store.graph, node) ? null : node.width / node.height
  const start = startFrame(layer, lockedRatio, bounds)
  return { picture, layer, size, matrix, bounds, lockedRatio, start, unstretched }
}

function sameFrame(a: Rect, b: Rect): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
}

/** The crop dialog's frame over the picture; the document changes only when it is applied. */
export function useCrop(store: EditorStore) {
  const state = pictureState(store)
  const subject = shallowRef<CropSubject | null>(null)
  const frame = ref<Rect>({ x: 0, y: 0, width: 1, height: 1 })
  const shape = ref<CropShape>('free')

  const ratio = computed(() => {
    const now = subject.value
    if (!now) return null
    if (now.lockedRatio !== null) return now.lockedRatio
    if (shape.value === 'free') return null
    if (shape.value === 'original') return now.bounds.width / now.bounds.height
    return RATIOS[shape.value]
  })

  // The last one stays while the dialog closes.
  watch(
    () => state.cropping,
    (nodeId) => {
      if (nodeId === null) return
      subject.value = readSubject(store, nodeId)
      shape.value = 'free'
      if (subject.value) frame.value = subject.value.start
      else {
        state.cropping = null
        toast.error(messageStores.picture.get().missingPicture)
      }
    },
    { immediate: true }
  )

  const stretched = computed(
    () => subject.value !== null && isPictureStretched(subject.value.matrix)
  )

  /** Puts the picture back in its proportions, with the frame around what the layer shows of it. */
  function unstretch() {
    const now = subject.value
    const next = now && readSubject(store, now.picture.node.id, true)
    // The dialog says so on Apply when the layer shows another picture by now.
    if (!next || next.picture.hash !== now.picture.hash) return
    subject.value = next
    shape.value = 'free'
    frame.value = next.start
  }

  /** Changes the frame while there is a picture to keep it inside of. */
  function change(next: (frame: Rect, bounds: Rect) => Rect) {
    if (subject.value) frame.value = next(frame.value, subject.value.bounds)
  }

  function setShape(next: CropShape) {
    shape.value = next
    change((now, bounds) => shapedFrame(now, ratio.value, bounds))
  }

  function apply() {
    const now = subject.value
    if (!now) return
    state.cropping = null
    if (sameFrame(frame.value, now.start) && !now.unstretched) return
    const { node, hash } = now.picture
    const current = pictureStillShown(store, node.id, hash)
    // A frame drawn for another size or framing would cut something else.
    const same = current && isSameSubject(readSubject(store, node.id, now.unstretched), now)
    if (same) applyCrop(store, current, frame.value, now.matrix)
    else toast.info(messageStores.picture.get().pictureChanged)
  }

  return {
    subject,
    frame,
    shape,
    stretched,
    unstretch,
    setShape,
    apply,
    move: (delta: Vector, from = frame.value) =>
      change((_, bounds) => movedFrame(from, delta, bounds)),
    resize: (handle: CropHandle, delta: Vector, from = frame.value) =>
      change((_, bounds) => resizedFrame(from, handle, delta, bounds, ratio.value)),
    type: (field: keyof Rect, value: number) =>
      change((now, bounds) => typedFrame(now, field, value, bounds, ratio.value)),
    showAll: () => change((_, bounds) => shapedFrame(bounds, ratio.value, bounds))
  }
}

function isSameSubject(now: CropSubject | null, then: CropSubject): boolean {
  return (
    now !== null &&
    now.layer.width === then.layer.width &&
    now.layer.height === then.layer.height &&
    now.lockedRatio === then.lockedRatio &&
    sameFrame(now.bounds, then.bounds)
  )
}
