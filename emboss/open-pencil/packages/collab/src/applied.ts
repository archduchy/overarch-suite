import type { LayerFields } from './followed'
import type { Unsent } from './unsent'

/** What the room's changes did to the graph. */
export interface AppliedChanges {
  /** Whether they brought layers in an older room's shape. */
  isLegacy: boolean
  /** The layers they reached that this app worked values out for before, as in a layout. */
  derived: readonly string[]
  /** The fields they gave values of layers that are bound to variables. */
  told: LayerFields
  /** The layers whose bindings they may give another value, with those bindings they brought. */
  rebound: LayerFields
}

export const NO_CHANGES: AppliedChanges = {
  isLegacy: false,
  derived: [],
  told: new Map(),
  rebound: new Map()
}

/** How a layer of the room is taken in. */
export interface ApplyOptions {
  /** Whether a layer of a page still in the file waits for it. */
  wait?: boolean
  /** What this peer changed that the room was not sent yet. */
  keep?: Unsent
  /** Of a layer there already, the only fields of the room to take. */
  only?: ReadonlySet<string>
  /** Fields to leave as they are. */
  except?: ReadonlySet<string>
}
