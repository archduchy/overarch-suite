import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import type { Vector } from '@open-pencil/scene-graph/primitives'
import {
  overlaySettings,
  type PrototypeInteraction,
  type PrototypeLink,
  type PrototypeTransition,
  type PrototypeTriggerType
} from '@open-pencil/scene-graph/prototype'
import { easingSeconds, resolveMotion } from '@open-pencil/scene-graph/variables'

import { smartMatches, stageHotspots, stageScene } from './composition'
import { framesAt, hotspotAt } from './hotspots'
import { sameKeys } from './keys'
import { createLiveVariables, runActions } from './live-variables'
import { createReading } from './reading'
import type { PrototypeScene } from './scene'
import { clampScroll, scrollToLayer } from './scroll'
import {
  CORNER,
  DRAG_DISTANCE,
  HOVER_TRIGGERS,
  followLink,
  triggered,
  responds,
  contains,
  type Shown,
  type Stage,
  type Transition,
  type Move,
  type ScrollMove,
  type Hold,
  type Timer,
  type Spot,
  hoverOf,
  type ClickResult,
  type PrototypePlayerOptions
} from './stage'
import { areaOf, layersOf, manualPosition, spotAt, waitingInteractions } from './surfaces'
import { changingInstance, createVariantGraphs, type ShownVariants } from './variants'

export type { ClickResult, PrototypePlayerOptions } from './stage'

const UNCHANGED: ShownVariants = new Map()

/**
 * Plays a prototype from `startId`: what is on show, how it moves, and what the pointer and keys
 * do to it. Times are seconds on one clock, and points are on the current screen, from its top
 * left corner. It reads the document as it is, so a layer deleted meanwhile is left out.
 */
export function createPrototypePlayer(
  graph: SceneGraph,
  startId: string,
  {
    screens,
    openLink,
    visible = ({ width, height }) => ({ width, height }),
    version = () => 0
  }: PrototypePlayerOptions
) {
  let nextKey = 0
  const variables = createLiveVariables()
  const variantGraph = createVariantGraphs(graph, version, () => variables.current)
  /** A screen as its variables make it, before any of its instances changed. */
  const screenGraph = (id: string) => variantGraph(id, UNCHANGED)
  /** The graph a surface is drawn from: the document's, unless its instances or variables changed. */
  const graphOf = (shown: Shown) => variantGraph(shown.id, shown.variants)
  const reading = createReading(graphOf, visible)
  const { rootOf, rangeOf, scrollOf } = reading
  let stage: Stage = { screen: show(startId, 0), overlays: [] }
  let past: { stage: Stage; via: Transition | null }[] = []
  let move: Move | null = null
  let scrollMove: ScrollMove | null = null
  let timers: Timer[] = []
  let holds: Hold[] = []
  /** The After delay interactions that have played, by showing and interaction. */
  let elapsed = new Set<string>()
  let hovered: { nodeId: string; key: number } | null = null
  let pointer: Vector | null = null
  let press: { at: Vector; last: Vector; spot: Spot | null; dragged: boolean } | null = null

  function show(id: string, since: number, scroll = new Map<string, Vector>()): Shown {
    return { id, key: nextKey++, since, scroll, variants: new Map() }
  }

  function resolve(link: PrototypeTransition, nodeId: string, on: Shown): Transition | null {
    const { duration, easing } = resolveMotion(graphOf(on), link, nodeId)
    const seconds = easingSeconds(easing, duration)
    if (link.style === 'NONE' || seconds <= 0) return null
    return { style: link.style, duration, easing, seconds }
  }

  /** Puts `to` on show, moving there by `transition`, or at once with null. */
  function go(to: Stage, transition: Transition | null, now: number, reversed = false): void {
    const from = stage
    const arrives = now + (transition?.seconds ?? 0)
    if (to.screen.key !== from.screen.key) {
      // A showing of its own, so what waits on the screen waits again when it is gone back to.
      to = { ...to, screen: { ...to.screen, key: nextKey++, since: arrives } }
      scrollMove = null
      hovered = null
      timers = []
    }
    stage = to
    move = transition
      ? {
          from,
          to,
          transition,
          start: now,
          reversed,
          smart: smartMatches(reading, from, to, transition)
        }
      : null
  }

  /** The scrolling a next screen keeps from this one, when a link asks for it. */
  function keptScroll(targetId: string, link: PrototypeLink): Map<string, Vector> {
    const kept = link.preserveScroll ? stage.screen.scroll.get(stage.screen.id) : undefined
    const drawn = screenGraph(targetId)
    const target = drawn.getNode(targetId)
    if (!kept || !target) return new Map()
    return new Map([[targetId, clampScroll(kept, rangeOf(drawn, target, true))]])
  }

  function overlayFor(
    target: SceneNode,
    link: PrototypeLink,
    source: SceneNode,
    spot: Shown,
    via: Transition | null,
    now: number
  ): Shown {
    const settings = overlaySettings(target)
    const manual = manualPosition(reading, source, spot, link.overlayOffset)
    const overlay = reading.placedOverlay(stage.screen, target, { settings, via }, manual)
    return { ...show(target.id, now + (via?.seconds ?? 0)), overlay }
  }

  function scrollTo(link: PrototypeLink, targetId: string, via: Transition | null, now: number) {
    const shown = [...stage.overlays.toReversed(), stage.screen].find(
      ({ id }) => id === targetId || graph.isDescendant(targetId, id)
    )
    if (!shown) return
    const drawn = screenGraph(shown.id)
    const goal = scrollToLayer(drawn, targetId, link.scrollOffset, (frame) =>
      rangeOf(drawn, frame, frame.id === stage.screen.id)
    )
    if (!goal) return
    const from = shown.scroll.get(goal.frameId) ?? CORNER
    if (via)
      scrollMove = {
        shown,
        frameId: goal.frameId,
        from,
        to: goal.offset,
        transition: via,
        start: now
      }
    else {
      scrollMove = null
      shown.scroll.set(goal.frameId, goal.offset)
    }
  }

  /** Follows a link from a layer on `shown`. */
  function follow(link: PrototypeLink, source: SceneNode, shown: Shown, now: number): void {
    const target = link.targetId ? graph.getNode(link.targetId) : undefined
    if (!target) return
    const via = resolve(link.transition, source.id, shown)
    if (link.navigation === 'CHANGE_TO') {
      changeVariant(source, target.id, shown, via, now)
      return
    }
    if (link.navigation === 'SCROLL_TO') {
      scrollTo(link, target.id, via, now)
      return
    }
    const over = stage.overlays.findIndex((overlay) => overlay.key === shown.key)
    if (link.navigation === 'OVERLAY' || (link.navigation === 'SWAP' && over !== -1)) {
      const drawn = screenGraph(target.id).getNode(target.id) ?? target
      const overlay = overlayFor(drawn, link, source, shown, via, now)
      const kept = link.navigation === 'SWAP' ? stage.overlays.slice(0, over) : stage.overlays
      go({ ...stage, overlays: [...kept, overlay] }, via, now)
      return
    }
    // A swap on a screen changes the screen without a way back to it. What only hovering showed
    // is not gone back to.
    if (link.navigation !== 'SWAP') past.push({ stage: holds.at(0)?.before ?? stage, via })
    go({ screen: show(target.id, now, keptScroll(target.id, link)), overlays: [] }, via, now)
  }

  /** Shows the instance around `source` as another variant, on the surface it is on. */
  function changeVariant(
    source: SceneNode,
    componentId: string,
    { key }: Shown,
    via: Transition | null,
    now: number
  ): void {
    const shown = [stage.screen, ...stage.overlays].find((one) => one.key === key)
    if (!shown) return
    const changing = changingInstance(graphOf(shown), shown.id, source, componentId)
    if (!changing || changing.instance.componentId === componentId) return
    const variants = new Map(shown.variants)
    variants.set(changing.path, { componentId, since: now + (via?.seconds ?? 0) })
    const next: Shown = { ...shown, variants }
    if (shown === stage.screen) go({ ...stage, screen: next }, via, now)
    else {
      const overlays = stage.overlays.map((one) => (one === shown ? next : one))
      go({ ...stage, overlays }, via, now)
    }
  }

  function back(now: number): boolean {
    const last = past.pop()
    if (!last) return false
    go(last.stage, last.via, now, true)
    return true
  }

  /** Closes the overlay an interaction is in, or the top one, and those over it. */
  function close(shown: Shown | null, now: number): boolean {
    const own = stage.overlays.findIndex((overlay) => overlay.key === shown?.key)
    const index = own !== -1 ? own : stage.overlays.length - 1
    if (index < 0) return false
    const via = stage.overlays[index].overlay?.via ?? null
    go({ ...stage, overlays: stage.overlays.slice(0, index) }, via, now, true)
    return true
  }

  /** A surface as it is on show now, which an action before this one may have changed. */
  const currently = (shown: Shown) =>
    [stage.screen, ...stage.overlays].find(({ key }) => key === shown.key) ?? shown

  function run(interaction: PrototypeInteraction, source: SceneNode, shown: Shown, now: number) {
    const drawn = graphOf(currently(shown))
    const before = variables.current
    variables.forget()
    runActions(
      interaction.actions,
      (conditional) => variables.choose(drawn, source.id, conditional),
      (action) => {
        variables.forget()
        if (action.type === 'NODE') follow(action, source, shown, now)
        else if (action.type === 'BACK') back(now)
        else if (action.type === 'CLOSE') close(shown, now)
        else if (action.type === 'SET_VARIABLE' || action.type === 'SET_VARIABLE_MODE')
          variables.set(drawn, source.id, action)
        else followLink(openLink, action, interaction.trigger.type)
      }
    )
    // Every surface shows the variables at once, those a transition moves included.
    if (move && variables.current !== before)
      move = { ...move, smart: smartMatches(reading, move.from, move.to, move.transition) }
  }

  /** Runs a layer's interactions for a trigger, each now or after its delay. */
  function fire(node: SceneNode, shown: Shown, type: PrototypeTriggerType, now: number): boolean {
    const interactions = triggered(node, [type])
    for (const interaction of interactions) {
      const { trigger } = interaction
      const delay = 'delay' in trigger ? (trigger.delay ?? 0) : 0
      const play = (at: number) => {
        if (type === 'ON_HOVER') hold('hover', interaction, node, shown, at)
        else if (type === 'ON_PRESS') hold('press', interaction, node, shown, at)
        else run(interaction, node, shown, at)
      }
      if (delay <= 0) play(now)
      else timers.push({ due: now + delay, hoverOf: hoverOf(type, node), run: play })
    }
    return interactions.length > 0
  }

  /** Runs an interaction that lasts while the pointer stays, and remembers how to undo it. */
  function hold(
    kind: Hold['kind'],
    interaction: PrototypeInteraction,
    node: SceneNode,
    shown: Shown,
    now: number
  ): void {
    const before = stage
    const area = areaOf(reading, node.id, shown)
    const count = past.length
    run(interaction, node, shown, now)
    if (stage === before) return
    const opened = stage.overlays.find(({ key }) => before.overlays.every((o) => o.key !== key))
    const current = [stage.screen, ...stage.overlays].find(({ key }) => key === shown.key)
    const via = move && !move.reversed ? move.transition : null
    holds.push({
      kind,
      area,
      before,
      past: count,
      via,
      overlayKey: opened?.key ?? null,
      changed: current !== undefined && !opened
    })
  }

  /** Undoes what was held from `index` on, back to what showed before. */
  function letGo(index: number, now: number): void {
    const held = holds.at(index)
    if (!held) return
    holds = holds.slice(0, index)
    past = past.slice(0, held.past)
    go(held.before, held.via, now, true)
  }

  function nodeAt(spot: Spot | null, types: readonly PrototypeTriggerType[]): SceneNode | null {
    return (
      spot &&
      hotspotAt(graphOf(spot.shown), spot.root, spot.at, scrollOf(spot.shown), responds(types))
    )
  }

  function overOverlay(key: number | null, at: Vector): boolean {
    const spot = key === null ? null : spotAt(reading, stage, at)
    return !!spot && spot.shown.key === key
  }

  function updateHover(now: number): void {
    if (!pointer) return
    const at = pointer
    const left = holds.findIndex(
      ({ kind, area, overlayKey }) =>
        kind === 'hover' && !contains(area, at) && !overOverlay(overlayKey, at)
    )
    if (left !== -1) letGo(left, now)
    // While something is held by hovering, what it shows stays until the pointer leaves.
    if (left === -1 && holds.some(({ kind, changed }) => kind === 'hover' && !changed)) return
    const spot = spotAt(reading, stage, at)
    const node = nodeAt(spot, HOVER_TRIGGERS)
    if (hovered && hovered.nodeId === node?.id && hovered.key === spot?.shown.key) return
    const old = hovered
    hovered = node && spot ? { nodeId: node.id, key: spot.shown.key } : null
    if (old) {
      timers = timers.filter(({ hoverOf: id }) => id !== old.nodeId)
      const shown = [stage.screen, ...stage.overlays].find(({ key }) => key === old.key)
      const leaving = shown && graphOf(shown).getNode(old.nodeId)
      if (leaving) fire(leaving, shown, 'MOUSE_LEAVE', now)
    }
    if (node && spot && hovered) {
      fire(node, spot.shown, 'MOUSE_ENTER', now)
      fire(node, spot.shown, 'ON_HOVER', now)
    }
  }

  function settle(now: number): void {
    if (move && now >= move.start + move.transition.seconds) move = null
  }

  /** Tells, once asked again, whether what shows is other than now. */
  function watching(): () => boolean {
    const before = stage
    const { current } = variables
    return () => stage !== before || variables.current !== current
  }

  function pointerMove(at: Vector, now: number): boolean {
    settle(now)
    const before = stage
    const changed = watching()
    pointer = at
    let scrolled = false
    if (press) {
      const far = Math.hypot(at.x - press.at.x, at.y - press.at.y) > DRAG_DISTANCE
      if (far && !press.dragged) {
        press.dragged = true
        const node = nodeAt(press.spot, ['DRAG'])
        if (node && press.spot) fire(node, press.spot.shown, 'DRAG', now)
      } else if (press.dragged && stage === before)
        scrolled = scrollAt(press.at, { x: press.last.x - at.x, y: press.last.y - at.y })
      if (press.dragged) press.last = at
      return changed() || scrolled
    }
    updateHover(now)
    return changed() || timers.length > 0
  }

  function pointerDown(at: Vector, now: number): boolean {
    settle(now)
    const before = stage
    const changed = watching()
    pointer = at
    const spot = spotAt(reading, stage, at)
    press = { at, last: at, spot, dragged: false }
    const down = nodeAt(spot, ['MOUSE_DOWN'])
    const pressed = nodeAt(spot, ['ON_PRESS'])
    if (down && spot) fire(down, spot.shown, 'MOUSE_DOWN', now)
    if (pressed && spot && stage === before) fire(pressed, spot.shown, 'ON_PRESS', now)
    return changed()
  }

  function pointerUp(at: Vector, now: number): ClickResult {
    settle(now)
    pointer = at
    const pressed = press
    press = null
    const held = holds.findIndex(({ kind }) => kind === 'press')
    if (held !== -1) {
      letGo(held, now)
      return 'played'
    }
    if (!pressed) return 'played'
    const spot = spotAt(reading, stage, at)
    const up = nodeAt(spot, ['MOUSE_UP'])
    const before = stage
    if (up && spot) fire(up, spot.shown, 'MOUSE_UP', now)
    if (stage !== before || pressed.dragged) return 'played'
    if (dismissAt(at, now)) return 'played'
    const node = nodeAt(spot, ['ON_CLICK'])
    const same = node && node.id === nodeAt(pressed.spot, ['ON_CLICK'])?.id
    if (same && spot) {
      const clicked = stage
      fire(node, spot.shown, 'ON_CLICK', now)
      // What a click goes to stays when the pointer leaves what was hovered.
      if (stage !== clicked) holds = []
      return 'played'
    }
    return up || nodeAt(pressed.spot, ['MOUSE_DOWN']) ? 'played' : 'missed'
  }

  /** Closes the overlays a click falls outside of, from the top, that close that way. */
  function dismissAt(at: Vector, now: number): boolean {
    const top = stage.overlays.at(-1)
    const root = top && rootOf(top)
    if (!top?.overlay?.settings.closeOnClickOutside || !root) return false
    if (contains({ ...top.overlay.at, width: root.width, height: root.height }, at)) return false
    return close(top, now)
  }

  function pointerLeave(now: number): boolean {
    const changed = watching()
    press = null
    pointer = { x: Infinity, y: Infinity }
    updateHover(now)
    pointer = null
    return changed()
  }

  /** Scrolls the innermost frame under a point that still has room that way. */
  function scrollAt(at: Vector, by: Vector): boolean {
    const spot = spotAt(reading, stage, at)
    if (!spot) return false
    const { shown } = spot
    const drawn = graphOf(shown)
    const reach = (node: SceneNode) =>
      rangeOf(drawn, node, shown === stage.screen && node.id === spot.root.id)
    const frames = framesAt(drawn, spot.root, spot.at, scrollOf(shown), (node) => {
      const range = reach(node)
      return range.x > 0 || range.y > 0
    })
    for (const frame of frames) {
      const from = shown.scroll.get(frame.id) ?? CORNER
      const to = clampScroll({ x: from.x + by.x, y: from.y + by.y }, reach(frame))
      if (to.x === from.x && to.y === from.y) continue
      scrollMove = null
      shown.scroll.set(frame.id, to)
      return true
    }
    return false
  }

  /** Runs the Key interaction those keys start, the top overlay's before the screen's. */
  function key(codes: readonly number[], now: number): boolean {
    settle(now)
    for (const shown of [...stage.overlays.toReversed(), stage.screen]) {
      const root = rootOf(shown)
      if (!root) continue
      for (const node of layersOf(reading, shown, root)) {
        const interaction = triggered(node, ['ON_KEY_DOWN']).find(
          ({ trigger }) => trigger.type === 'ON_KEY_DOWN' && sameKeys(trigger.keyCodes, codes)
        )
        if (!interaction) continue
        run(interaction, node, shown, now)
        return true
      }
    }
    return false
  }

  function goTo(id: string, now: number): boolean {
    if (!graph.getNode(id)) return false
    past.push({ stage, via: null })
    holds = []
    timers = []
    go({ screen: show(id, now), overlays: [] }, null, now)
    return true
  }

  /** Shows the next or the previous of the screens at once; false at either end. */
  function step(by: 1 | -1, now: number): boolean {
    const index = screens.indexOf(stage.screen.id)
    const next = index === -1 ? screens.at(0) : screens[index + by]
    return next !== undefined && goTo(next, now)
  }

  function restart(now: number, id = startId): void {
    past = []
    holds = []
    timers = []
    elapsed = new Set()
    variables.reset()
    scrollMove = null
    go({ screen: show(id, now), overlays: [] }, null, now)
  }

  /** The After delay interactions waiting, of the layers on show. */
  const delayed = () => waitingInteractions(reading, stage, elapsed, run)

  /** When something next happens by itself, or null when nothing waits. */
  function dueAt(): number | null {
    let next: number | null = null
    for (const { due } of [...timers, ...delayed()]) next = Math.min(next ?? due, due)
    return next
  }

  /** Ends what has run its course by `now` and starts what was waiting for it. */
  function tick(now: number): void {
    settle(now)
    if (scrollMove && now >= scrollMove.start + scrollMove.transition.seconds) {
      scrollMove.shown.scroll.set(scrollMove.frameId, scrollMove.to)
      scrollMove = null
    }
    const ready = timers.filter(({ due }) => due <= now)
    timers = timers.filter(({ due }) => due > now)
    for (const timer of ready) timer.run(now)
    // One at a time: the first to play may leave the screen the others wait on.
    const waited = delayed().find(({ due }) => due <= now)
    if (!waited) return
    elapsed.add(waited.id)
    waited.play(now)
  }

  function sceneAt(now: number): PrototypeScene {
    return stageScene({ ...reading, scrollMove, now }, stage, move)
  }

  return {
    get screenId() {
      return stage.screen.id
    },
    get overlayIds() {
      return stage.overlays.map(({ id }) => id)
    },
    /** Whether anything moves at `now`, so frames are drawn. */
    animating: (now: number) =>
      (move !== null && now < move.start + move.transition.seconds) || scrollMove !== null,
    /** Whether the pointer is over something a click plays, for its cursor. */
    clickable: (at: Vector) =>
      nodeAt(spotAt(reading, stage, at), ['ON_CLICK', 'MOUSE_DOWN', 'ON_PRESS']) !== null,
    dueAt,
    tick,
    sceneAt,
    hotspots: () => stageHotspots(reading, stage),
    pointerMove,
    pointerDown,
    pointerUp,
    pointerLeave,
    scrollAt,
    key,
    back: (now: number) => {
      settle(now)
      return back(now)
    },
    step,
    restart
  }
}

export type PrototypePlayer = ReturnType<typeof createPrototypePlayer>
