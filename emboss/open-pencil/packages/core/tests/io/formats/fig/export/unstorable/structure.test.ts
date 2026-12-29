import { describe, expect, setDefaultTimeout, test } from 'bun:test'

import { layerNamed, pageNamed } from '#core-tests/helpers/fig/patch'
import { saveTwice, WAYS } from '#core-tests/helpers/fig/resave'

import { populateAllFigPages } from '@open-pencil/core/io/formats/fig'
import type { SceneGraph, SceneNode, SourceMetadata } from '@open-pencil/scene-graph'

setDefaultTimeout(60_000)

/** Values no layer has, as an edit of someone else's may leave them. */
const wrong = (value: unknown) => value as never

interface Shown {
  name: string
  type: string
  children: Shown[]
}

const shown = (graph: SceneGraph, node: SceneNode): Shown => ({
  name: node.name,
  type: node.type,
  children: graph.getChildren(node.id).map((child) => shown(graph, child))
})

const pageShows = (graph: SceneGraph, page: string) => shown(graph, pageNamed(graph, page)).children

const layer = (name: string, type: string, ...children: Shown[]): Shown => ({
  name,
  type,
  children
})

const BODY = layer('Body', 'RECTANGLE')
const INSTANCE = layer('Card', 'INSTANCE', BODY)
const DETACHED = layer('Card', 'FRAME', BODY)
const FRAME = layer('Frame', 'FRAME', ...['A', 'B', 'C'].map((name) => layer(name, 'RECTANGLE')))
const DOT = layer('Dot', 'ELLIPSE')

/** Takes a layer out as an edit that arrives does, which leaves the copies of it where they are. */
function removeAlone(graph: SceneGraph, node: SceneNode) {
  graph.nodes.delete(node.id)
  const parent = node.parentId ? graph.getNode(node.parentId) : undefined
  if (parent) parent.childIds = parent.childIds.filter((id) => id !== node.id)
}

/** Moves a layer as an edit that arrives does, which nothing checks for a loop of components. */
function moveAlone(graph: SceneGraph, node: SceneNode, parent: SceneNode) {
  removeAlone(graph, node)
  graph.nodes.set(node.id, node)
  node.parentId = parent.id
  parent.childIds = [...parent.childIds, node.id]
}

const keepRaw = (graph: SceneGraph, node: SceneNode, fields: Record<string, unknown>) => {
  const { source } = node
  graph.updateNode(node.id, {
    x: node.x + 1,
    source: {
      ...source,
      format: 'fig',
      fig: { ...source.fig, rawNodeFields: { ...source.fig.rawNodeFields, ...fields } }
    } satisfies SourceMetadata
  })
}

describe.each(WAYS)('a %s save of a document no edit alone could leave so', (way) => {
  /** Edits the whole document and expects what each page then shows, in every save after it. */
  const expectSaved = (
    edit: (graph: SceneGraph) => void,
    pages: { first?: Shown[]; library?: Shown[]; used?: Shown[] }
  ) =>
    saveTwice(
      way,
      (graph) => {
        populateAllFigPages(graph)
        // A change to write, whatever the edit leaves the document's own bookkeeping with.
        graph.updateNode(layerNamed(graph, 'Branded').id, { x: 5 })
        edit(graph)
      },
      (graph) => {
        const first = shown(graph, graph.getPages()[0]).children
        expect(first).toEqual(pages.first ?? [FRAME, DOT])
        expect(pageShows(graph, 'Library')).toEqual(
          pages.library ?? [layer('Card', 'COMPONENT', BODY)]
        )
        expect(pageShows(graph, 'Used')).toEqual(pages.used ?? [INSTANCE, INSTANCE])
        expect(layerNamed(graph, 'Branded').x).toBe(5)
      }
    )

  const instancesOf = (graph: SceneGraph) => graph.getChildren(pageNamed(graph, 'Used').id)
  const card = (graph: SceneGraph) => graph.getChildren(pageNamed(graph, 'Library').id)[0]

  test('keeps an instance that shows a layer its component no longer has', async () => {
    const title = layer('Title', 'RECTANGLE')
    await expectSaved(
      (graph) => {
        graph.createNode('RECTANGLE', card(graph).id, { name: 'Title', width: 10, height: 10 })
        const body = graph.getChildren(card(graph).id).find(({ name }) => name === 'Body')
        if (body) removeAlone(graph, body)
      },
      {
        library: [layer('Card', 'COMPONENT', title)],
        used: [layer('Card', 'INSTANCE', title), layer('Card', 'INSTANCE', title)]
      }
    )
  })

  test('keeps what is in a layer whose copied one is gone', async () => {
    const inner = layer('Inner', 'RECTANGLE')
    await expectSaved(
      (graph) => {
        const box = graph.createNode('FRAME', card(graph).id, { name: 'Box', width: 9, height: 9 })
        graph.createNode('RECTANGLE', box.id, { name: 'Inner', width: 5, height: 5 })
        // The copies of Inner still name a layer of the component, which another edit moved.
        const moved = graph.getChildren(box.id)[0]
        moveAlone(graph, moved, card(graph))
        removeAlone(graph, box)
      },
      {
        library: [layer('Card', 'COMPONENT', BODY, inner)],
        used: [layer('Card', 'INSTANCE', BODY, inner), layer('Card', 'INSTANCE', BODY, inner)]
      }
    )
  })

  test('writes the instances of a component that is gone as frames of what they show', async () => {
    await expectSaved(
      (graph) => {
        const component = card(graph)
        for (const child of graph.getChildren(component.id)) removeAlone(graph, child)
        removeAlone(graph, component)
      },
      { library: [], used: [DETACHED, DETACHED] }
    )
  })

  test.each(['DOCUMENT', 'VARIABLE_SET', 'VARIABLE', 'CANVAS', 'NOT_A_TYPE', 'toString', 5, null])(
    'writes layers of the type %p as plain ones',
    async (type) => {
      await expectSaved(
        (graph) => {
          layerNamed(graph, 'Frame').type = wrong(type)
          layerNamed(graph, 'Dot').type = wrong(type)
        },
        { first: [FRAME, layer('Dot', 'RECTANGLE')] }
      )
    }
  )

  test.each(['FRAME', 'VARIABLE_SET', 'INSTANCE'])(
    'keeps the instances of a component that became a %s',
    async (type) => {
      await expectSaved(
        (graph) => {
          card(graph).type = wrong(type)
        },
        { library: [DETACHED], used: [DETACHED, DETACHED] }
      )
    }
  )

  test.each(['FRAME', 'VARIABLE_SET', 'GROUP', 'SECTION'])(
    'keeps the layers of an instance that became a %s',
    async (type) => {
      const kept = layer('Card', type === 'VARIABLE_SET' ? 'FRAME' : type, BODY)
      await expectSaved(
        (graph) => {
          const [instance] = instancesOf(graph)
          graph.updateNode(instance.id, { type: wrong(type) })
        },
        { used: [kept, INSTANCE] }
      )
    }
  )

  test('keeps layers that hold each other, on the first page', async () => {
    const other = layer('Other', 'FRAME')
    const inFrame = { ...FRAME, children: [...FRAME.children, other] }
    await expectSaved(
      (graph) => {
        const frame = layerNamed(graph, 'Frame')
        const made = graph.createNode('FRAME', graph.getPages()[0].id, { name: 'Other' })
        moveAlone(graph, made, frame)
        moveAlone(graph, frame, made)
      },
      { first: [DOT, inFrame] }
    )
  })

  test('keeps a layer that holds itself, and one whose holder is gone', async () => {
    await expectSaved((graph) => {
      const frame = layerNamed(graph, 'Frame')
      moveAlone(graph, frame, frame)
      const dot = layerNamed(graph, 'Dot')
      moveAlone(graph, dot, graph.createNode('FRAME', graph.getPages()[0].id, { name: 'Gone' }))
      removeAlone(graph, layerNamed(graph, 'Gone'))
    }, {})
  })

  test.each([true, { x: 1 }])('writes a document whose own fields are %p', async (data) => {
    await expectSaved((graph) => {
      const values = { pluginData: data, type: data, name: data }
      Object.assign(graph.getNode(graph.rootId) ?? {}, values)
    }, {})
  })

  test('keeps the layers of one whose list of them is none', async () => {
    await expectSaved((graph) => {
      layerNamed(graph, 'Frame').childIds = wrong(null)
    }, {})
  })

  test('keeps an instance of what is no component as a frame', async () => {
    await expectSaved(
      (graph) => {
        const [first, second] = instancesOf(graph)
        first.componentId = layerNamed(graph, 'Dot').id
        second.componentId = 'nowhere'
      },
      { used: [DETACHED, DETACHED] }
    )
  })

  test('keeps an instance inside the component it shows', async () => {
    await expectSaved(
      (graph) => {
        moveAlone(graph, instancesOf(graph)[0], card(graph))
      },
      {
        library: [layer('Card', 'COMPONENT', BODY, DETACHED)],
        used: [layer('Card', 'INSTANCE', BODY, DETACHED)]
      }
    )
  })

  test('keeps a component inside an instance of it', async () => {
    await expectSaved(
      (graph) => {
        moveAlone(graph, card(graph), instancesOf(graph)[0])
      },
      {
        library: [],
        used: [layer('Card', 'FRAME', BODY, layer('Card', 'COMPONENT', BODY)), INSTANCE]
      }
    )
  })

  test('keeps two components that hold instances of each other', async () => {
    const face = layer('Face', 'RECTANGLE')
    const other = (type: string, ...more: Shown[]) => layer('Other', type, face, ...more)
    await expectSaved(
      (graph) => {
        const library = pageNamed(graph, 'Library').id
        const made = graph.createNode('COMPONENT', library, { name: 'Other', width: 9, height: 9 })
        graph.createNode('RECTANGLE', made.id, { name: 'Face', width: 9, height: 9 })
        const instance = graph.createInstance(made.id, library)
        const [ofCard] = instancesOf(graph)
        if (instance) moveAlone(graph, instance, card(graph))
        moveAlone(graph, ofCard, made)
      },
      {
        // One link of the loop is a frame, so each shows the other once and none is lost.
        library: [
          layer('Card', 'COMPONENT', BODY, other('INSTANCE', DETACHED)),
          other('COMPONENT', DETACHED)
        ],
        used: [layer('Card', 'INSTANCE', BODY, other('INSTANCE', DETACHED))]
      }
    )
  })

  test('keeps a layer of its own that was put into an instance', async () => {
    await expectSaved(
      (graph) => {
        moveAlone(graph, layerNamed(graph, 'Dot'), instancesOf(graph)[0])
      },
      { first: [FRAME], used: [layer('Card', 'FRAME', BODY, DOT), INSTANCE] }
    )
  })

  test('keeps a layer whose style type is none', async () => {
    await expectSaved((graph) => {
      layerNamed(graph, 'Frame').sharedStyleType = wrong('SOUND')
      layerNamed(graph, 'Dot').sharedStyleType = wrong('')
    }, {})
  })

  test('keeps a layer with the type of a style', async () => {
    await expectSaved((graph) => {
      layerNamed(graph, 'Frame').sharedStyleType = 'FILL'
      layerNamed(graph, 'Dot').sharedStyleType = 'TEXT'
    }, {})
  })

  test('keeps a layer marked as one to leave out', async () => {
    await expectSaved((graph) => {
      layerNamed(graph, 'Frame').internalOnly = true
    }, {})
  })

  const NOWHERE = { sessionID: 77, localID: 7 }
  const NONE = { sessionID: 0, localID: 0 }

  test.each([
    [
      'a property link',
      { componentPropDefs: [{ id: { sessionID: 7, localID: 1 }, parentPropDefId: NOWHERE }] }
    ],
    ['slot content', { isSlotContent: true }],
    ['a component of its own', { symbolData: { symbolID: NONE, symbolOverrides: [] } }],
    ['another component', { symbolData: { symbolID: NOWHERE, uniformScaleFactor: 2 } }]
  ])('leaves out %s its file kept that names nothing', async (_what, fields) => {
    await expectSaved((graph) => {
      keepRaw(graph, layerNamed(graph, 'Frame'), fields)
      keepRaw(graph, card(graph), fields)
    }, {})
  })

  test.each([
    ['a swap', { overriddenSymbolID: { sessionID: 0, localID: 0 } }],
    ['the type of a page', { type: 'CANVAS' }],
    ['the type of a component', { type: 'SYMBOL' }],
    ['the type of another layer', { type: 'GROUP' }]
  ])('leaves out %s an instance kept for a rectangle in it', async (_what, override) => {
    await expectSaved((graph) => {
      const [instance] = instancesOf(graph)
      const [body] = graph.getChildren(card(graph).id)
      const [sessionID, localID] = (body.source.id ?? body.id).split(':').map(Number)
      const symbolOverrides = [{ guidPath: { guids: [{ sessionID, localID }] }, ...override }]
      const { source } = instance
      graph.updateNode(instance.id, {
        source: { ...source, format: 'fig', fig: { ...source.fig, symbolOverrides } }
      })
    }, {})
  })

  test.each([
    ['hugs what is in it', { resizeToFit: true }],
    ['has variants', { componentPropDefs: [{ type: 'VARIANT' }] }]
  ])('leaves out that a frame in an instance %s', async (_what, override) => {
    const box = layer('Box', 'FRAME')
    await expectSaved(
      (graph) => {
        const made = graph.createNode('FRAME', card(graph).id, { name: 'Box', width: 9, height: 9 })
        const guid = { sessionID: 7, localID: 70 }
        graph.updateNode(made.id, { overrideKey: '7:70' })
        const [{ id, source }] = instancesOf(graph)
        const symbolOverrides = [{ guidPath: { guids: [guid] }, ...override }]
        graph.updateNode(id, {
          source: { ...source, format: 'fig', fig: { ...source.fig, symbolOverrides } }
        })
      },
      {
        library: [layer('Card', 'COMPONENT', BODY, box)],
        used: [layer('Card', 'INSTANCE', BODY, box), layer('Card', 'INSTANCE', BODY, box)]
      }
    )
  })

  test.each([
    ['place', { parentIndex: { guid: NONE, position: 'a' } }],
    ['GUID', { guid: NOWHERE }],
    ['type', { type: 'FRAME' }],
    ['phase', { phase: 'REMOVED' }]
  ])('leaves out another %s its file kept for the document', async (_what, fields) => {
    await expectSaved((graph) => {
      const root = graph.getNode(graph.rootId)
      if (root) keepRaw(graph, root, fields)
    }, {})
  })

  test('writes a document of an unknown kind as a design', async () => {
    await expectSaved((graph) => {
      graph.documentKind = wrong('spreadsheet')
      graph.images.set('0123456789012345678901234567890123456789', wrong(null))
    }, {})
  })
})
