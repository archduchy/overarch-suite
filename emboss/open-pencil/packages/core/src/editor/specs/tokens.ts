import { isEqual } from 'es-toolkit'

import {
  followedDrawing,
  mergeCauses,
  OWN_EDIT,
  type SceneGraph,
  type SceneNode,
  whenDrawingAnew,
  UNKNOWN_CAUSE,
  type WriteCause
} from '@open-pencil/scene-graph'
import { readSpecBlock } from '@open-pencil/scene-graph/specs'
import { createSettledTimer, sleep } from '@open-pencil/std/timing'

import type { EditorContext } from '#core/editor/types'
import { designFrontmatterImport, specDesignFrontmatter } from '#core/io/formats/design-md/live'
import type { TokenImportPlan } from '#core/io/formats/design-tokens/plan'
import { computeAllLayouts } from '#core/layout'
import {
  createBreaks,
  FOLLOWED_REDRAW,
  redrawSpecTokens,
  specWriter,
  type SpecWriter,
  type TokenRedrawOptions
} from '#core/specs'

import { createTypedFrontmatter } from './frontmatter'
import { createUndrawnChanges, drawsTokens } from './undrawn'

/** How many times as long as laying out specs for others took the next round for them waits. */
const REST_TIMES = 3

/** How the editor imports tokens: as one undo step, as the Variables window's import does. */
export interface SpecTokenImport {
  importDesignTokens: (plan: TokenImportPlan) => unknown
}

/** Whether a change to `node` can change what a spec's DESIGN.md front matter holds or shows. */
function touchesFrontmatter(node: SceneNode): boolean {
  const block = readSpecBlock(node)
  return block?.kind === 'raw' && block.source.startsWith('---')
}

/** Runs one redraw at a time; one asked for meanwhile comes after it. */
function oneAtATime(run: () => Promise<void>): () => Promise<void> {
  let isRunning = false
  let isAskedAgain = false
  return async () => {
    isAskedAgain = true
    if (isRunning) return
    isRunning = true
    try {
      while (isAskedAgain) {
        isAskedAgain = false
        await run()
      }
    } finally {
      isRunning = false
    }
  }
}

/**
 * Keeps the tokens specs show in step with their variables: a variable, collection, or text style
 * changing, by editing, undo, a script, or a collaborator, draws the tokens again once the burst of
 * changes settles, and writes them into a DESIGN.md front matter. The values are derived, so they
 * are drawn outside every edit and take no undo step; the text being typed into is left alone until
 * the next change. Tokens typed into a DESIGN.md front matter go the other way: they are imported
 * into the variables and text styles as an undo step of their own, by the app of whoever types them.
 *
 * Where others share the document, what they change is drawn for them, after a while and as far as
 * there is room, and what the person here changes is drawn at once.
 */
export function createSpecTokenSync(ctx: EditorContext, tokens: SpecTokenImport) {
  /** The graph a redraw is queued for, so a replaced document's queued pass never blocks the next. */
  let scheduled: SceneGraph | null = null
  const undrawn = createUndrawnChanges()
  /** Who changed something since the last redraw for others. */
  let followed: WriteCause | null = null
  /** Blocks that did not fit in the last redraws for others. */
  const refused = new Set<string>()
  const redrawOwn = oneAtATime(() => drawOwn(ctx.graph))
  const redrawFollowed = oneAtATime(() => drawFollowed(ctx.graph))
  /** What others change is drawn together after a while, so each step of theirs takes no more. */
  const followedTimer = createSettledTimer(() => void redrawFollowed(), FOLLOWED_REDRAW)
  /** What others typed into front matter, and their apps still have to import. */
  const typed = createTypedFrontmatter(() => void redrawFollowed().then(redrawOwn))
  /** Whether a change is this sync's own drawing. */
  let isDrawing = false
  /** Specs whose front matter changed, whose tokens are imported before the redraw. */
  const edited = new Set<string>()
  /** Specs whose front matter was being typed into, imported once the typing ends. */
  const typing = new Set<string>()
  /**
   * The Markdown this sync last wrote into each front matter block. A block that still holds it
   * shows the document's tokens, never ones typed into it: importing it back could bring back a
   * value an undo has since taken away.
   */
  const written = new Map<string, string>()
  /**
   * Each front matter block as the sync last had it in step with the document, written or
   * imported: an import takes only the tokens changed since, so one left alone never brings back
   * a value a collaborator or a script has changed meanwhile.
   */
  const synced = new Map<string, string>()

  /** Front matter blocks as others typed them or a file held them, before the person types here. */
  const given = new Set<string>()

  /** Imports the tokens typed into the edited specs' front matter. */
  async function importEdited(graph: SceneGraph) {
    const specIds = [...edited]
    edited.clear()
    for (const id of specIds) {
      const spec = graph.getNode(id)
      const front = spec?.type === 'SPEC' ? specDesignFrontmatter(graph, spec) : null
      if (!front) continue
      if (written.get(front.layer.id) === front.source) continue
      if (front.layer.id === ctx.state.editingTextId) {
        typing.add(id)
        continue
      }
      // A block typed into holds the person's Markdown now, not the sync's: forgetting the
      // sync's write lets that Markdown typed again later read as the edit it is.
      written.delete(front.layer.id)
      const plan = await designFrontmatterImport(graph, front.source, synced.get(front.layer.id))
      synced.set(front.layer.id, front.source)
      if (!plan || ctx.graph !== graph) continue
      graph.causedBy(OWN_EDIT, () => tokens.importDesignTokens(plan))
    }
  }

  const specsOf = (graph: SceneGraph) =>
    [...graph.getAllNodes()].filter((node) => node.type === 'SPEC')

  const writerFor = (graph: SceneGraph, cause: WriteCause): SpecWriter =>
    graph.causedBy(cause, () =>
      specWriter(graph, (write) => {
        isDrawing = true
        try {
          graph.runOutsideEdits(write)
        } finally {
          isDrawing = false
        }
      })
    )

  async function drawOwn(graph: SceneGraph) {
    if (edited.size > 0) await importEdited(graph)
    const writers = undrawn.ownWriters(graph, (cause) => writerFor(graph, cause))
    await redraw(graph, OWN_EDIT, { writers })
  }

  async function drawFollowed(graph: SceneGraph) {
    const cause = followed
    followed = null
    const drawing = undrawn.followedWriters(graph, cause, (one) => writerFor(graph, one))
    const took = await redraw(graph, cause ?? UNKNOWN_CAUSE, {
      writers: drawing.writers,
      last: refused
    })
    if (ctx.graph !== graph) return
    // A text being typed into shows none of it yet, so all of it stays known until that ends.
    if (!ctx.state.editingTextId) drawing.finish(typed.layers())
    if (drawing.refused.size === 0) refused.clear()
    else whenDrawingAnew(graph, 'tokens', () => followedTimer.start())
    for (const id of drawing.refused) refused.add(id)
    await sleep(REST_TIMES * took)
  }

  /** Lays out what was drawn, for whoever is behind it, and returns how long that took. */
  function layOut(graph: SceneGraph, cause: WriteCause, run: () => void): number {
    const startedAt = performance.now()
    graph.runOutsideEdits(() => graph.drawForAllDuring(run), cause)
    ctx.requestRender()
    return performance.now() - startedAt
  }

  /** Lays out rows of a table alone; whether they kept their size, so nothing around them moves. */
  function layOutRows(graph: SceneGraph, rowIds: readonly string[], cause: WriteCause): boolean {
    if (ctx.graph !== graph) return false
    const heights = () => rowIds.map((id) => graph.getNode(id)?.height)
    const before = heights()
    layOut(graph, cause, () => {
      for (const id of rowIds) computeAllLayouts(graph, id)
    })
    return isEqual(heights(), before)
  }

  /** Draws the tokens again and returns how long laying out the specs around them took. */
  async function redraw(
    graph: SceneGraph,
    cause: WriteCause,
    options: TokenRedrawOptions
  ): Promise<number> {
    const specs = specsOf(graph)
    if (specs.length === 0) return 0
    const editing = ctx.state.editingTextId
    const changed = await redrawSpecTokens(graph, specs, {
      ...options,
      skip: new Set(editing ? [editing] : []),
      typed,
      wrote: (layerId, source, baseline) => {
        written.set(layerId, source)
        synced.set(layerId, source)
        typed.written(layerId, baseline)
      },
      layOutRows: (rowIds) => layOutRows(graph, rowIds, cause),
      isOver: () => ctx.graph !== graph
    })
    const goOn = createBreaks()
    let took = 0
    for (const spec of changed) {
      await goOn()
      if (ctx.graph !== graph) break
      took += layOut(graph, cause, () => ctx.runLayoutForNode(spec.id))
    }
    return took
  }

  /** Whether others, whose changes are drawn for them, are behind what the graph changes for now. */
  const isOthers = (graph: SceneGraph) =>
    graph.cause !== OWN_EDIT && followedDrawing(graph) !== undefined

  function schedule(graph: SceneGraph) {
    if (isOthers(graph)) {
      followed = followed === null ? graph.cause : mergeCauses(followed, graph.cause)
      followedTimer.start()
      return
    }
    if (scheduled === graph) return
    scheduled = graph
    // The record changes right after it reports, so the values are read once it has.
    setTimeout(() => {
      if (scheduled === graph) scheduled = null
      if (ctx.graph === graph) void redrawOwn()
    }, 0)
  }

  /** A value specs show is about to change: a variable, a collection, or a text style. */
  function noteValue(graph: SceneGraph, id: string, isCollection = false) {
    undrawn.refresh()
    if (isOthers(graph)) {
      undrawn.add(id, graph.cause)
      // The person here may change a collection others gave more modes than fit.
    } else if (graph.cause === OWN_EDIT && !isCollection) undrawn.forget(id)
    schedule(graph)
  }

  /** A block is about to change, or was just added. */
  function noteBlock(graph: SceneGraph, node: SceneNode) {
    if (isDrawing) return
    if (drawsTokens(node)) {
      if (isOthers(graph)) {
        undrawn.add(node.id, graph.cause)
        schedule(graph)
      } else if (node.id === ctx.state.editingTextId) undrawn.forget(node.id)
    } else if (isOthers(graph) && graph.getNode(node.parentId ?? '')?.type === 'SPEC') {
      // Only once the change is made can it be told whether the block draws tokens now.
      const { cause } = graph
      queueMicrotask(() => {
        const changed = ctx.graph === graph && graph.getNode(node.id)
        if (changed && drawsTokens(changed)) graph.causedBy(cause, () => noteBlock(graph, changed))
      })
    }
  }

  /**
   * A front matter block is about to change. What the person here types is told from what it held
   * before, and what others type is for their apps to import.
   */
  function noteFrontmatter(graph: SceneGraph, layer: SceneNode, specId: string) {
    if (isDrawing) return
    const source = readSpecBlock(layer)?.source ?? ''
    if (graph.cause === OWN_EDIT) {
      // What someone typed and never had imported is imported along with it.
      if (given.delete(layer.id)) synced.set(layer.id, typed.take(layer.id) ?? source)
      edited.add(specId)
    } else if (!edited.has(specId) && !typing.has(specId)) {
      given.add(layer.id)
      if (isOthers(graph)) {
        typed.note(layer.id, source)
        undrawn.add(layer.id, graph.cause)
      }
    }
    schedule(graph)
  }

  function observe(graph: SceneGraph) {
    for (const node of graph.getAllNodes()) if (touchesFrontmatter(node)) given.add(node.id)
    return graph.observeNodeChanges({
      before: (node) => {
        if (node.sharedStyleType === 'TEXT') noteValue(graph, node.id)
        else if (touchesFrontmatter(node) && node.parentId)
          noteFrontmatter(graph, node, node.parentId)
        else noteBlock(graph, node)
      },
      created: (node) => {
        noteBlock(graph, node)
        if (!touchesFrontmatter(node)) return
        if (isOthers(graph)) undrawn.add(node.id, graph.cause)
        if (graph.cause !== OWN_EDIT || graph.isApplyingImportedState) given.add(node.id)
        else if (node.parentId) edited.add(node.parentId)
        schedule(graph)
      },
      beforeRecord: (kind, id) => noteValue(graph, id, kind === 'collection')
    })
  }

  let stop = observe(ctx.graph)
  ctx.onEditorEvent('graph:replaced', (graph) => {
    stop()
    edited.clear()
    typing.clear()
    written.clear()
    synced.clear()
    given.clear()
    undrawn.clear()
    refused.clear()
    typed.clear()
    followed = null
    stop = observe(graph)
  })
  // Front matter left while it was typed into is imported once the typing ends, even when the
  // end itself records nothing, as after a formatting change recorded the typing already; and
  // the text left alone meanwhile is drawn with the tokens as they are now.
  ctx.onEditorEvent('text:edit-ended', () => {
    for (const id of typing) edited.add(id)
    typing.clear()
    if (!undrawn.isEmpty()) followedTimer.start()
    schedule(ctx.graph)
  })

  return {
    /** Brings a spec just made a DESIGN.md in step: its front matter's tokens, then the document's. */
    syncSpecTokens(specId: string) {
      const spec = ctx.graph.getNode(specId)
      const front = spec && specDesignFrontmatter(ctx.graph, spec)
      if (front) {
        given.delete(front.layer.id)
        synced.delete(front.layer.id)
      }
      edited.add(specId)
      schedule(ctx.graph)
    }
  }
}
