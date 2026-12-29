import { mergeCauses, OWN_EDIT, type WriteCause } from '@open-pencil/scene-graph'
import { readMeshPaints } from '@open-pencil/scene-graph/mesh'

import { drawNodeMeshFrames, nodesWithStaleMeshFrames } from '#core/canvas/mesh/frame'
import { getCanvasKit } from '#core/canvaskit'
import { frameCause, openedFrameCause } from '#core/editor/still-frames'
import type { EditorContext } from '#core/editor/types'

/** How long a layer must keep its mesh and size before its frame is drawn again. */
const SETTLE_MS = 150

/** After a frame drawn for others, how many times as long as it took the next one waits. */
const REST_TIMES = 3

/** Fields whose change can leave a mesh's frame out of date. */
const FRAME_FIELDS = ['fills', 'strokes', 'pluginData', 'width', 'height'] as const

/**
 * Keeps every mesh paint's still frame drawn for its mesh and its layer's size, for Figma and the
 * formats that read only images; the canvas draws the mesh itself. A frame is redrawn once a
 * layer settles after an edit (`drawNodeMeshFrames`): those of the person here first, and those
 * others are behind a few at a time, however many there are.
 */
export function createMeshFrames(ctx: EditorContext) {
  /** The layers whose frames wait to be drawn, and for whom. */
  const pending = new Map<string, WriteCause>()
  let timer: ReturnType<typeof setTimeout> | null = null
  let drawing: Promise<void> | null = null
  let disposed = false
  /** How many wait for every frame to be drawn, as saving does. */
  let settling = 0
  let endRest: (() => void) | null = null

  /** The next layer to draw, one the person here changed before all others. */
  function nextPending(): [string, WriteCause] | undefined {
    for (const entry of pending) if (entry[1] === OWN_EDIT) return entry
    for (const entry of pending) return entry
  }

  const isUrgent = () => settling > 0 || nextPending()?.[1] === OWN_EDIT

  const rest = (ms: number) =>
    new Promise<void>((resolve) => {
      const restTimer = setTimeout(resolve, ms)
      endRest = () => {
        clearTimeout(restTimer)
        resolve()
      }
    })

  function schedule(id: string, cause: WriteCause) {
    if (disposed) return
    pending.set(id, mergeCauses(cause, pending.get(id) ?? cause))
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      void drain()
    }, SETTLE_MS)
  }

  /** What to draw next, or nothing once the editor is gone. */
  const nextToDraw = () => (disposed ? undefined : nextPending())

  async function drawPending() {
    const ck = await getCanvasKit()
    for (let next = nextToDraw(); next; next = nextToDraw()) {
      const [id, cause] = next
      pending.delete(id)
      const start = performance.now()
      const drawn = ctx.graph.causedBy(cause, () =>
        drawNodeMeshFrames(ck, ctx.graph, id, cause !== OWN_EDIT)
      )
      for (const image of drawn)
        for (const renderer of ctx.getRenderers()) renderer.forgetImage(image)
      const isHurried = cause === OWN_EDIT || isUrgent()
      if (pending.size > 0) await rest(isHurried ? 0 : (performance.now() - start) * REST_TIMES)
    }
  }

  /** Draws what is pending, after any drawing already under way. */
  async function drain(): Promise<void> {
    if (drawing) {
      if (isUrgent()) endRest?.()
      await drawing
      return drain()
    }
    if (pending.size === 0 || disposed) return
    drawing = drawPending()
      .catch((error: unknown) => {
        // A frame that fails to draw keeps the one it has, and the next edit tries again.
        console.warn('Could not draw a mesh frame', error)
      })
      .finally(() => {
        drawing = null
      })
    await drawing
  }

  const stopCreated = ctx.onEditorEvent('node:created', (node) => {
    if (readMeshPaints(node).length > 0) schedule(node.id, frameCause(ctx.graph))
  })
  const stopUpdated = ctx.onEditorEvent('node:updated', (id, changes) => {
    if (!FRAME_FIELDS.some((field) => field in changes)) return
    const node = ctx.graph.getNode(id)
    if (node && readMeshPaints(node).length > 0) schedule(id, frameCause(ctx.graph))
  })
  // A document read from a file, such as a `.pen` one, may hold meshes without frames.
  const stopReplaced = ctx.onEditorEvent('graph:replaced', () => {
    pending.clear()
    const cause = openedFrameCause(ctx.graph)
    for (const id of nodesWithStaleMeshFrames(ctx.graph)) schedule(id, cause)
  })

  /** Resolves once every mesh frame waiting to be drawn has been drawn. */
  async function settleMeshFrames(): Promise<void> {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    const cause = openedFrameCause(ctx.graph)
    for (const id of nodesWithStaleMeshFrames(ctx.graph)) {
      if (!pending.has(id)) pending.set(id, cause)
    }
    settling++
    try {
      await drain()
    } finally {
      settling--
    }
  }

  /** Stops drawing frames: nothing pending is drawn, and nothing changes the document after. */
  function disposeMeshFrames() {
    disposed = true
    if (timer) clearTimeout(timer)
    timer = null
    pending.clear()
    endRest?.()
    stopCreated()
    stopUpdated()
    stopReplaced()
  }

  return { settleMeshFrames, disposeMeshFrames }
}
