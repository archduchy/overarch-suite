import type { PrototypeBlock } from '@open-pencil/scene-graph/prototype'

/** Whether the block at `at` is what plays when no condition is true: a last one without any. */
export function isElse(blocks: readonly PrototypeBlock[], at: number): boolean {
  return at > 0 && at === blocks.length - 1 && blocks[at].condition === null
}

/** A conditional as it is added: an if to write a condition for, and an else, both empty. */
export function newBlocks(): PrototypeBlock[] {
  return [
    { condition: null, actions: [] },
    { condition: null, actions: [] }
  ]
}

/**
 * Adds another condition to try after the ones there are, before the else. It starts out false, as
 * a last block without a condition would be an else.
 */
export function addElseIf(blocks: readonly PrototypeBlock[]): PrototypeBlock[] {
  const at = isElse(blocks, blocks.length - 1) ? blocks.length - 1 : blocks.length
  return blocks.toSpliced(at, 0, { condition: false, actions: [] })
}

/** Adds what plays when no condition is true. */
export function addElse(blocks: readonly PrototypeBlock[]): PrototypeBlock[] {
  return [...blocks, { condition: null, actions: [] }]
}

/** Whether a block can go: the if only where an else if takes its place. */
export function canRemoveBlock(blocks: readonly PrototypeBlock[], at: number): boolean {
  return at > 0 || (blocks.length > 1 && !isElse(blocks, 1))
}

/**
 * Takes a block away with its actions. One before it that has no condition yet does not become
 * the else by being last: it is given a condition that is never true.
 */
export function removeBlock(blocks: readonly PrototypeBlock[], at: number): PrototypeBlock[] {
  const kept = blocks.toSpliced(at, 1)
  return kept.map((block, index) =>
    isElse(kept, index) && !isElse(blocks, blocks.indexOf(block))
      ? { ...block, condition: false }
      : block
  )
}
