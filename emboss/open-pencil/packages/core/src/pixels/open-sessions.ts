import type { SceneGraph } from '@open-pencil/scene-graph'

import type { PictureSession } from './types'

const sessions = new WeakMap<SceneGraph, PictureSession>()

/** The picture of a document that is open for painting. */
export interface OpenPicture {
  readonly nodeId: string
  /** Whether a stroke or a transform is not an undo step yet; read anew each time. */
  readonly drawing: boolean
  readonly session: PictureSession
}

/**
 * The picture open for painting in `graph`, or null. For code that has the document but not its
 * editor; it loads nothing of the painting engine.
 */
export function openPictureOf(graph: SceneGraph): OpenPicture | null {
  const session = sessions.get(graph)
  if (!session) return null
  return {
    nodeId: session.nodeId,
    session,
    get drawing() {
      return session.drawing
    }
  }
}

/** Notes which picture of `graph` is open; for the engine alone. */
export function noteOpenPicture(graph: SceneGraph, session: PictureSession | null): void {
  if (session) sessions.set(graph, session)
  else sessions.delete(graph)
}
