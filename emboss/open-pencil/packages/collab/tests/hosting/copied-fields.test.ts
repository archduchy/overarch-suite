import { describe, expect, test } from 'bun:test'

import { mapOf } from '#collab-tests/hosting/edits'
import { documentOf, editorOf, setField } from '#collab-tests/hosting/layers'
import { matters, overrideMatters, readFacts } from '#collab/hosting/gate/shown/facts'

import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { syncInstances } from '@open-pencil/scene-graph/instances'

/** Text that is found again wherever a field was copied to. */
const MARK = 'mark '.repeat(200)
/** What a field can be given to hold it, of which one at least goes through every copy. */
const SHAPES: readonly (() => unknown)[] = [
  () => MARK,
  () => [MARK],
  () => ({ text: MARK }),
  () => [{ text: MARK }],
  () => ({ text: [{ text: MARK }] })
]
/** What says which layer it is, and where. */
const PLACE = new Set(['id', 'type', 'parentId', 'childIds'])

const isMarked = (value: unknown): boolean => {
  if (value === MARK) return true
  if (typeof value !== 'object' || value === null) return false
  const items = value instanceof Map ? Array.from(value.values()) : Object.values(value)
  return items.some(isMarked)
}
const marked = (node: SceneNode) =>
  Object.keys(node).filter((field) => isMarked(Reflect.get(node, field)))

function board() {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const component = graph.createNode('COMPONENT', page, { name: 'Component' })
  const layer = graph.createNode('TEXT', component.id, { name: 'Layer', text: 'Text' })
  return { graph, page, component, layer }
}
type Board = ReturnType<typeof board>

/** Ways an instance gets what its component has. */
const WAYS: Record<string, (board: Board, change: () => void) => string | undefined> = {
  'an instance is made'({ graph, page, component }, change) {
    change()
    return graph.createInstance(component.id, page)?.id
  },
  'the component changes'({ graph, page, component }, change) {
    const instance = graph.createInstance(component.id, page)
    change()
    syncInstances(graph, component.id)
    return instance?.id
  }
}

/** The fields in which an instance and the layer in it hold what one field was given. */
function copiedTo(way: string, field: string, on: 'component' | 'layer') {
  const found = new Set<string>()
  for (const shape of SHAPES) {
    const made = board()
    let instance: string | undefined
    try {
      instance = WAYS[way](made, () => Reflect.set(made[on], field, shape()))
    } catch {
      // The field holds nothing of this shape.
      continue
    }
    const root = instance === undefined ? undefined : made.graph.getNode(instance)
    if (!root) continue
    const copy = on === 'component' ? root : made.graph.getChildren(root.id)[0]
    for (const name of marked(copy)) found.add(name)
  }
  return Array.from(found)
}

/** Whether the host takes a value that takes any room in a field, or in what an instance changes. */
function canBeHeavy(field: string): boolean {
  const ydoc = documentOf({
    main: ['COMPONENT', 'page'],
    layer: ['TEXT', 'main', { text: 'Text' }],
    instance: ['INSTANCE', 'page', { componentId: 'main' }]
  })
  return SHAPES.some((shape) => {
    const value = shape()
    const own = editorOf(ydoc).send((doc) => setField(doc, 'layer', field, value))
    const changed = editorOf(ydoc).send((doc) =>
      setField(
        doc,
        'instance',
        'instanceOverrides',
        mapOf({ [`layer\u001f${field}`]: { defined: true, value } })
      )
    )
    return own === null || changed === null
  })
}

const FIELDS = Object.keys(board().layer).filter((field) => !PLACE.has(field))
const factsOf = (type: string, field: string, value: unknown) =>
  readFacts(
    'layer',
    {
      get: (name) => ({ type, [field]: value })[name],
      fields: () => ['type', field],
      overrides: () => [],
      isHosts: () => false,
      parents: new Map()
    },
    { sizeOfOutline: () => undefined, typed: 0, weightOfVariable: () => 0 }
  )

/** Fields whose changes are never looked at, though copies have them. */
const isLeftOut = (field: string) => !matters(field) && canBeHeavy(field)
/** Fields that hold numbers and switches only, which take nothing wherever they are. */
const isSmall = (field: string) => !matters(field) && !canBeHeavy(field)

describe.each(Object.keys(WAYS))('when %s', (way) => {
  test('every field the layers in it copy counts, also once it changes', () => {
    const copied = FIELDS.filter((field) => copiedTo(way, field, 'layer').length > 0)
    expect(copied).toContain('name')
    expect(copied.length).toBeGreaterThan(way === 'an instance is made' ? 100 : 60)
    expect(copied.filter(isLeftOut)).toEqual([])
    const heavy = copied.filter((field) => !isSmall(field))
    expect(heavy.filter((field) => factsOf('TEXT', field, MARK).weight === 0)).toEqual([])
    expect(heavy.filter((field) => !overrideMatters(`layer\u001f${field}`))).toEqual([])
  })

  test('every field it copies itself counts for it', () => {
    const copied = FIELDS.filter((field) => copiedTo(way, field, 'component').length > 0)
    expect(copied).toContain('fills')
    expect(copied.filter(isLeftOut)).toEqual([])
    const missed = copied.filter(
      (field) => !isSmall(field) && factsOf('COMPONENT', field, MARK).root === 0
    )
    // Its name an instance takes only where the host makes one, which is the host's own edit.
    expect(missed).toEqual(way === 'an instance is made' ? ['name'] : [])
  })
})
