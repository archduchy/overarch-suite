import { describe, expect, test } from 'bun:test'

import { figArchiveOf } from '#fig-tests/helpers/fig-fixtures'
import {
  materializeDocument,
  materializeFigArchive,
  type DocumentAssemblyOptions
} from '#fig/document/materialize'

import { parseFigBuffer } from '@open-pencil/fig'
import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import type { SceneGraph } from '@open-pencil/scene-graph'
import {
  OPEN_PENCIL_PLUGIN_DATA,
  OPEN_PENCIL_PLUGIN_ID
} from '@open-pencil/scene-graph/plugin-data'
import { expectDefined } from '@open-pencil/test-support/assert'
import { guid } from '@open-pencil/test-support/fig/guid'
import { readFixtureArrayBuffer } from '@open-pencil/test-support/paths'

/** What a damaged file reports as it opens, as the app's reader has it reported. */
function reporting(reported: string[]): DocumentAssemblyOptions {
  return {
    onMissingComponent: ({ ownerId }) => reported.push(`component of ${ownerId}`),
    onCyclicComponent: ({ instanceId }) => reported.push(`loop at ${instanceId}`),
    onUnresolvedAssignment: ({ reason }) => reported.push(reason),
    onUnresolvedProperty: ({ reason }) => reported.push(reason),
    onUnsupportedResource: ({ name }) => reported.push(`resource ${name}`),
    onRepairedRecord: ({ sourceId, reason }) => reported.push(`${reason} ${sourceId}`),
    reportAmbiguousAssignments: true
  }
}

const at = (parent: number, position = '!') => ({ guid: guid(parent), position })
const size = { x: 10, y: 10 }

/** Two frames with layers on a page, and beside them a component and an instance of it. */
function records(): NodeChange[] {
  return [
    { guid: guid(0), type: 'DOCUMENT', name: 'Document' },
    { guid: guid(1), type: 'CANVAS', name: 'Page', parentIndex: at(0) },
    { guid: guid(2), type: 'FRAME', name: 'Frame', size, parentIndex: at(1, '!') },
    { guid: guid(3), type: 'RECTANGLE', name: 'Inside', size, parentIndex: at(2) },
    { guid: guid(4), type: 'SYMBOL', name: 'Card', size, parentIndex: at(1, '"') },
    { guid: guid(5), type: 'FRAME', name: 'Body', size, parentIndex: at(4, '!') },
    { guid: guid(6), type: 'RECTANGLE', name: 'Label', size, parentIndex: at(4, '"') },
    {
      guid: guid(7),
      type: 'INSTANCE',
      name: 'Copy',
      size,
      parentIndex: at(1, '#'),
      symbolData: { symbolID: guid(4) }
    }
  ]
}

const WHOLE = [
  'Page/Frame',
  'Page/Frame/Inside',
  'Page/Card',
  'Page/Card/Body',
  'Page/Card/Label',
  'Page/Copy',
  'Page/Copy/Body',
  'Page/Copy/Label'
]

/** Every layer by the names above it, in layer order. */
function layers(graph: SceneGraph): string[] {
  const below = (id: string, path: string): string[] =>
    graph
      .getChildren(id)
      .flatMap((node) => [`${path}/${node.name}`, ...below(node.id, `${path}/${node.name}`)])
  return graph.getPages().flatMap((page) => below(page.id, page.name))
}

interface Opened {
  graph: SceneGraph
  reported: string[]
}

/** Opens records as an archive, as files are, and as a document in memory; both read alike. */
async function openBoth(changes: NodeChange[]): Promise<Opened> {
  const bytes = await figArchiveOf(changes)
  const reported: string[] = []
  const { graph } = materializeFigArchive(bytes, reporting(reported))
  const inMemory = materializeDocument(changes, [], reporting([])).graph
  expect(layers(inMemory)).toEqual(layers(graph))
  return { graph, reported }
}

/** Opens the records after `edit` changed those of the layers named, and lists the layers. */
async function openEdited(edit: (record: (id: number) => NodeChange) => void): Promise<Opened> {
  const changes = records()
  edit((id) => expectDefined(changes.find((change) => change.guid?.localID === id)))
  return openBoth(changes)
}

const typeNamed = (graph: SceneGraph, name: string) =>
  [...graph.getAllNodes()].find((node) => node.name === name)?.type

describe('a layer saved with a type that has no place among layers', () => {
  for (const type of ['DOCUMENT', 'CANVAS', 'VARIABLE', 'VARIABLE_SET', 'KEYFRAME'] as const) {
    test(`${type}, holding layers`, async () => {
      const { graph, reported } = await openEdited((record) => (record(2).type = type))
      expect(layers(graph)).toEqual(WHOLE)
      expect(typeNamed(graph, 'Frame')).toBe('FRAME')
      expect(graph.getPages()).toHaveLength(1)
      expect(graph.variables.size + graph.variableCollections.size).toBe(0)
      expect(reported).toEqual([])
    })

    test(`${type}, inside a component`, async () => {
      const { graph } = await openEdited((record) => (record(5).type = type))
      expect(layers(graph)).toEqual(WHOLE)
    })

    test(`${type}, in place of a component with an instance`, async () => {
      const { graph } = await openEdited((record) => (record(4).type = type))
      expect(layers(graph)).toEqual(WHOLE)
    })
  }

  test('a page saved as a frame is still a page', async () => {
    const { graph } = await openEdited((record) => (record(1).type = 'FRAME'))
    expect(layers(graph)).toEqual(WHOLE)
  })
})

describe('an instance whose component is no component', () => {
  for (const type of ['FRAME', 'RECTANGLE', 'SECTION', 'INSTANCE'] as const) {
    test(`a component saved as ${type}`, async () => {
      const { graph, reported } = await openEdited((record) => (record(4).type = type))
      expect(layers(graph)).toEqual(WHOLE)
      expect(typeNamed(graph, 'Card')).toBe('COMPONENT')
      expect(reported).toEqual(type === 'INSTANCE' ? ['instance-with-layers 1:4'] : [])
    })
  }

  test('a frame shows its layers, and an instance inside that frame does not make it one', async () => {
    const beside = await openEdited((record) => (record(7).symbolData = { symbolID: guid(2) }))
    expect(layers(beside.graph)).toEqual([...WHOLE.slice(0, 6), 'Page/Copy/Inside'])

    const inside = await openEdited((record) => {
      record(7).symbolData = { symbolID: guid(2) }
      record(7).parentIndex = at(2, '"')
    })
    expect(layers(inside.graph)).toContain('Page/Frame/Copy')
    expect(typeNamed(inside.graph, 'Frame')).toBe('FRAME')
    expect(inside.reported).toEqual(['component of 1:7'])
  })

  const others = {
    'the document': 0,
    'a page': 1,
    'a layer without layers': 3,
    itself: 7,
    nothing: 99
  }
  for (const [name, id] of Object.entries(others)) {
    test(`an instance of ${name} opens without layers`, async () => {
      const { graph } = await openEdited(
        (record) => (record(7).symbolData = { symbolID: guid(id) })
      )
      expect(layers(graph)).toEqual(WHOLE.slice(0, 6))
    })
  }

  test('component fields left on other layers mean nothing', async () => {
    for (const id of [2, 3, 4, 5]) {
      const { graph, reported } = await openEdited((record) => {
        record(id).symbolData = { symbolID: guid(0) }
      })
      expect(layers(graph)).toEqual(WHOLE)
      expect(reported).toEqual([])
    }
  })

  test('the mark of a component set means nothing on a page, component or instance', async () => {
    for (const id of [1, 4, 7]) {
      const { graph, reported } = await openEdited((record) => {
        const { key } = OPEN_PENCIL_PLUGIN_DATA.nodeType
        record(id).pluginData = [{ pluginID: OPEN_PENCIL_PLUGIN_ID, key, value: 'COMPONENT_SET' }]
      })
      expect(layers(graph)).toEqual(WHOLE)
      expect(reported).toEqual([])
    }
  })

  test('a swap on a layer that is no instance is ignored', async () => {
    const { graph } = await openEdited((record) => {
      record(7).symbolData = {
        symbolID: guid(4),
        symbolOverrides: [{ guidPath: { guids: [guid(5)] }, overriddenSymbolID: guid(4) }]
      } as NodeChange['symbolData']
    })
    expect(layers(graph)).toEqual(WHOLE)
  })
})

describe('records that name each other wrongly', () => {
  test('a collection without modes and a variable without values cost only themselves', async () => {
    const kept: NodeChange[] = [
      { guid: guid(40), type: 'VARIABLE_SET', name: 'No modes', parentIndex: at(1, '$') },
      {
        guid: guid(41),
        type: 'VARIABLE_SET',
        name: 'Tokens',
        parentIndex: at(1, '%'),
        variableSetModes: [{ id: guid(50), name: 'Mode' }]
      },
      {
        guid: guid(42),
        type: 'VARIABLE',
        name: 'No value',
        parentIndex: at(1, '&'),
        variableSetID: { guid: guid(41) },
        variableResolvedType: 'FLOAT'
      }
    ]
    const { graph, reported } = await openBoth([...records(), ...kept])
    expect(layers(graph)).toEqual(WHOLE)
    expect([...graph.variableCollections.values()].map(({ name }) => name)).toEqual(['Tokens'])
    expect(reported).toEqual(['resource No modes', 'resource No value'])
  })

  const definition = (id: number, parentPropDefId?: ReturnType<typeof guid>) =>
    ({
      id: guid(id),
      name: 'Shown',
      type: 'BOOL',
      initialValue: { boolValue: true },
      ...(parentPropDefId && { parentPropDefId })
    }) as const

  test('a property copied from one that is gone keeps its own values', async () => {
    const { graph } = await openEdited((record) => {
      record(4).componentPropDefs = [definition(20, guid(7, 7))]
    })
    expect(layers(graph)).toEqual(WHOLE)
    const card = [...graph.getAllNodes()].find((node) => node.name === 'Card')
    expect(card?.componentPropertyDefinitions.map(({ name }) => name)).toEqual(['Shown'])
  })

  test('a layer marked as slot content stays on its page', async () => {
    const { graph } = await openEdited((record) => (record(2).isSlotContent = true))
    expect(layers(graph)).toEqual(WHOLE)
  })

  test('an ID two records share keeps the layer, before a style and after it', async () => {
    for (const first of [true, false]) {
      const changes = records()
      const style: NodeChange = {
        guid: guid(2),
        type: 'FRAME',
        name: 'Style',
        styleType: 'FILL',
        size,
        parentIndex: at(1, '$')
      }
      const { graph } = await openBoth(first ? [style, ...changes] : [...changes, style])
      expect(layers(graph)).toEqual(WHOLE)
    }
  })

  test('an override never makes its layer another record', async () => {
    const identities = [
      ...['DOCUMENT', 'CANVAS', 'SYMBOL', 'VARIABLE', 'VARIABLE_SET'].map((type) => ({ type })),
      { guid: guid(3) },
      { parentIndex: at(1) },
      { phase: 'REMOVED' }
    ]
    for (const identity of identities) {
      const { graph } = await openEdited((record) => {
        record(7).symbolData = {
          symbolID: guid(4),
          symbolOverrides: [{ guidPath: { guids: [guid(6)] }, ...identity, visible: false }]
        } as NodeChange['symbolData']
      })
      expect(layers(graph)).toEqual(WHOLE)
      const copy = [...graph.getAllNodes()].find((node) => node.name === 'Copy')
      const label = graph.getChildren(copy?.id ?? '').find((node) => node.name === 'Label')
      expect([label?.type, label?.visible]).toEqual(['RECTANGLE', false])
    }
  })

  test('an address two layers answer to is left out and reported', async () => {
    const { graph, reported } = await openEdited((record) => {
      record(5).overrideKey = guid(30)
      record(6).overrideKey = guid(30)
      record(7).symbolData = {
        symbolID: guid(4),
        symbolOverrides: [{ guidPath: { guids: [guid(30)] }, overriddenSymbolID: guid(4) }]
      } as NodeChange['symbolData']
    })
    expect(layers(graph)).toEqual(WHOLE)
    expect(reported).toEqual(['ambiguous-target'])
  })
})

describe('a layer turned into an instance', () => {
  const targets = { nothing: 99, 'the document': 0, 'a page': 1, 'a layer': 3, 'a component': 4 }
  for (const [name, id] of Object.entries(targets)) {
    test(`of ${name} shows the layers the file holds for it`, async () => {
      const { graph, reported } = await openEdited((record) => {
        record(2).type = 'INSTANCE'
        record(2).symbolData = { symbolID: guid(id) }
      })
      expect(layers(graph)).toEqual(WHOLE)
      expect(typeNamed(graph, 'Frame')).toBe('FRAME')
      expect(reported).toEqual(['instance-with-layers 1:2'])
    })
  }

  test('that holds a component opens with it, and with its instances', async () => {
    const { graph } = await openEdited((record) => {
      record(2).type = 'INSTANCE'
      record(2).symbolData = { symbolID: guid(99) }
      record(4).parentIndex = at(2, '"')
    })
    expect(layers(graph).toSorted()).toEqual(
      WHOLE.map((path) => path.replace('Page/Card', 'Page/Frame/Card')).toSorted()
    )
  })

  test('once a component, still is one for the instances that change its layers', async () => {
    const other: NodeChange[] = [
      { guid: guid(8), type: 'SYMBOL', name: 'Other', size, parentIndex: at(1, '$') },
      { guid: guid(9), type: 'RECTANGLE', name: 'Else', size, parentIndex: at(8) }
    ]
    const changes = [...records(), ...other]
    const card = expectDefined(changes.find((change) => change.name === 'Card'))
    card.type = 'INSTANCE'
    card.symbolData = { symbolID: guid(8) }
    const copy = expectDefined(changes.find((change) => change.name === 'Copy'))
    copy.symbolData = {
      symbolID: guid(4),
      symbolOverrides: [{ guidPath: { guids: [guid(6)] }, visible: false }]
    } as NodeChange['symbolData']
    const { graph } = await openBoth(changes)
    expect(layers(graph)).toEqual([...WHOLE, 'Page/Other', 'Page/Other/Else'])
    const node = [...graph.getAllNodes()].find((layer) => layer.name === 'Copy')
    expect(graph.getChildren(node?.id ?? '').map((layer) => layer.visible)).toEqual([true, false])
  })
})

describe('a Figma file', () => {
  const figma = () => parseFigBuffer(readFixtureArrayBuffer('slots.fig')).nodeChanges
  const figmaLayers = async () => layers((await openBoth(figma())).graph)
  const recordNamed = (changes: NodeChange[], name: string) =>
    expectDefined(changes.find((change) => change.name === name))

  test('opens with a layer in slot content saved as a component, which the slot shows', async () => {
    const whole = await figmaLayers()
    expect(whole).toContain('Slots fixture/A filled/Content/Added text')
    const changes = figma()
    recordNamed(changes, 'Added text').type = 'SYMBOL'
    expect(layers((await openBoth(changes)).graph)).toEqual(whole)
  })

  test('opens with a component set saved as an instance, with its components', async () => {
    const changes = figma()
    const set = changes.find((change) => change.isStateGroup)
    const symbolID = recordNamed(changes, 'Card empty slot').guid
    Object.assign(expectDefined(set), { type: 'INSTANCE', symbolData: { symbolID } })
    expect(layers((await openBoth(changes)).graph)).toEqual(await figmaLayers())
  })

  test('opens with a component saved as an instance of another, though instances change it', async () => {
    const changes = figma()
    const other = recordNamed(changes, 'Card empty slot').guid
    Object.assign(recordNamed(changes, 'Size=Small'), {
      type: 'INSTANCE',
      symbolData: {
        symbolID: other,
        symbolOverrides: [{ guidPath: { guids: [other] }, name: 'A' }]
      }
    })
    expect(layers((await openBoth(changes)).graph)).toEqual(await figmaLayers())
  })
})

describe('a document record that is hard to tell', () => {
  test.each([
    ['saved as a frame', (record: NodeChange) => (record.type = 'FRAME')],
    ['saved without a type', (record: NodeChange) => (record.type = undefined)],
    ['put inside its page', (record: NodeChange) => (record.parentIndex = at(1))]
  ])('%s still holds the pages', async (_, edit) => {
    const figma = { sessionID: 0, localID: 0 }
    const changes = records()
    const [document, page] = changes
    document.guid = figma
    page.parentIndex = { guid: figma, position: '!' }
    edit(document)
    const { graph } = await openBoth(changes)
    expect(layers(graph)).toEqual(WHOLE)
  })

  test('another record saved as one before it hides no page', async () => {
    const stray: NodeChange = { guid: guid(30), type: 'DOCUMENT', name: 'Stray' }
    const inside: NodeChange = { guid: guid(31), type: 'FRAME', size, parentIndex: at(30) }
    const { graph, reported } = await openBoth([stray, inside, ...records()])
    expect(layers(graph)).toEqual(WHOLE)
    expect(reported).toEqual([])
  })

  test('pages open without one', async () => {
    const { graph } = await openBoth(records().slice(1))
    expect(layers(graph)).toEqual(WHOLE)
  })

  test.each([
    ['itself', 1],
    ['nothing', 99]
  ])('a page in %s is in the document, and is reported', async (_, parent) => {
    const { graph, reported } = await openEdited((record) => (record(1).parentIndex = at(parent)))
    expect(layers(graph)).toEqual(WHOLE)
    expect(reported).toEqual(['page-outside-document 1:1'])
  })

  test.each([
    ['a layer the file lacks', at(99)],
    ['nothing', undefined]
  ])('a component in %s opens on the page', async (_, parentIndex) => {
    const { graph, reported } = await openEdited((record) => (record(4).parentIndex = parentIndex))
    expect(layers(graph).toSorted()).toEqual(WHOLE.toSorted())
    expect(reported).toEqual(['component-outside-page 1:4'])
  })
})
