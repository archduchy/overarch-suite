/** What a saved file must keep while two components hold each other, which no file can. */
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

const paint = (node: SceneNode) =>
  JSON.stringify(
    node.fills.map((fill) =>
      [fill.color.r, fill.color.g, fill.color.b, fill.color.a].map((c) => Math.round(c * 255))
    )
  )

/** Whether the two layers of the file match, all the way down. */
function same(file: SceneGraph, a: SceneNode, b: SceneNode): boolean {
  if (a.name !== b.name || a.type !== b.type || paint(a) !== paint(b)) return false
  if (a.type === 'TEXT' && a.text !== b.text) return false
  const theirs = file.getChildren(b.id)
  const mine = file.getChildren(a.id)
  return mine.length === theirs.length && mine.every((child, i) => same(file, child, theirs[i]))
}

/** How one live layer and its pair in the file differ, leaving their children aside. */
function differences(
  live: SceneGraph,
  file: SceneGraph,
  a: SceneNode,
  b: SceneNode,
  opened: boolean
) {
  const found: string[] = []
  const componentOf = (graph: SceneGraph, node: SceneNode) =>
    graph.getNode(node.componentId ?? '')?.name
  if (a.type !== b.type && !opened) found.push(`${a.type} | file ${b.type}`)
  if (
    a.type === 'INSTANCE' &&
    b.type === 'INSTANCE' &&
    componentOf(live, a) !== componentOf(file, b)
  )
    found.push(`of ${componentOf(live, a)} | file of ${componentOf(file, b)}`)
  if (a.type === 'TEXT' && a.text !== b.text) found.push(`${a.text} | file ${b.text}`)
  if (a.type !== 'CANVAS' && paint(a) !== paint(b))
    found.push(`fills ${paint(a)} | file ${paint(b)}`)
  return found
}

/**
 * Every live layer is in the file with its name, text and fills, and each instance stays one of its
 * component. A save breaks the loop on purpose, so only an instance inside `looped` may open as a
 * frame, and only inside such a frame may the file hold more layers: a frame holds what its
 * instance showed. An instance outside the loop may also hold a layer its component holds in the
 * file, just as the component holds it: it has only caught up. Empty when all of that holds.
 */
export function lostFromLoop(live: SceneGraph, file: SceneGraph, looped: string[]) {
  const found: string[] = []
  const walk = (a: SceneNode, b: SceneNode, path: string, inLoop: boolean, framed: boolean) => {
    const opened = inLoop && a.type === 'INSTANCE' && b.type === 'FRAME'
    for (const what of differences(live, file, a, b, opened)) found.push(`${path}: ${what}`)
    const extras = framed || opened
    const theirs = [...file.getChildren(b.id)]
    for (const child of live.getChildren(a.id)) {
      const at = theirs.findIndex((node) => node.name === child.name)
      if (at === -1) found.push(`${path}/${child.name}: missing from the file`)
      else {
        const inside = inLoop || looped.includes(a.id)
        walk(child, theirs.splice(at, 1)[0], `${path}/${child.name}`, inside, extras)
      }
    }
    const caughtUp = !inLoop && !looped.includes(a.id) && b.type === 'INSTANCE'
    const source = caughtUp ? file.getChildren(b.componentId ?? '') : []
    for (const node of extras ? [] : theirs)
      if (!source.some((held) => same(file, node, held)))
        found.push(`${path}/${node.name}: only in the file`)
  }
  walk(
    expectDefined(live.getNode(live.rootId), 'document'),
    expectDefined(file.getNode(file.rootId), 'document'),
    '',
    false,
    false
  )
  return found
}
