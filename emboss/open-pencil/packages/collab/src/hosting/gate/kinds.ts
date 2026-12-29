import { isInstanceLayerId } from '@open-pencil/scene-graph/instances'

import { makesCycle, rememberCycles } from './cycles'
import {
  itemOf,
  readEditedLayers,
  valueOf,
  viewAfter,
  viewBefore,
  type EditedLayer,
  type KindField,
  type LayerView
} from './edited'
import type { HeldLayers } from './held'
import type { Person } from './knowledge'
import { makesLoop, makesRing, readPlaces, rememberLoops } from './placing'
import { pathOf, unless, WRONG_PLACE } from './rule'
import type { Removal, Write } from './update'

const PAGE = 'CANVAS'
/** What other layers count on a layer to stay. */
export const COUNTED_ON: ReadonlySet<unknown> = new Set(['COMPONENT', 'COMPONENT_SET'])
/** What a layer is from the start, or was before. */
const MADE_AS: ReadonlySet<unknown> = new Set(['INSTANCE', 'COMPONENT_SET'])
/** For how many people it is remembered that they had not heard what one layer was. */
const MOST_UNAWARE = 16

const WRONG_COMPONENT = 'It has an instance show something that is no component'
const COPY = 'It holds a layer that shows another and is no instance'
const HIDDEN = 'It hides a layer that is no style or page'
const RING = 'It has instances show each other'
const NO_PAGE = 'It removes every page'

interface KindOptions {
  readonly held: HeldLayers
  readonly person: Person
  readonly writes: readonly Write[]
  readonly removals: readonly Removal[]
}

/** Judges what an edit makes of the kinds of layers, and of how they hang together. */
export function createKindRules({ held, person, writes, removals }: KindOptions) {
  const edited = readEditedLayers(writes, removals)
  const before = viewBefore(held)
  const after = viewAfter(held, edited)
  const placing = { held, person, edited, before, after }

  const isOwn = (id: string, field?: string) => {
    const item = field === undefined ? held.get(id)?._item : itemOf(held, id, field)
    return person.isTheirs(item?.id.client)
  }
  /** Whether the guest made a layer, and not just made it again after it was gone. */
  const isMine = (id: string) => isOwn(id) && (held.past.layers.get(id)?.isOwn ?? true)
  const knows = (id: string, field: KindField, change?: Write | Removal) =>
    (change && 'follows' in change && change.follows) || person.knows(itemOf(held, id, field))

  /** Whether the guest last changed or removed a layer without having heard of what it was. */
  function wasUnaware(id: string): boolean {
    const changes = held.past.layers.get(id)?.unaware.get(person)
    if (changes === undefined) return false
    for (const client of held.typedSince(id, changes)) if (!person.isTheirs(client)) return false
    return true
  }
  /** Whether a layer is of the type the guest gave it, so an undo may take that back. */
  const mayTakeBack = (id: string) => person.isTheirs(held.typedBy(id)) || wasUnaware(id)

  /** A layer of the document keeps its type, unless it is one people turn into another. */
  function typeFault(id: string, change: Write): string | null {
    const now = before.field(id, 'type')
    const { value } = change
    if (now === undefined || now === value || !knows(id, 'type', change)) return null
    if (COUNTED_ON.has(now) && !mayTakeBack(id)) return WRONG_PLACE
    const was = held.past.layers.get(id)?.types.has(value) || wasUnaware(id)
    return unless(!MADE_AS.has(value) || was || isMine(id), WRONG_PLACE)
  }

  /** A layer put in the place of another, or of one that is gone, is what that one was. */
  function newLayerFault(id: string): string | null {
    const type = after.field(id, 'type')
    const now = before.field(id, 'type')
    if (now !== undefined && (now === PAGE) !== (type === PAGE)) return WRONG_PLACE
    if (type === 'COMPONENT' || type === held.lastType(id) || wasUnaware(id)) return null
    if (now !== undefined && !knows(id, 'type')) return null
    if (mayTakeBack(id) && held.past.layers.get(id)?.types.has(type)) return null
    for (const instance of held.instancesOf(id))
      if (person.knows(itemOf(held, instance, 'componentId'))) return WRONG_COMPONENT
    return null
  }

  /**
   * Whether another layer than an instance comes to name one it was copied from, as an instance's
   * layers did in older rooms. The host's app turns those into layers of its own making, which
   * would take them off what the guest put on the board.
   */
  function isOldCopy(id: string, { isNew, fields }: EditedLayer): boolean {
    if (!isNew && !fields.has('type') && !fields.has('componentId')) return false
    const named = after.field(id, 'componentId')
    if (typeof named !== 'string' || named === '' || isInstanceLayerId(id)) return false
    const wasOne = before.has(id) && before.field(id, 'type') !== 'INSTANCE'
    if (wasOne && before.field(id, 'componentId') === named) return false
    // Someone may detach an instance while someone else has it show another component.
    return (['type', 'componentId'] as const).every(
      (field) =>
        isNew || before.field(id, field) === undefined || knows(id, field, fields.get(field))
    )
  }

  /** An instance shows a component, one inside another instance the layer it was copied from. */
  function shownFault(id: string, layer: EditedLayer): string | null {
    const { isNew, fields } = layer
    if (after.field(id, 'type') !== 'INSTANCE') return isOldCopy(id, layer) ? COPY : null
    const shown = after.field(id, 'componentId')
    if (held.past.hasShown(id, shown)) return null
    if (typeof shown !== 'string') {
      const had = before.field(id, 'componentId')
      if (isNew || fields.has('type') || typeof had !== 'string') return null
      const isFree =
        isOwn(id, 'componentId') || !knows(id, 'componentId', fields.get('componentId'))
      return unless(isFree, WRONG_COMPONENT)
    }
    if (shown === id) return WRONG_COMPONENT
    // It may be gone, or in a library.
    if (!after.has(shown)) return null
    const type = after.field(shown, 'type')
    if (type === 'COMPONENT' || type === 'INSTANCE') return null
    if (shown === before.field(id, 'componentId') || held.instancesOf(shown).size > 0) return null
    const target = edited.get(shown)
    const isKnown = target?.isNew || target?.fields.has('type') || knows(shown, 'type')
    return unless(!isKnown, WRONG_COMPONENT)
  }

  /** Whether a new layer in the place of a style that others use is no style of the same kind. */
  function changesStyle(id: string): boolean {
    const was = before.field(id, 'sharedStyleType')
    if (typeof was !== 'string' || before.field(id, 'internalOnly') !== true) return false
    if (isMine(id) || !knows(id, 'sharedStyleType')) return false
    return after.field(id, 'sharedStyleType') !== was || after.field(id, 'internalOnly') !== true
  }

  /** A style is a layer of its own from the start, which is not drawn. */
  function styleFault(id: string, { isNew, fields }: EditedLayer): string | null {
    if (isNew && changesStyle(id)) return WRONG_PLACE
    const isTheirs = isNew || isMine(id)
    const isHidden = after.field(id, 'internalOnly') === true
    const wasHidden = before.field(id, 'internalOnly') === true
    if (fields.has('internalOnly') && !isTheirs && isHidden !== wasHidden) return WRONG_PLACE
    const [was, style] = [before.field(id, 'sharedStyleType'), after.field(id, 'sharedStyleType')]
    if (isHidden && (isNew || fields.size > 0)) {
      if (!held.mayHide({ type: after.field(id, 'type'), style })) return HIDDEN
    }
    if (!isNew) {
      if (style === was && isHidden === wasHidden) return null
      if (!fields.has('sharedStyleType') && !fields.has('internalOnly')) return null
    }
    if (!isTheirs && style !== was) return WRONG_PLACE
    return unless(typeof style !== 'string' || isHidden, WRONG_PLACE)
  }

  const isShown = (view: LayerView, id: string) =>
    view.has(id) && view.field(id, 'type') === PAGE && view.field(id, 'internalOnly') !== true
  const takenPages = () =>
    [...edited.keys()].filter((id) => held.pages.has(id) && !isShown(after, id))

  /** A document always has a page to show, unless people take the last ones away at once. */
  function pageFault(): string | null {
    if (takenPages().length === 0) return null
    for (const id of edited.keys()) if (isShown(after, id)) return null
    for (const id of held.pages) if (isShown(after, id)) return null
    for (const [id, moment] of held.pagesGone) {
      const byThem = held.past.pagesTakenBy.get(id) === person
      if (!byThem && !person.hasHeard(moment)) return null
    }
    return NO_PAGE
  }

  const pastOf = (id: string) => held.past.layer(id, () => isMine(id))
  function rememberUnaware(id: string) {
    const { unaware } = pastOf(id)
    unaware.delete(person)
    unaware.set(person, held.typeChanges())
    const [oldest] = unaware.keys()
    if (unaware.size > MOST_UNAWARE) unaware.delete(oldest)
  }

  /** Keeps what a layer was that an edit removes, makes anew, or has be or show something else. */
  function rememberLayer(id: string, { isGone, isNew, fields }: EditedLayer) {
    const now = before.field(id, 'type')
    if (typeof now !== 'string') return
    const change = fields.get('type')
    if (now === 'INSTANCE' && (isGone || isNew || change || fields.has('componentId'))) {
      held.past.addShown(id, before.field(id, 'componentId'))
    }
    if (!isGone && !isNew && !change) return
    const wasKnown = knows(id, 'type', change)
    if (!isGone && !isNew && wasKnown && valueOf(change) === now) return
    if (wasKnown) pastOf(id).types.add(now)
    else rememberUnaware(id)
  }

  /** The layers whose new type lost to one written at the same time: the guest may undo it still. */
  function* outrunTypes() {
    for (const write of writes) {
      const [part, id, field] = pathOf(write)
      if (part !== 'nodes' || id === undefined || field !== undefined) continue
      if (write.key !== 'type' || write.lasts() || !held.get(id)?.has('type')) continue
      if (!knows(id, 'type', write)) yield id
    }
  }

  return {
    isPage: (id: string) => after.field(id, 'type') === PAGE,
    isInstance: (id: string) => after.field(id, 'type') === 'INSTANCE',

    findFault(): string | null {
      for (const [id, layer] of edited) {
        if (layer.isGone && !layer.isNew) continue
        const type = layer.fields.get('type')
        const wrong =
          (layer.isNew ? newLayerFault(id) : type && 'value' in type && typeFault(id, type)) ||
          shownFault(id, layer) ||
          styleFault(id, layer)
        if (wrong) return wrong
      }
      const noPage = pageFault()
      if (noPage) return noPage
      const places = readPlaces(placing)
      if (makesLoop(placing, places)) return 'It puts a layer in itself'
      if (makesRing(placing)) return RING
      return unless(!makesCycle(placing, places), 'It puts a component in itself')
    },

    /** Keeps what guests may bring back, once the edit is one the document takes. */
    remember() {
      for (const [id, layer] of edited) rememberLayer(id, layer)
      for (const id of outrunTypes()) rememberUnaware(id)
      for (const id of takenPages()) held.past.pagesTakenBy.set(id, person)
      rememberLoops(placing)
      rememberCycles(placing)
    }
  }
}
