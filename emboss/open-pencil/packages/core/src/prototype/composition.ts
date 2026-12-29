import type { Vector } from '@open-pencil/scene-graph/primitives'
import { transitionFrames, type SlideFrame } from '@open-pencil/scene-graph/slides'
import { easingPosition } from '@open-pencil/scene-graph/variables'

import type { LayerMotion } from '#core/canvas/renderer/types'

import { hotspotAreas, intersect } from './hotspots'
import type { StageReading } from './reading'
import type { PrototypeHotspot, PrototypeScene, PrototypeSurface } from './scene'
import { scrolledLayers } from './scroll'
import { matchLayers, smartAnimate, type AnimatedScreen } from './smart-animate'
import {
  CORNER,
  HINTED_TRIGGERS,
  responds,
  type Move,
  type Transition,
  type ScrollMove,
  type Shown,
  type Stage
} from './stage'

const STILL: SlideFrame = { x: 0, y: 0, opacity: 1, dim: 0 }
const NO_LAYERS: ReadonlyMap<string, LayerMotion> = new Map()

/** What a player shows at one moment. */
interface Showing extends StageReading {
  scrollMove: ScrollMove | null
  now: number
}

/** How far its frames are scrolled now, one of them perhaps on its way. */
function offsetsOf(shown: Shown, scrollMove: ScrollMove | null, now: number): Map<string, Vector> {
  if (scrollMove?.shown.key !== shown.key) return shown.scroll
  const { frameId, from, to, transition, start } = scrollMove
  const p = easingPosition(transition.easing, now - start, transition.duration)
  const at = { x: from.x + (to.x - from.x) * p, y: from.y + (to.y - from.y) * p }
  return new Map(shown.scroll).set(frameId, at)
}

function surface(
  { graphOf, rootOf, visible, scrollOf, scrollMove, now }: Showing,
  shown: Shown,
  screen: Shown,
  frame: SlideFrame,
  presence = 1,
  animated?: AnimatedScreen
): PrototypeSurface[] {
  const drawn = graphOf(shown)
  const stageNode = rootOf(screen)
  if (!drawn.getNode(shown.id) || !stageNode) return []
  const offsets = scrolledLayers(drawn, scrollOf(shown, offsetsOf(shown, scrollMove, now)))
  const layers = new Map<string, LayerMotion>(animated?.layers ?? NO_LAYERS)
  for (const [id, by] of offsets) layers.set(id, { ...by, opacity: layers.get(id)?.opacity ?? 1 })
  const background = shown.overlay?.settings.background
  const { width, height, origin = CORNER } = visible(stageNode)
  const at = shown.overlay?.at ?? CORNER
  return [
    {
      id: shown.id,
      graph: drawn,
      stage: { width, height },
      at: { x: at.x - origin.x, y: at.y - origin.y },
      frame,
      backed: !shown.overlay && frame !== STILL,
      backdrop: background ? { ...background, a: background.a * presence } : null,
      layers,
      motion: animated?.motion
    }
  ]
}

/** What a prototype shows at this moment: the stage at rest, or what `move` makes of it. */
export function stageScene(showing: Showing, stage: Stage, running: Move | null): PrototypeScene {
  const { now } = showing
  const whole = (of: Stage) => [of.screen, ...of.overlays]
  if (!running || now >= running.start + running.transition.seconds)
    return {
      surfaces: whole(stage).flatMap((shown) => surface(showing, shown, stage.screen, STILL))
    }
  const { from, to, transition, start, reversed, smart } = running
  const eased = easingPosition(transition.easing, now - start, transition.duration)
  const stays = (shown: Shown) => from.screen === to.screen && whole(from).includes(shown)
  const leaving = whole(from).filter((shown) => !stays(shown) || !whole(to).includes(shown))
  const entering = whole(to).filter((shown) => !stays(shown))
  const { style } = transition
  const played = style === 'SCROLL_ANIMATE' ? 'DISSOLVE' : style
  // Going back plays the way forward from its end: what comes on is where the way forward began.
  const frames = transitionFrames(played, reversed ? 1 - eased : eased)
  const enter = reversed ? frames.from : frames.to
  const leave = reversed ? frames.to : frames.from
  const kept = whole(to).filter(stays)
  const presence = Math.min(1, Math.max(0, eased))
  const drawn = (shown: Shown[], side: Stage, frame: SlideFrame, shows = 1) =>
    shown.flatMap((one) => surface(showing, one, side.screen, frame, shows))

  if (smart) {
    const animated = smartAnimate(smart.matches, eased)
    const next = entering.flatMap((shown) =>
      shown === smart.to
        ? surface(showing, shown, to.screen, STILL, presence, animated.to)
        : drawn([shown], to, { ...STILL, opacity: presence }, presence)
    )
    const old = leaving.flatMap((shown) => {
      const left = 1 - presence
      if (shown !== smart.from) return drawn([shown], from, { ...STILL, opacity: left }, left)
      return animated.from ? surface(showing, shown, from.screen, STILL, left, animated.from) : []
    })
    return { surfaces: [...drawn(kept, to, STILL), ...next, ...old] }
  }
  const below = reversed ? frames.above === 'to' : frames.above === 'from'
  const arriving = drawn(entering, to, enter, presence)
  const departing = drawn(leaving, from, leave, 1 - presence)
  return {
    surfaces: [
      ...drawn(kept, to, STILL),
      ...(below ? [...arriving, ...departing] : [...departing, ...arriving])
    ]
  }
}

/** What Smart animate turns into what: a screen into the next, or an overlay it swaps. */
export function smartMatches(
  { graphOf, rootOf }: StageReading,
  from: Stage,
  to: Stage,
  { style }: Transition
): Move['smart'] {
  if (style !== 'SMART_ANIMATE') return null
  const pair =
    from.screen === to.screen
      ? {
          from: from.overlays.find((overlay) => !to.overlays.includes(overlay)),
          to: to.overlays.find((overlay) => !from.overlays.includes(overlay))
        }
      : { from: from.screen, to: to.screen }
  const a = pair.from && rootOf(pair.from)
  const b = pair.to && rootOf(pair.to)
  if (!pair.from || !pair.to || !a || !b) return null
  const matches = matchLayers(
    { graph: graphOf(pair.from), root: a },
    { graph: graphOf(pair.to), root: b }
  )
  return { from: pair.from, to: pair.to, matches }
}

/** The areas a missed click hints at: what the pointer can act on now, overlays before the screen. */
export function stageHotspots(
  { graphOf, rootOf, scrollOf, visible }: StageReading,
  stage: Stage
): PrototypeHotspot[] {
  const found: PrototypeHotspot[] = []
  const screen = rootOf(stage.screen)
  const { origin, ...size } = screen ? visible(screen) : { width: 0, height: 0 }
  for (const shown of [...stage.overlays.toReversed(), stage.screen]) {
    const root = rootOf(shown)
    if (!root) continue
    const at = shown.overlay?.at ?? CORNER
    const areas = hotspotAreas(graphOf(shown), root, scrollOf(shown), responds(HINTED_TRIGGERS))
    for (const { id, rect } of areas) {
      const placed = { ...rect, x: rect.x + at.x, y: rect.y + at.y }
      const seen = origin ? intersect(placed, { ...origin, ...size }) : placed
      if (seen) found.push({ id, rect: seen })
    }
    if (shown.overlay?.settings.background) break
  }
  return found
}
