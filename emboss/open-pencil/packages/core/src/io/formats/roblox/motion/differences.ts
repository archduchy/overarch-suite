import { pick } from 'es-toolkit/object'
import { isEqualWith } from 'es-toolkit/predicate'

import {
  bool,
  float,
  share,
  type RobloxItem,
  type RobloxProperties,
  type RobloxValue
} from '#core/io/formats/roblox/file/values'
import { childSteps, nameOf, type RobloxSteps } from '#core/io/formats/roblox/luau/tree'

/** An object of the screen that looks another way in a state. */
export interface ChangedObject {
  steps: RobloxSteps
  rest: RobloxProperties
  state: RobloxProperties
}

/** An object only a state has: made when the game starts, and shown in that state. */
export interface AddedObject {
  holder: RobloxSteps
  /** As it is while it does not show. */
  item: RobloxItem
}

export interface StateDifferences {
  changed: ChangedObject[]
  added: AddedObject[]
  /** What the state shows that a script cannot. */
  left: string[]
}

/** What Roblox gives a property the file leaves out. */
const DEFAULTS: RobloxProperties = {
  BackgroundTransparency: float(0),
  ClipsDescendants: bool(false),
  ImageTransparency: float(0),
  LineHeight: float(1),
  RichText: bool(false),
  Rotation: float(0),
  TextScaled: bool(false),
  TextTransparency: float(0),
  TextWrapped: bool(false),
  Transparency: float(0),
  Visible: bool(true)
}

/** How a modifier is while it does nothing. */
const WITHOUT_EFFECT: Readonly<Record<string, RobloxProperties>> = {
  UICorner: { CornerRadius: share(0) },
  UIGradient: { Enabled: bool(false) },
  UIScale: { Scale: float(1) },
  UIShadow: { Transparency: float(1) },
  UIStroke: { Transparency: float(1) }
}
/** What the properties above are while it does something. */
const WITH_EFFECT: Readonly<Record<string, RobloxProperties>> = {
  UIGradient: { Enabled: bool(true) },
  UIShadow: { Transparency: float(0) },
  UIStroke: { Transparency: float(0) }
}

const TOLERANCE = 1e-4

const sameValue = (a: RobloxValue, b: RobloxValue) =>
  isEqualWith(a, b, (x: unknown, y: unknown) =>
    typeof x === 'number' && typeof y === 'number' ? Math.abs(x - y) <= TOLERANCE : undefined
  )

const valueOf = (properties: RobloxProperties, name: string): RobloxValue | undefined =>
  Object.hasOwn(properties, name) ? properties[name] : undefined

/** Whether an item is an object that can be hidden, not a modifier of one. */
const isObject = ({ className }: RobloxItem) => !className.startsWith('UI')

/** The picture an item waits for. */
const pictureOf = ({ attributes }: RobloxItem) => attributes?.Picture

class Comparison {
  readonly found: StateDifferences = { changed: [], added: [], left: [] }
  constructor(private readonly samePicture: (rest: string, state: string) => boolean) {}

  private change(steps: RobloxSteps, rest: RobloxProperties, state: RobloxProperties): void {
    const names = Object.keys(rest).filter((name) => !sameValue(rest[name], state[name]))
    if (names.length > 0)
      this.found.changed.push({ steps, rest: pick(rest, names), state: pick(state, names) })
  }

  private properties(rest: RobloxItem, state: RobloxItem, steps: RobloxSteps): void {
    const before: RobloxProperties = {}
    const after: RobloxProperties = {}
    const names = new Set([...Object.keys(rest.properties), ...Object.keys(state.properties)])
    names.delete('Name')
    for (const name of names) {
      const own = valueOf(rest.properties, name) ?? valueOf(DEFAULTS, name)
      const other = valueOf(state.properties, name) ?? valueOf(DEFAULTS, name)
      if (own && other && sameValue(own, other)) continue
      if (own && other) {
        before[name] = own
        after[name] = other
      } else this.found.left.push(`${name} of ${nameOf(rest)}`)
    }
    this.change(steps, before, after)
    const [picture, shown] = [pictureOf(rest), pictureOf(state)]
    if (picture && shown && !this.samePicture(picture, shown))
      this.found.left.push(`another picture for ${nameOf(rest)}`)
  }

  private gone(item: RobloxItem, steps: RobloxSteps): void {
    if (isObject(item)) {
      const visible = valueOf(item.properties, 'Visible') ?? bool(true)
      this.change(steps, { Visible: visible }, { Visible: bool(false) })
      return
    }
    const off = Object.hasOwn(WITHOUT_EFFECT, item.className) && WITHOUT_EFFECT[item.className]
    if (!off) {
      this.found.left.push(`no ${item.className}`)
      return
    }
    this.change(steps, this.effect(item, off), off)
  }

  /** A modifier's own values of the properties that turn it off. */
  private effect(item: RobloxItem, off: RobloxProperties): RobloxProperties {
    const on = Object.hasOwn(WITH_EFFECT, item.className) ? WITH_EFFECT[item.className] : {}
    return Object.fromEntries(
      Object.keys(off).flatMap((name) => {
        const value = valueOf(item.properties, name) ?? valueOf(on, name)
        return value ? [[name, value]] : []
      })
    )
  }

  /** Adds what only the state has to `rest` as well, where the next state finds it. */
  private extra(
    item: RobloxItem,
    rest: RobloxItem[],
    holder: RobloxSteps,
    steps: RobloxSteps
  ): void {
    const off = isObject(item)
      ? { Visible: bool(false) }
      : Object.hasOwn(WITHOUT_EFFECT, item.className) && WITHOUT_EFFECT[item.className]
    if (!off) {
      this.found.left.push(`a ${item.className}`)
      return
    }
    const on = isObject(item) ? { Visible: bool(true) } : this.effect(item, off)
    const hidden = { ...item, properties: { ...item.properties, ...off } }
    rest.push(hidden)
    this.found.added.push({ holder, item: hidden })
    this.change(steps, off, on)
    if (pictureOf(item)) this.found.left.push(`the picture of ${nameOf(item)}`)
  }

  /** Compares what two objects hold: those of one name and class with each other. */
  children(
    rest: RobloxItem[],
    state: readonly RobloxItem[],
    holder: RobloxSteps,
    restSteps: readonly RobloxSteps[number][]
  ): void {
    const free = new Set(state)
    const pairs = rest.map((item) => {
      const twin = [...free].find(
        (each) => each.className === item.className && nameOf(each) === nameOf(item)
      )
      if (twin) free.delete(twin)
      return { item, twin }
    })
    for (const pair of pairs) {
      if (pair.twin) continue
      // A layer the variant calls something else, such as its label.
      pair.twin = [...free].find((each) => each.className === pair.item.className)
      if (pair.twin) free.delete(pair.twin)
    }
    pairs.forEach(({ item, twin }, index) => {
      const steps = [...holder, restSteps[index]]
      if (!twin) {
        this.gone(item, steps)
        return
      }
      this.properties(item, twin, steps)
      this.children(item.children, twin.children, steps, childSteps(item.children))
    })
    const counts = new Map<string, number>()
    for (const { name, nth } of restSteps) counts.set(name, Math.max(counts.get(name) ?? 0, nth))
    for (const item of free) {
      const name = nameOf(item)
      const nth = (counts.get(name) ?? 0) + 1
      counts.set(name, nth)
      this.extra(item, rest, holder, [...holder, { name, nth }])
    }
  }
}

/**
 * What a state changes of the objects `rest` under `holder`, where `restSteps` are the last steps
 * to each of them. What only the state has is added to `rest`, hidden, for the next state.
 */
export function stateDifferences(
  rest: RobloxItem[],
  state: readonly RobloxItem[],
  holder: RobloxSteps,
  restSteps: RobloxSteps,
  samePicture: (rest: string, state: string) => boolean
): StateDifferences {
  const comparison = new Comparison(samePicture)
  comparison.children(rest, state, holder, restSteps)
  return comparison.found
}
