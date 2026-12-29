import {
  mergeCauses,
  OWN_EDIT,
  type SceneGraph,
  type SceneNode,
  type WriteCause
} from '@open-pencil/scene-graph'
import { readSpecBlock, specDrawingBytes, type SpecDrawing } from '@open-pencil/scene-graph/specs'
import { variableValueReferences } from '@open-pencil/scene-graph/variables'

import type { SpecWriter, TokenWriters } from '#core/specs'

/** How much of what others are behind is drawn along with a change of the person here. */
const MOST_ALONG_BYTES = 64 * 1024

/** Whether a node is a block of a spec that draws tokens. */
export function drawsTokens(node: SceneNode): boolean {
  const block = readSpecBlock(node)
  return block !== null && (block.kind === 'tokens' || /:token|\{/.test(block.source))
}

const keyOf = (cause: WriteCause) =>
  cause === OWN_EDIT ? cause : Array.from(cause).toSorted().join(',')

interface Change {
  readonly cause: WriteCause
}

/**
 * What others changed that the specs do not show yet: blocks, variables, collections, and text
 * styles, each with who did. However it comes to be drawn later, it is drawn for them.
 */
export function createUndrawnChanges() {
  const changes = new Map<string, Change>()
  /** The same with the variables that refer to one that changed. */
  let reached: Map<string, WriteCause> | null = null

  function reach(graph: SceneGraph): Map<string, WriteCause> {
    const found = new Map([...changes].map(([id, { cause }]) => [id, cause]))
    const users = new Map<string, string[]>()
    for (const { id, valuesByMode } of graph.variables.values())
      for (const other of Object.values(valuesByMode).flatMap(variableValueReferences))
        users.set(other, [...(users.get(other) ?? []), id])
    // What is set while this goes on is visited too.
    for (const [id, cause] of found)
      for (const user of users.get(id) ?? []) if (!found.has(user)) found.set(user, cause)
    return found
  }

  /** Who is behind any of these; null where nobody else is. */
  function causeOf(graph: SceneGraph, ids: Iterable<string>): WriteCause | null {
    if (changes.size === 0) return null
    reached ??= reach(graph)
    let merged: WriteCause | null = null
    for (const id of ids) {
      const cause = reached.get(id)
      if (cause) merged = merged ? mergeCauses(merged, cause) : cause
    }
    return merged
  }

  return {
    add(id: string, cause: WriteCause) {
      changes.set(id, { cause: mergeCauses(changes.get(id)?.cause ?? cause, cause) })
      reached = null
    },
    forget(id: string) {
      if (changes.delete(id)) reached = null
    },
    isEmpty: () => changes.size === 0,
    /** Has what variables refer to looked at again. */
    refresh: () => (reached = null),
    clear() {
      changes.clear()
      reached = null
    },

    /**
     * How the person here has specs drawn: at once, but what others are behind only as far as
     * there is room for them, apart from a little that comes along.
     */
    ownWriters(graph: SceneGraph, writerFor: (cause: WriteCause) => SpecWriter): TokenWriters {
      const write = writerFor(OWN_EDIT)
      const asking = askEach(writerFor)
      let along = MOST_ALONG_BYTES
      const drawn = (layerId: string, cause: WriteCause | null, size?: SpecDrawing): SpecWriter => {
        if (!cause) return write
        return (whole, draw) => {
          const bytes = specDrawingBytes(size ?? whole)
          if (bytes > along) return asking.writer(layerId, cause)?.(whole, draw) ?? false
          along -= bytes
          return write(whole, draw)
        }
      }
      return {
        isLeft: (layerId) => changes.has(layerId),
        of: (layerId, records) => drawn(layerId, causeOf(graph, records)),
        ofFrontmatter: (layerId, growth) => drawn(layerId, causeOf(graph, changes.keys()), growth),
        isDrawnWithout: (id) => causeOf(graph, [id]) !== null
      }
    },

    /**
     * How specs are drawn for others: each block for those behind what it shows, or else for
     * `unnamed`, and no more for anybody once something of theirs does not fit.
     */
    followedWriters(
      graph: SceneGraph,
      unnamed: WriteCause | null,
      writerFor: (cause: WriteCause) => SpecWriter
    ) {
      const drawing = new Map(changes)
      const asking = askEach(writerFor)
      const writerOf = (layerId: string, records: Iterable<string>) => {
        const cause = causeOf(graph, [layerId, ...records]) ?? unnamed
        return cause && asking.writer(layerId, cause)
      }
      const writers: TokenWriters = {
        isLeft(layerId) {
          const cause = changes.get(layerId)?.cause
          return cause !== undefined && asking.isRefused(cause)
        },
        of: writerOf,
        ofFrontmatter: (layerId) => writerOf(layerId, drawing.keys()),
        isDrawnWithout: () => false
      }
      return {
        writers,
        /** Forgets what is drawn now, apart from the blocks in `kept`. */
        finish(kept: ReadonlySet<string>) {
          for (const [id, change] of drawing)
            if (changes.get(id) === change && !kept.has(id) && !asking.isRefused(change.cause))
              changes.delete(id)
          reached = null
        },
        /** The blocks that did not fit. */
        refused: asking.blocks
      }
    }
  }
}

/** Asks for each cause whether something may be drawn, until something of theirs does not fit. */
function askEach(writerFor: (cause: WriteCause) => SpecWriter) {
  const refused = new Set<string>()
  const blocks = new Set<string>()
  const isRefused = (cause: WriteCause) =>
    refused.size > 0 &&
    (refused.has(keyOf(cause)) || Array.from(cause).some((id) => refused.has(id)))
  return {
    isRefused,
    blocks: blocks as ReadonlySet<string>,
    writer(layerId: string, cause: WriteCause): SpecWriter | null {
      if (isRefused(cause)) return null
      const write = writerFor(cause)
      return (size, draw) => {
        if (write(size, draw)) return true
        refused.add(keyOf(cause))
        blocks.add(layerId)
        return false
      }
    }
  }
}
