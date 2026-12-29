import { add, NOTHING, type Amount } from './amount'

/** The places in a layer that leave what they show to one property. */
export interface Places {
  /** Those directly in it, which an instance of it decides. */
  readonly count: number
  /** What is shown in all of them now. */
  readonly amount: Amount
  /** Those in instances within it, which may have decided already. */
  readonly nested: number
}
/** By `swap:` or `text:` and the property's ID; null for none. */
export type References = ReadonlyMap<string, Places>

const NONE: Places = { count: 0, amount: NOTHING, nested: 0 }
const MOST = 1e9
const upTo = (count: number) => Math.min(MOST, count)

export function addPlaces(to: Map<string, Places>, key: string, more: Partial<Places>, times = 1) {
  const { count, amount, nested } = to.get(key) ?? NONE
  to.set(key, {
    count: Math.max(0, upTo(count + (more.count ?? 0) * times)),
    amount: more.amount ? add(amount, more.amount, times) : amount,
    nested: Math.max(0, upTo(nested + (more.nested ?? 0) * times))
  })
}

/** Adds what is in a layer to what is around it. */
export function addReferences(to: Map<string, Places>, from: References | null) {
  for (const [key, places] of from ?? []) addPlaces(to, key, places)
}

/** The same for what is in an instance, but for the properties `decides` says it answers for. */
export function addNested(
  to: Map<string, Places>,
  from: References | null,
  decides: (property: string) => boolean,
  times = 1
) {
  for (const [key, { count, nested }] of from ?? [])
    if (!decides(propertyOf(key))) addPlaces(to, key, { nested: count + nested }, times)
}

export const propertyOf = (key: string) => key.slice(key.indexOf(':') + 1)

/** The more places of either for each property, as both may show only part of them. */
export function mostReferences(one: References | null, other: References | null) {
  if (!one || !other) return one ?? other
  const most = new Map(one)
  for (const [key, places] of other) {
    const found = most.get(key)
    if (!found || places.count + places.nested > found.count + found.nested) most.set(key, places)
  }
  return most
}
