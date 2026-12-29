import { compact } from 'es-toolkit'

import {
  mergeCauses,
  type SceneGraph,
  type SceneNode,
  type WriteCause
} from '@open-pencil/scene-graph'

import type { SkiaRenderer } from '#core/canvas/renderer/skia'
import type { EditorContext } from '#core/editor/types'
import { layOutPreparedText } from '#core/layout'
import { fontManager } from '#core/text/font/manager'
import { collectNodeFontFaces } from '#core/text/requirements/collect'

export type PendingLayoutRenderer = Pick<
  SkiaRenderer,
  'measureTextNode' | 'nodeFontReadiness' | 'fontsLoaded' | 'whenFontsLoaded' | 'syncFontGeneration'
>

interface PendingTextLayoutContext {
  getGraph: () => SceneGraph
  getRenderer: () => PendingLayoutRenderer | null
  /** Prepares the fonts of `texts`: `prepareTextFonts` with the editor's loader. */
  prepareFonts: (texts: SceneNode[]) => Promise<unknown>
  runLayoutForNode: (id: string) => void
  requestRender: () => void
  onEditorEvent: EditorContext['onEditorEvent']
}

/** Why a text is to be laid out. */
interface Reason {
  /** Whether only for the document's own state, which no edit changed. */
  readonly isDerived: boolean
  readonly cause: WriteCause
}

/**
 * Text that layout reaches before its fonts are prepared keeps the size it has and stays off the
 * canvas while `prepareFonts` prepares them. Then it is measured, the frames around it are laid
 * out, and it draws, once, in its own fonts. Edits apply at once and never wait for fonts, so
 * nothing lands late over a newer edit, an undo, or another document. Laying text out again adds
 * no undo step, and layout of the document's own state stays derived.
 */
export function createPendingTextLayout(ctx: PendingTextLayoutContext) {
  const queued = new Map<string, Reason>()
  /** Text its fonts could not measure, prepared or failed, tried again once fonts settle. */
  const stalled = new Map<string, Reason>()
  /** Text measured in the substitute for a face found nowhere, laid out again when its family loads. */
  const substituted = new Map<string, Reason>()
  /** The text being laid out after its fonts were prepared, which measuring does not queue again. */
  let layingOut: ReadonlySet<string> = new Set()
  /** Queued text kept off the canvas, each holding one block its preparation releases. */
  const hidden = new Set<string>()
  let scheduled = false
  /** Counts replaced documents, whose text a preparation still running no longer lays out. */
  let documents = 0

  function measure(renderer: PendingLayoutRenderer, node: SceneNode, maxWidth?: number) {
    const size = renderer.measureTextNode(node, maxWidth)
    if (!size && node.type === 'TEXT' && node.text) defer(node.id)
    else if (size && renderer.nodeFontReadiness(node) === 'substituted') {
      note(substituted, node.id, reasonNow())
    } else if (size) substituted.delete(node.id)
    return size
  }

  function reasonNow(): Reason {
    const { cause, isApplyingDerivedLayout } = ctx.getGraph()
    return { cause, isDerived: isApplyingDerivedLayout }
  }

  function note(into: Map<string, Reason>, id: string, reason: Reason) {
    const before = into.get(id) ?? reason
    into.set(id, {
      isDerived: before.isDerived && reason.isDerived,
      cause: mergeCauses(before.cause, reason.cause)
    })
  }

  function defer(id: string) {
    const reason = reasonNow()
    if (layingOut.has(id)) {
      note(stalled, id, reason)
      return
    }
    if (!hidden.has(id)) {
      fontManager.blockNodesUntilFontsResolve(ctx.getGraph(), [id])
      hidden.add(id)
    }
    note(queued, id, reason)
    schedule()
  }

  function schedule() {
    if (scheduled) return
    scheduled = true
    queueMicrotask(() => void prepareQueued())
  }

  async function prepareQueued() {
    scheduled = false
    if (queued.size === 0) return
    const batch = new Map(queued)
    queued.clear()
    const graph = ctx.getGraph()
    const opened = documents
    const ids = [...batch.keys()]
    const held = ids.filter((id) => hidden.delete(id))
    try {
      const renderer = ctx.getRenderer()
      if (renderer && !renderer.fontsLoaded) await renderer.whenFontsLoaded()
      await ctx.prepareFonts(compact(ids.map((id) => graph.getNode(id))))
    } catch (error) {
      // Text in faces that did load is still laid out; text in faces that failed stalls there.
      console.warn('Text fonts could not be prepared:', error)
    } finally {
      // Text queued again meanwhile holds a block of its own until it is prepared in turn.
      fontManager.unblockNodes(graph, held)
    }
    if (opened !== documents || ctx.getGraph() !== graph) return
    layOut(graph, batch)
  }

  function layOut(graph: SceneGraph, batch: ReadonlyMap<string, Reason>) {
    ctx.getRenderer()?.syncFontGeneration()
    const edited: string[] = []
    const derived: string[] = []
    for (const [id, { isDerived }] of batch) {
      if (graph.getNode(id)) (isDerived ? derived : edited).push(id)
    }
    const relayout = (id: string) =>
      graph.causedBy(batch.get(id)?.cause ?? graph.cause, () =>
        layOutPreparedText(graph, [id], ctx.runLayoutForNode)
      )
    layingOut = new Set(batch.keys())
    try {
      if (derived.length > 0) graph.applyDerivedLayoutDuring(() => derived.forEach(relayout))
      edited.forEach(relayout)
    } finally {
      layingOut = new Set()
    }
    ctx.requestRender()
  }

  /** Tries the text again that its prepared fonts could not measure, once fonts have settled. */
  function retryStalled() {
    if (stalled.size === 0) return
    // It shows already, in the faces it has, and keeps showing while it is tried again.
    for (const [id, reason] of stalled) note(queued, id, reason)
    stalled.clear()
    schedule()
  }

  /** Lays the text measured in a substitute out again whose runs name `family`, which loaded. */
  function retrySubstituted(family: string) {
    const graph = ctx.getGraph()
    for (const [id, reason] of substituted) {
      const node = graph.getNode(id)
      if (!node || !collectNodeFontFaces(node).some((face) => face.family === family)) continue
      substituted.delete(id)
      note(queued, id, reason)
    }
    if (queued.size > 0) schedule()
  }

  /** Drops the text of the document about to be replaced, before the editor replaces it. */
  function clear() {
    fontManager.unblockNodes(ctx.getGraph(), [...hidden])
    hidden.clear()
    queued.clear()
    stalled.clear()
    substituted.clear()
    documents++
  }

  ctx.onEditorEvent('font:resolution-changed', (event) => {
    if (event === 'settled') retryStalled()
  })
  ctx.onEditorEvent('font:loaded', (family) => {
    // A face loaded outside the resolver can be the one stalled text was missing.
    retryStalled()
    retrySubstituted(family)
  })
  ctx.onEditorEvent('node:deleted', (id) => {
    stalled.delete(id)
    substituted.delete(id)
  })

  return { measure, retryStalled, clear }
}
