import type { SceneNode } from '@open-pencil/scene-graph'
import type { Rect, Vector } from '@open-pencil/scene-graph/primitives'

import { hotspotAreas } from './hotspots'
import type { StageReading } from './reading'
import { cameOn, contains, CORNER, triggered, type Shown, type Spot, type Stage } from './stage'

/** Where a layer shows on the screen now, its scrolling taken in. */
export function areaOf(
  { graphOf, rootOf, scrollOf }: StageReading,
  nodeId: string,
  shown: Shown
): Rect {
  const root = rootOf(shown)
  const found =
    root &&
    hotspotAreas(graphOf(shown), root, scrollOf(shown), (node) => node.id === nodeId).at(0)?.rect
  const origin = shown.overlay?.at ?? CORNER
  return found
    ? { ...found, x: found.x + origin.x, y: found.y + origin.y }
    : { ...origin, width: 0, height: 0 }
}

/** Where a manually placed overlay goes: from the corner of the layer that opens it. */
export function manualPosition(
  reading: StageReading,
  source: SceneNode,
  shown: Shown,
  offset?: Vector
): Vector {
  const area = areaOf(reading, source.id, shown)
  return { x: area.x + (offset?.x ?? 0), y: area.y + (offset?.y ?? 0) }
}

/** What a point is over: the top overlay under it, or the screen when none covers it. */
export function spotAt({ rootOf, shows }: StageReading, stage: Stage, at: Vector): Spot | null {
  if (!shows(stage.screen, at)) return null
  for (const overlay of stage.overlays.toReversed()) {
    const root = rootOf(overlay)
    if (!root) continue
    const corner = overlay.overlay?.at ?? CORNER
    if (contains({ ...corner, width: root.width, height: root.height }, at))
      return { shown: overlay, root, at: { x: at.x - corner.x, y: at.y - corner.y } }
    // What covers the screen keeps the pointer from it.
    if (overlay.overlay?.settings.background) return null
  }
  const root = rootOf(stage.screen)
  return root ? { shown: stage.screen, root, at } : null
}

/** The layers of a surface, the frame itself first. */
export function layersOf({ graphOf }: StageReading, shown: Shown, root: SceneNode): SceneNode[] {
  return [
    root,
    ...graphOf(shown)
      .flattenTree(root.id)
      .map(({ node }) => node)
  ]
}

/** An After delay interaction waiting to play. */
export interface Waiting {
  due: number
  /** Tells it from the same one on another showing. */
  id: string
  play: (now: number) => void
}

/** The After delay interactions of the layers on show, but for those that have played. */
export function waitingInteractions(
  reading: StageReading,
  stage: Stage,
  elapsed: ReadonlySet<string>,
  run: (
    interaction: SceneNode['interactions'][number],
    node: SceneNode,
    shown: Shown,
    now: number
  ) => void
): Waiting[] {
  return [stage.screen, ...stage.overlays].flatMap((shown) => {
    const root = reading.rootOf(shown)
    if (!root) return []
    return layersOf(reading, shown, root).flatMap((node) =>
      triggered(node, ['AFTER_TIMEOUT']).flatMap((interaction) => {
        const { trigger } = interaction
        const since = cameOn(reading.graphOf(shown), shown, node)
        const id = `${shown.key}:${node.id}:${interaction.id}:${since}`
        if (trigger.type !== 'AFTER_TIMEOUT' || elapsed.has(id)) return []
        const play = (now: number) => run(interaction, node, shown, now)
        return [{ due: since + trigger.delay, id, play }]
      })
    )
  })
}
