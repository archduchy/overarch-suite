import type { WorkerPool } from '@open-pencil/pixels'
import type { SceneNode } from '@open-pencil/scene-graph'
import { createMutex } from '@open-pencil/std/async'

import { layerEditRefusal } from '#core/editor/read-only'
import type { EditorContext } from '#core/editor/types'
import { resolveEditorProfile } from '#core/editor/views/profile'

import type { EmptyPictureOptions } from './actions'
import type { JournalOptions, PictureEngine } from './engine'
import type { PictureLimits } from './limit'
import { documentRefusal, pictureRefusal, recipeRefusal } from './placement'
import type { PartName } from './recipe/parts'
import type { PictureSession } from './types'

type UpdateNode = (id: string, changes: Partial<SceneNode>, label: string) => void

/**
 * Painting on pictures. This part is small and always there; the engine behind it is loaded when
 * the first picture is opened, so a document nobody paints in carries none of it.
 */
export function createPictures(ctx: EditorContext, nodes: { updateNodeWithUndo: UpdateNode }) {
  let engine: PictureEngine | null = null
  let journal: JournalOptions | null = null
  let limits: Partial<PictureLimits> = {}
  let workers: WorkerPool | null = null
  const turn = createMutex()
  const listeners = new Set<(message: string) => void>()

  const editing = (): string | null =>
    layerEditRefusal(resolveEditorProfile(ctx.state))?.message ?? documentRefusal(ctx.graph)
  const refusal = (nodeId: string) => editing() ?? pictureRefusal(ctx.graph, nodeId)

  async function load(): Promise<PictureEngine> {
    const { PictureEngine } = await import('./engine')
    if (engine?.graph === ctx.graph) return engine
    void engine?.dispose()
    engine = new PictureEngine(ctx, {
      journal,
      limits,
      workers,
      refusal,
      updateNode: nodes.updateNodeWithUndo,
      notify: (message) => {
        for (const listener of listeners) listener(message)
      }
    })
    return engine
  }

  /** Runs an action that makes a picture, in its turn. */
  function making<T>(make: (engine: PictureEngine) => Promise<T>): Promise<T> {
    return turn.run(async () => {
      const refused = editing()
      if (refused) throw new Error(refused)
      const loaded = await load()
      try {
        return await make(loaded)
      } finally {
        loaded.checkLimit()
      }
    })
  }

  return {
    /**
     * Whether a layer's picture can be painted on, or why not, in plain words. `flattens` says that
     * it can once `flatten` was called for it, which the person is asked about first.
     */
    canOpen(nodeId: string): { ok: true } | { ok: false; reason: string; flattens?: true } {
      const reason = refusal(nodeId)
      if (!reason) return { ok: true }
      const node = ctx.graph.getNode(nodeId)
      const flattens = node !== undefined && recipeRefusal(ctx.graph, node) === reason
      return { ok: false, reason, ...(flattens && { flattens }) }
    },
    /** The picture open for painting, or null. */
    get session(): PictureSession | null {
      return engine?.graph === ctx.graph ? engine.session : null
    },
    /**
     * Opens a layer's picture for painting, or its mask. The one open before is closed; the
     * selection stays when it was the same layer.
     */
    open(nodeId: string, part: PartName = 'source'): Promise<PictureSession> {
      return turn.run(async () => {
        const refused = refusal(nodeId)
        if (refused) throw new Error(refused)
        return (await load()).open(nodeId, part)
      })
    },
    /** Has a layer show its picture without how it was made; see `canOpen`. */
    flatten: (nodeId: string): Promise<void> =>
      making(async (made) => (await import('./actions')).flattenPicture(made, nodeId)),
    /** The workers for slow work on pictures, such as a cut-out's; null where there are none. */
    workers: async (): Promise<WorkerPool | null> => (await load()).strokeWorkers(),
    /** Adds a layer with an empty picture; gives its id. */
    addEmpty: (options: EmptyPictureOptions): Promise<string> =>
      making(async (made) => (await import('./actions')).addEmptyPicture(made, options)),
    /** Shows layers as one picture and hides them under it; gives the new layer's id. */
    turnInto: (
      nodeIds: readonly string[],
      options?: { scale?: number; name?: string }
    ): Promise<string> =>
      making(async (made) => (await import('./actions')).turnIntoPicture(made, nodeIds, options)),
    /**
     * Copies the selected pixels of the open picture, or all of them, onto a new layer in the same
     * place above it, and selects that; gives its id. The picture stays open.
     */
    copyToNewLayer: (): Promise<string> =>
      making(async (made) => (await import('./actions')).copyToNewLayer(made)),
    /** Tells what the person should know, such as that old steps can no longer be undone. */
    onNotice(listener: (message: string) => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    // For the host, which saves the document and brings it back after a crash
    /** Has painting kept in a journal from the next opened picture on. */
    keepJournal(options: JournalOptions): void {
      journal = options
    },
    /** Sets other limits for memory and disk, from the next document on. */
    setLimits(next: Partial<PictureLimits>): void {
      limits = next
      if (engine) Object.assign(engine.limit.limits, next)
    },
    /** Has other workers than the browser's draw big brushes, from the next document on. */
    useWorkers(pool: WorkerPool | null): void {
      workers = pool
    },
    /** Whether a stroke or a transform is not a step yet, so a save would miss it. */
    get drawing(): boolean {
      return engine?.session?.drawing ?? false
    },
    /** Whether anything done to the picture is no step yet, so that closing now would lose it. */
    get unfinished(): boolean {
      return engine?.session?.unfinished ?? false
    },
    /** Whether something was painted that no save has. */
    get hasUnsaved(): boolean {
      return engine?.hasUnsaved ?? false
    },
    /**
     * Resolves to true once every picture the document shows has its pixels, which takes a moment
     * after its mask changed, and to false when that takes longer than `within` milliseconds.
     */
    finished: async (within: number): Promise<boolean> => (await engine?.finished(within)) ?? true,
    /** The document's file holds everything painted so far. */
    saved: async (): Promise<void> => engine?.saved(),
    /** Resolves once everything painted so far is in the journal. */
    settled: async (): Promise<void> => engine?.settled(),
    /** Brings back what was painted after the copy just opened was made; gives how many pictures. */
    recover: (): Promise<number> => turn.run(async () => (journal ? (await load()).recover() : 0)),
    /**
     * Closes the open picture, and nothing painted so far is brought back after a crash, as when a
     * document is closed without saving. Undo still works, as the document may stay open after all.
     */
    discard: async (): Promise<void> => engine?.discard(),
    /** Ends painting, as when the document closed. What no save has stays in the journal. */
    async dispose(): Promise<void> {
      const ending = engine
      engine = null
      await ending?.dispose()
    }
  }
}

export type Pictures = ReturnType<typeof createPictures>
