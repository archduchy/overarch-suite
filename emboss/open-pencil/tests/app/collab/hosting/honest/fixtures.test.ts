/**
 * Races on opened files, component properties, slots and variants: nobody is refused or reloaded,
 * everyone holds the same layers, and the host saves a `.fig` with them.
 */
import { afterEach, beforeAll, describe, expect, test } from 'bun:test'

import { parseFigFile, populateAllFigPages } from '@open-pencil/core/io/formats/fig'
import type { SceneNode } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import type { EditorStore } from '@/app/editor/session'

import {
  leaveAll,
  race,
  reopened,
  board,
  kit,
  inside,
  selected,
  type Step,
  does,
  touch,
  rm,
  det,
  mk,
  type,
  type Table,
  races
} from '#tests/helpers/collab/honest/apart'

afterEach(leaveAll)

const FILES = ['slots', 'variable-override-precedence'] as const

async function parsed(name: string) {
  const bytes = await Bun.file(`${import.meta.dir}/../../../../fixtures/${name}.fig`).arrayBuffer()
  const graph = await parseFigFile(bytes)
  populateAllFigPages(graph)
  return graph
}

// Each file is parsed ahead, once per race: a race changes its graph, and a copy would lose what
// saving an opened file relies on.
const ready = new Map<string, Awaited<ReturnType<typeof parsed>>[]>()
beforeAll(async () => {
  for (const name of FILES)
    ready.set(name, await Promise.all(Array.from({ length: 10 }, () => parsed(name))))
})

/** Opens a saved file in the host's editor, so that its layers carry what the file kept. */
async function opened(name: string, store: EditorStore) {
  store.replaceGraph(ready.get(name)?.pop() ?? (await parsed(name)))
  const all = [...store.graph.getAllNodes()]
  const within = (node: SceneNode, types: string[]) =>
    node.parentId !== null && store.graph.closest(node.parentId, (n) => types.includes(n.type))
  const texted = (node: SceneNode): boolean =>
    store.graph.getChildren(node.id).some((child) => child.type === 'TEXT' || texted(child))
  const instance = expectDefined(
    all.find((node) => {
      if (node.type !== 'INSTANCE' || !node.componentId) return false
      if (within(node, ['COMPONENT', 'INSTANCE', 'COMPONENT_SET'])) return false
      const main = store.graph.getNode(node.componentId)
      return main?.type === 'COMPONENT' && texted(main)
    }),
    'instance'
  )
  const component = expectDefined(store.graph.getNode(instance.componentId ?? ''), 'component')
  const layer = expectDefined(
    store.graph.getChildren(component.id).find((node) => node.type === 'TEXT' || texted(node)),
    'layer'
  )
  const another = expectDefined(
    all.find((node) => node.type === 'COMPONENT' && node.id !== component.id && texted(node)),
    'another component'
  )
  store.state.currentPageId = expectDefined(store.graph.pageOf(instance.id), 'page')
  return { component: component.id, layer: layer.id, instance: instance.id, another: another.id }
}
type Opened = Awaited<ReturnType<typeof opened>>
const swap =
  (id: string, to: string): Step =>
  (store) =>
    store.swapInstances([id], to)
// Names read: what the host does / what the guest does.
const onFile: Table<Opened> = {
  'instance / layer delete': (o) => [[mk(o.component)], [rm(o.layer)]],
  'layer delete / instance': (o) => [[rm(o.layer)], [mk(o.component)]],
  'delete / instance': (o) => [[rm(o.component)], [mk(o.component)]],
  'instance / delete': (o) => [[mk(o.component)], [rm(o.component)]],
  'swap / detach': (o) => [[swap(o.instance, o.another)], [det(o.instance)]],
  'detach / swap': (o) => [[det(o.instance)], [swap(o.instance, o.another)]]
}

// Which of two changes made at once stays depends on the client IDs, so these run both ways.
const contested: Table<Opened> = {
  'swap / detach': onFile['swap / detach'],
  'detach / swap': onFile['detach / swap']
}
const involvedOf = (o: Opened) => [o.component, o.layer, o.instance, o.another]

describe.each(FILES)('races on %s.fig', (file) => {
  const fill = (store: EditorStore) => opened(file, store)
  races(onFile, fill, involvedOf, { short: true })
  races(contested, fill, involvedOf, { short: true, hostWins: true })
})

/** The kit with a text, a boolean, a swap and a slot property on the card, made by commands. */
function properties(store: EditorStore) {
  const k = kit(store)
  const need = (value: string | null | undefined, what: string) => expectDefined(value, what)
  const label = need(store.exposeComponentProperty(k.card.title, 'TEXT', 'Label'), 'text')
  const shown = need(store.exposeComponentProperty(k.card.body, 'VISIBLE', 'Body'), 'boolean')
  const glyph = need(store.exposeComponentProperty(k.nested, 'INSTANCE_SWAP', 'Glyph'), 'swap')
  const well = need(store.convertToSlot(k.slot), 'slot')
  store.updateSlot(k.card.id, well, { preferredValues: [k.icon.id, k.star.id] })
  const slotIn = (instanceId: string) => need(inside(store, instanceId, 'Well'), 'slot frame')
  return { ...k, label, shown, glyph, well, slotIn }
}
type Props = ReturnType<typeof properties>
const pick =
  (instance: string, property: string, value: string): Step =>
  (store) => {
    if (store.graph.getNode(instance)) {
      store.setInstanceComponentProperty(instance, property, value)
    }
  }
const fill =
  (frame: string, component: string): Step =>
  (store) =>
    store.addInstanceToSlot(frame, component)
const onProperties: Table<Props> = {
  'values / property delete': (p) => [
    [(s) => s.deleteComponentProperty(p.card.id, p.label)],
    [
      pick(p.inst, p.label, 'Chosen'),
      pick(p.inst, p.shown, 'false'),
      pick(p.inst, p.glyph, p.star.id)
    ]
  ],
  'defaults and names / values': (p) => [
    [
      (s) => s.setComponentPropertyDefault(p.card.id, p.label, 'Default'),
      (s) => s.renameComponentProperty(p.card.id, p.shown, 'Shows body'),
      (s) => s.setComponentPropertyDefault(p.card.id, p.glyph, p.star.id)
    ],
    [pick(p.inst, p.label, 'Chosen'), pick(p.second, p.shown, 'false')]
  ],
  'delete / swap property': (p) => [[rm(p.star.id)], [pick(p.inst, p.glyph, p.star.id)]],
  'delete / fill': (p) => [[rm(p.star.id)], [fill(p.slotIn(p.inst), p.star.id)]],
  'fill / fill': (p) => [[fill(p.slotIn(p.inst), p.icon.id)], [fill(p.slotIn(p.inst), p.star.id)]],
  'detach / clear and refill': (p) => [
    [det(p.inst)],
    [
      fill(p.slotIn(p.inst), p.icon.id),
      (s) => s.clearSlot(p.slotIn(p.inst)),
      fill(p.slotIn(p.inst), p.star.id)
    ]
  ],
  'outer used / nested deleted': (p) => [
    [mk(p.card.id), pick(p.inst, p.label, 'Host label')],
    [rm(p.icon.id)]
  ],
  'detach / nested edits': (p) => [
    [det(p.inst)],
    [...touch([p.icon.body], 80), type(p.icon.title, 'Deep'), rm(p.icon.body)]
  ]
}

describe('component properties and slots', () => {
  test('a guest makes them itself and the host opens them from its file', async () => {
    const b = await board(kit)
    const { card, nested, slot, inst, icon } = b.made
    let well = ''
    does(b.guest, [
      (s) => s.exposeComponentProperty(card.title, 'TEXT', 'Label'),
      (s) => s.exposeComponentProperty(card.body, 'VISIBLE', 'Body'),
      (s) => s.exposeComponentProperty(nested, 'INSTANCE_SWAP', 'Glyph'),
      (s) => (well = expectDefined(s.convertToSlot(slot), 'slot')),
      (s) => s.updateSlot(card.id, well, { preferredValues: [icon.id] }),
      (s) => s.setInstanceExposed(nested, true),
      (s) => s.addInstanceToSlot(expectDefined(inside(s, inst, 'Well'), 'well'), icon.id)
    ])
    await b.sound()
  })
  races(onProperties, properties, (p) => [p.card.id, p.card.body, p.inst, p.second, p.icon.id])
})

// A fill made while the slot is removed goes with the slot, as it does for one person.
test('a slot removed while a guest fills it leaves an empty instance', async () => {
  const b = await board(properties)
  const p = b.made
  const scripts = [
    [(s: EditorStore) => s.removeSlot(p.card.id, p.well)],
    [fill(p.slotIn(p.inst), p.icon.id)]
  ]
  const keeps = async () => {
    await b.sound()
    const file = await reopened(b.host.graph)
    const saved = [...file.getAllNodes()].find((node) => node.name === 'Inst')
    const well = file.getChildren(saved?.id ?? '').find((node) => node.name === 'Well')
    expect(well).toBeDefined()
    expect(saved?.type).toBe('INSTANCE')
    expect(file.getChildren(well?.id ?? '')).toEqual([])
  }
  await race(b, scripts, [p.card.id, p.card.body, p.inst, p.second, p.icon.id], {
    back: keeps
  })
})

/** Card and Other as variants of one set, made by the command, with an instance of the first. */
function variants(store: EditorStore) {
  const k = kit(store)
  // Slash names give the set a variant property with these two values.
  store.updateNodeWithUndo(k.card.id, { name: 'Chip/One' })
  store.updateNodeWithUndo(k.other.id, { name: 'Chip/Two' })
  store.select([k.card.id, k.other.id])
  store.createComponentSetFromComponents()
  const set = expectDefined(selected(store)[0], 'set')
  const [property] = store.getComponentSetPropertyDefs(set)
  const [first, last] = expectDefined(property.variantOptions, 'options')
  return { ...k, set, property: property.name, first, last }
}
type Variants = ReturnType<typeof variants>
const to =
  (instance: string, property: string, value: string): Step =>
  (store) => {
    if (store.graph.getNode(instance)) store.switchInstanceVariant(instance, property, value)
  }
const onVariants: Table<Variants> = {
  'removal / switch': (v) => [
    [(s) => s.removeVariant(v.other.id)],
    [to(v.inst, v.property, v.last)]
  ],
  'removal / duplicate': (v) => [
    [(s) => s.removeVariant(v.other.id)],
    [(s) => s.duplicateVariant(v.card.id)]
  ],
  'detach / switch': (v) => [[det(v.inst)], [to(v.inst, v.property, v.last)]],
  'set delete / instance': (v) => [[rm(v.set)], [mk(v.card.id)]]
}

describe('variants', () => {
  races(onVariants, variants, (v) => [v.set, v.card.id, v.card.body, v.inst])
})
