import { type InjectionKey, inject, provide } from 'vue'

import type { LayerNode } from '@open-pencil/vue/primitives/LayerTree'

/** What a row shows and does for a layer's clipping and its picture's mask. */
export interface LayerPictureMarks {
  /** Whether the layer is drawn only inside the one below it; a row reads it in a computed. */
  isClipped: (node: Pick<LayerNode, 'id' | 'clip'>) => boolean
  openMask: (id: string) => void
}

const KEY: InjectionKey<LayerPictureMarks> = Symbol('layer-tree-picture-marks')

export function provideLayerPictureMarks(marks: LayerPictureMarks) {
  provide(KEY, marks)
}

/** The tree's marks, or none outside a tree, such as in an isolated row. */
export function useLayerPictureMarks(): LayerPictureMarks {
  return inject(KEY, () => ({ isClipped: () => false, openMask: () => undefined }), true)
}
