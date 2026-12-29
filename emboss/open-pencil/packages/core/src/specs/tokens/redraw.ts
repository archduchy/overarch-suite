import type { ElementNode } from 'comark/core'
import { compact, once, partition } from 'es-toolkit'

import { elementProps } from '@open-pencil/comark'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import {
  isDesignSystemSpec,
  MAX_SPEC_SOURCE_LENGTH,
  readSpecBlock,
  specBlockLayers,
  withSpecBlock,
  type SpecBlock,
  type SpecDrawing
} from '@open-pencil/scene-graph/specs'

import { designFrontmatterUpdate, specDesignFrontmatter } from '#core/io/formats/design-md/live'
import { SPEC_PROSE_KINDS } from '#core/specs/blocks'
import { redrawSpecBlock, replaceBlockLayer } from '#core/specs/layers'
import { parseSpecBlock } from '#core/specs/parse'
import { createBreaks, specWriter, type SpecWriter } from '#core/specs/write'
import { isMarkdownElement, markdownAttribute, markdownChildren } from '#core/text/markdown/tree'

import { tokenVariable } from './inline'
import { SPEC_TOKEN_TAG } from './reference'
import {
  drawnTokenTableHeader,
  drawnTokenTableText,
  planTokenTable,
  tokenTable,
  tokenTableHeader,
  tokenTableSize,
  tokenTableText,
  type TokenTable
} from './table'

/** A front matter's Markdown is in its text and in what the block records. */
const FRONTMATTER_COPIES = 2
/** The most characters of a table to compare: a short text named often enough has no end. */
const MOST_COMPARED = 16_000_000

/** Tells how each block is drawn, by its layer and the variables and collections it shows. */
export interface TokenWriters {
  /** Whether a block is left as it is now, whatever it shows. */
  isLeft(layerId: string): boolean
  /** How a block is drawn; null for one that is left as it is now. */
  of(layerId: string, records: Iterable<string>): SpecWriter | null
  /** The same for a DESIGN.md front matter, which holds all of the document's tokens, that grows. */
  ofFrontmatter(layerId: string, growth: SpecDrawing): SpecWriter | null
  /** Whether a table is drawn without what changed of a variable or collection. */
  isDrawnWithout(recordId: string): boolean
}

/** What others typed into a DESIGN.md front matter that their apps still have to import. */
export interface TypedFrontmatter {
  /** What a block was before they typed; undefined for one nobody else typed into. */
  baselineOf(layerId: string): string | undefined
  /** Whether a block is left as it is now, told whether the document lacks something in it. */
  isAwaited(layerId: string, isTyped: boolean): boolean
}

/** How tokens are drawn again: the layers left alone, and how each layer is written. */
export interface TokenRedrawOptions {
  skip?: ReadonlySet<string>
  /** Layers drawn after all others, as those that did not fit before. */
  last?: ReadonlySet<string>
  writers?: TokenWriters
  typed?: TypedFrontmatter
  /**
   * Hears each DESIGN.md front matter block written, with the Markdown it was given and the same
   * without what others typed into it.
   */
  wrote?: (layerId: string, source: string, baseline: string) => void
  /**
   * Lays out rows of a table that show something else now, and says whether they kept their size,
   * which leaves all around them in place. Such a spec is not among those returned.
   */
  layOutRows?: (rowIds: readonly string[]) => boolean
  /** Whether nobody needs the redraw any more, as once another document is open. */
  isOver?: () => boolean
}

function writersOf(write: SpecWriter): TokenWriters {
  return {
    isLeft: () => false,
    of: () => write,
    ofFrontmatter: () => write,
    isDrawnWithout: () => false
  }
}

/** The attributes of every `:token` in a block's tree, whatever each draws now. */
function tokensIn(node: ElementNode): Record<string, unknown>[] {
  return markdownChildren(node).flatMap((child) => {
    if (!isMarkdownElement(child)) return []
    return child[0] === SPEC_TOKEN_TAG ? [elementProps(child)] : tokensIn(child)
  })
}

/** The most rows of a table to lay out one by one, rather than the whole spec once. */
const MOST_ROWS_ALONE = 50

/** A collection's table with what telling and drawing it takes. */
interface SharedTable {
  readonly table: TokenTable
  readonly size: SpecDrawing
  readonly header: string
  readonly text: () => string
  readonly records: readonly string[]
  /** The variables whose rows a table is drawn without. */
  readonly without: ReadonlySet<string>
}

/** Works each collection's table out once for all blocks that show it, until a variable changes. */
function createTables(graph: SceneGraph, writers: TokenWriters) {
  const tables = new Map<string, SharedTable | null>()
  const stop = graph.observeNodeChanges({
    before: () => undefined,
    created: () => undefined,
    beforeRecord: () => tables.clear()
  })
  function share(ref: string): SharedTable | null {
    const table = tokenTable(graph, ref)
    if (!table) return null
    const ids = table.rows.map(({ id }) => id)
    return {
      table,
      size: tokenTableSize(table),
      header: tokenTableHeader(table),
      text: once(() => tokenTableText(table)),
      records: [table.id, ...ids],
      without: new Set(ids.filter((id) => writers.isDrawnWithout(id)))
    }
  }
  return {
    of(ref: string): SharedTable | null {
      const known = tables.get(ref)
      if (known !== undefined) return known
      const shared = share(ref)
      tables.set(ref, shared)
      return shared
    },
    stop
  }
}
type Tables = ReturnType<typeof createTables>

/**
 * Draws the tokens of `specs` again with their variables' values now, and writes the document's
 * tokens into a DESIGN.md front matter, leaving any other text as it is, and returns the specs
 * whose blocks changed. A block's Markdown names its tokens, so
 * a block typed into keeps its words, and a token that drew nothing draws again.
 */
export async function redrawSpecTokens(
  graph: SceneGraph,
  specs: readonly SceneNode[],
  options: TokenRedrawOptions = {}
): Promise<SceneNode[]> {
  const { skip, last, writers = writersOf(specWriter(graph)), isOver } = options
  const changed = new Set<SceneNode>()
  const goOn = createBreaks()
  for (const spec of specs) {
    if (await rewriteDesignFrontmatter(graph, spec, { ...options, writers })) changed.add(spec)
    await goOn()
  }
  const blocks = specs.flatMap((spec) =>
    specBlockLayers(graph, spec).map(({ layer }) => ({ spec, id: layer.id }))
  )
  const [later, first] = partition(blocks, ({ id }) => last?.has(id) ?? false)
  const tables = createTables(graph, writers)
  try {
    for (const { spec, id } of [...first, ...later]) {
      await goOn()
      if (isOver?.()) break
      const layer = graph.getNode(id)
      if (!layer || layer.parentId !== spec.id || skip?.has(id) || writers.isLeft(id)) continue
      const drawn = await redrawBlock(graph, spec, layer, tables, writers)
      if (drawn === false) continue
      const isInPlace = drawn.length > 0 && drawn.length <= MOST_ROWS_ALONE
      if (!isInPlace || !options.layOutRows?.(drawn)) changed.add(spec)
    }
  } finally {
    tables.stop()
  }
  return [...changed]
}

/** The rows of a table that show something else now, and none where more than those changed. */
type ChangedRows = readonly string[]
const WHOLE: ChangedRows = []

/** Draws a block again; false where it stays as it is. */
async function redrawBlock(
  graph: SceneGraph,
  spec: SceneNode,
  layer: SceneNode,
  tables: Tables,
  writers: TokenWriters
): Promise<ChangedRows | false> {
  const block = readSpecBlock(layer)
  if (block?.kind === 'tokens') return redrawTokenTable(graph, spec, layer, block, tables, writers)
  if (!block || !SPEC_PROSE_KINDS.has(block.kind)) return false
  const { node } = await parseSpecBlock(block.source)
  const tokens = node ? tokensIn(node) : []
  if (tokens.length === 0) return false
  const write = writers.of(
    layer.id,
    compact(tokens.map((attributes) => tokenVariable(graph, attributes)?.id))
  )
  return write !== null && (await redrawSpecBlock(graph, layer, write)) && WHOLE
}

/** Draws a table again whose collection still resolves, as few of its rows as changed. */
function redrawRows(
  graph: SceneGraph,
  current: SceneNode,
  shared: SharedTable,
  writers: TokenWriters
): ChangedRows | false {
  const { table, without } = shared
  if (shared.text() === drawnTokenTableText(graph, current)) return false
  // With other columns every row is another, so the table is drawn as a whole or not at all.
  const isPart = without.size > 0 && drawnTokenTableHeader(graph, current) === shared.header
  const write = writers.of(current.id, isPart ? [] : shared.records)
  if (!write) return false
  const plan = planTokenTable(graph, current, table, isPart ? without : undefined)
  return plan.isNeeded && write(plan.size, plan.draw) && (plan.changedRows ?? WHOLE)
}

/**
 * Draws a `::tokens` block again where its collection's variables or modes changed: as a table
 * once its collection resolves, and as its Markdown once it no longer does, which keeps the
 * Markdown so the table draws again when the collection comes back.
 */
async function redrawTokenTable(
  graph: SceneGraph,
  spec: SceneNode,
  layer: SceneNode,
  block: SpecBlock,
  tables: Tables,
  writers: TokenWriters
): Promise<ChangedRows | false> {
  const parsed = await parseSpecBlock(block.source)
  const current = graph.getNode(layer.id)
  if (!parsed.node || !current || readSpecBlock(current)?.source !== block.source) return false
  const shared = tables.of(markdownAttribute(parsed.node, 'collection') ?? '')
  const drawnAsTable = current.type === 'FRAME'
  if ((shared?.size.characters ?? 0) > MOST_COMPARED) return false
  if (drawnAsTable && shared) return redrawRows(graph, current, shared, writers)
  if (!shared && !drawnAsTable) return false
  const write = writers.of(layer.id, shared?.records ?? [])
  const size = shared?.size ?? { characters: block.source.length }
  const isDrawn = write?.(size, () => {
    replaceBlockLayer(graph, spec, current, parsed, shared?.table)
  })
  return isDrawn ? WHOLE : false
}

/**
 * Writes the document's tokens into a spec's DESIGN.md front matter, its record and the text it
 * draws, where they differ from those it holds. The front matter is the spec's own Markdown, so
 * agents and the Code tab read the tokens as they are now.
 */
async function rewriteDesignFrontmatter(
  graph: SceneGraph,
  spec: SceneNode,
  { skip, writers, typed, wrote }: TokenRedrawOptions & { writers: TokenWriters }
): Promise<boolean> {
  if (!isDesignSystemSpec(spec)) return false
  const front = specDesignFrontmatter(graph, spec)
  if (!front || skip?.has(front.layer.id)) return false
  const update = await designFrontmatterUpdate(
    graph,
    front.source,
    typed?.baselineOf(front.layer.id)
  )
  const current = graph.getNode(front.layer.id)
  const block = current && readSpecBlock(current)
  if (!update || !current || !block || block.source !== front.source) return false
  if (typed?.isAwaited(current.id, update.isTyped) || update.source === null) return false
  const { source, baseline } = update
  // A block over the limit would not read back; it keeps the tokens it had.
  if (source.length > MAX_SPEC_SOURCE_LENGTH) return false
  const sizeOf = (length: number) => ({ characters: FRONTMATTER_COPIES * Math.max(0, length) })
  const write = writers.ofFrontmatter(current.id, sizeOf(source.length - front.source.length))
  const isWritten =
    write?.(sizeOf(source.length), () =>
      graph.updateNode(current.id, {
        text: source,
        pluginData: withSpecBlock(current, { ...block, source })
      })
    ) ?? false
  if (isWritten) wrote?.(current.id, source, baseline)
  return isWritten
}
