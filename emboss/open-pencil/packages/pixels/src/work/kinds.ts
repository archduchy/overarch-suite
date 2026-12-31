import type { WorkKind } from './kind'

/**
 * Where each kind of work lives. A family is loaded when one of its kinds is first asked for, so
 * a worker's file stays small. A new family needs its lines here and nothing else.
 */
const cutout = async () => (await import('../cutout/kinds')).CUTOUT_KINDS

const FAMILIES: ReadonlyMap<string, () => Promise<readonly WorkKind<unknown>[]>> = new Map([
  ['layer-mask', cutout],
  ['refine', cutout],
  ['fringe', cutout],
  ['two-lines', cutout],
  ['bleed', cutout]
])

/** Whether this version knows a kind of work, for example one named in a file. */
export const isKind = (type: string): boolean => FAMILIES.has(type)

/** The kind of that name. Its settings have to go through its own `check`. */
export async function kindOf(type: string): Promise<WorkKind<unknown>> {
  const family = await FAMILIES.get(type)?.()
  const kind = family?.find((one) => one.type === type)
  if (!kind) throw new RangeError(`There is no kind of work called ${type}`)
  return kind
}
