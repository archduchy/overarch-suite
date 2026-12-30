import type { WorkerPool } from '@open-pencil/pixels'
import type { SceneNode } from '@open-pencil/scene-graph'

import type { EditorContext } from '#core/editor/types'

import type { ShownPictures } from './show/shown'
import type { PictureStore } from './store'
import type { PictureSession } from './types'

/** What a session needs from the document it paints in. */
export interface SessionHost {
  readonly ctx: EditorContext
  readonly store: PictureStore
  readonly shown: ShownPictures
  /** Why the layer may not be painted on now, or null. */
  refusal: (nodeId: string) => string | null
  updateNode: (id: string, changes: Partial<SceneNode>, label: string) => void
  /** A step was recorded that took the layer's picture from one state to the next. */
  painted: (step: { id: string; nodeId: string; before: string; after: string }) => void
  ended: (session: PictureSession) => void
  /** The workers for big brushes, or null where there are none. */
  strokeWorkers: () => WorkerPool | null
}
